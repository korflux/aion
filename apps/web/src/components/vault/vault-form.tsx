'use client';

// Formulário do item (telas `cofre-novo`, `cofre-duplicata`, `cofre-wifi`, `cofre-pin` e `cofre-nota`): criar um item de um tipo ou editar um existente.
//
// - Login: nome, endereço, usuário e senha; Senha: nome e senha; PIN: nome e só números (3 a 12); Nota segura: nome e o texto inteiro secreto. Todos aceitam
//   rótulo e campos extras, cada um com "Secreto" ligado por padrão (V4).
// - A senha tem "Gerar" (no servidor, com as opções atuais) e "Ajustar" (o gerador embaixo da senha no desktop, numa folha no celular).
// - Enquanto o dono digita, `POST /api/vault/items/check` confere duplicata (mesmo site e usuário), reutilização (precisa do cofre aberto) e força, e a tela
//   avisa sem impedir salvar. Com o cofre trancado, a conferência segue sem a parte da senha.
// - Na edição, usuário, senha, nota e campo secreto em branco mantêm o valor gravado (a tela nunca recebe o segredo para preencher o campo); só o que mudou vai
//   no PATCH, com a versão lida.
// - Criar leva uma `Idempotency-Key` sorteada uma vez por formulário: reenviar (rede caiu, clique duplo) devolve o mesmo item.
// - Alteração não salva: sair pede "Descartar as alterações?" (`setDirty` do contexto). No celular a barra inferior some (tela de tarefa).
// - Rascunho de um agente (passo 5, `draft`): o formulário nasce com o tipo, nome, endereço, rótulo, usuário e a regra do site que o agente preparou; a senha é sempre
//   o dono quem gera ou digita. Criar leva o `draftId` (o servidor registra o item como preparado pelo agente e apaga o rascunho) e a regra do site.
// - Senha vinda do campo de mensagem (`password`, "Salvar no cofre" do aviso do composer): entra preenchida no campo, só na memória da página.
import { VAULT_LIMITS, VAULT_ROTATION_MONTHS, type VaultCheckResult, type VaultDraft, type VaultItem, type VaultItemKind, type VaultItemUpdate, type VaultSiteRule } from '@aion/shared';
import { Eye, EyeOff, Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { leaveGuarded } from '@/components/settings/leave-guard';
import { useHideTabBar } from '@/components/shell/tab-bar-visibility';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useMediaQuery } from '@/lib/use-media-query';
import { checkVaultItem, createVaultItem, generateVaultPassword, updateVaultItem } from './vault-api';
import { useVault } from './vault-context';
import { VaultDialog } from './vault-dialog';
import { GeneratorPanel, initialOptions, type GeneratorOptions } from './vault-generator';
import { IconAction } from './secret-value';
import { StrengthMeter } from './vault-password';
import { NEW_TITLES } from './vault-model';

interface FieldDraft {
  key: string;
  id?: string;
  label: string;
  secret: boolean;
  value: string;
}

interface Draft {
  name: string;
  url: string;
  label: string;
  username: string;
  password: string;
  note: string;
  fields: FieldDraft[];
  rotationMonths: (typeof VAULT_ROTATION_MONTHS)[number] | null;
}

const draftOf = (item?: VaultItem, prepared?: VaultDraft, password = ''): Draft => ({
  name: item?.name ?? prepared?.name ?? '',
  url: item?.url ?? prepared?.url ?? '',
  label: item?.label ?? prepared?.label ?? '',
  username: prepared?.username ?? '',
  password,
  note: '',
  fields: (item?.fields ?? []).map((field) => ({ key: field.id, id: field.id, label: field.label, secret: field.secret, value: field.secret ? '' : field.value ?? '' })),
  rotationMonths: item?.rotationMonths ?? null,
});

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

export function VaultItemForm({
  kind,
  item,
  draft: prepared,
  password: handedPassword,
  focusPassword = false,
  onDone,
}: {
  kind: VaultItemKind;
  item?: VaultItem;
  /** Rascunho preparado por um agente (criação). */
  draft?: VaultDraft;
  /** Senha que o dono mandou do campo de mensagem para o cofre (criação). */
  password?: string;
  focusPassword?: boolean;
  onDone?: (saved: VaultItem | null) => void;
}) {
  const id = useId();
  const { csrfToken, withUnlock, go, setDirty, markChanged } = useVault();
  const desktop = useMediaQuery('(min-width: 768px)');
  useHideTabBar(true);
  // Sem alteração do dono, sair do formulário do rascunho ou da senha recebida não pergunta: o rascunho segue no servidor e a senha, no campo de mensagem.
  const initial = useMemo(() => draftOf(item, prepared, handedPassword), [item, prepared, handedPassword]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [showPassword, setShowPassword] = useState(false);
  const [generator, setGenerator] = useState<GeneratorOptions>(() => initialOptions(kind === 'pin' ? 'pin' : 'other', item?.siteRule ?? prepared?.siteRule ?? null));
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [check, setCheck] = useState<VaultCheckResult | null>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const createKey = useRef(crypto.randomUUID());
  const siteRule: VaultSiteRule | null = item?.siteRule ?? prepared?.siteRule ?? null;
  const editing = item !== undefined;
  const hasPassword = kind !== 'note';

  const dirty = !sameDraft(draft, initial);
  useEffect(() => setDirty(dirty), [dirty, setDirty]);
  useEffect(() => () => setDirty(false), [setDirty]);

  const patch = (next: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setErrors({});
  };

  // Conferência de duplicata, reutilização e força, quando o dono para de digitar.
  useEffect(() => {
    const relevant = draft.password || (kind === 'login' && draft.url && draft.username);
    if (!relevant) {
      setCheck(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      const input = { kind, itemId: item?.id, name: draft.name || undefined, url: draft.url || undefined, username: draft.username || undefined, password: draft.password || undefined };
      checkVaultItem(input, csrfToken)
        .catch((error: unknown) => {
          // Trancado: a reutilização precisa da chave do cofre; confere o resto sem a senha (a força volta ao salvar).
          if (error instanceof ApiError && error.code === 'VAULT_LOCKED') return checkVaultItem({ ...input, password: undefined }, csrfToken);
          throw error;
        })
        .then((result) => !cancelled && setCheck(result), () => !cancelled && setCheck(null));
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [kind, item?.id, draft.name, draft.url, draft.username, draft.password, csrfToken]);

  async function generate() {
    setGenerating(true);
    try {
      const result = await generateVaultPassword(generator, csrfToken);
      patch({ password: result.password });
      setShowPassword(true);
      if (!desktop) setGeneratorOpen(false);
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setGenerating(false);
    }
  }

  function localErrors(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!draft.name.trim()) found.name = 'Dê um nome ao item.';
    if (hasPassword && !editing && !draft.password) found.password = kind === 'pin' ? 'Digite o PIN.' : 'Digite ou gere a senha.';
    if (kind === 'pin' && draft.password && !/^\d{3,12}$/.test(draft.password)) found.password = 'O PIN tem de 3 a 12 números.';
    if (kind === 'note' && !editing && !draft.note.trim()) found.note = 'Escreva a nota.';
    draft.fields.forEach((field, index) => {
      if (!field.label.trim()) found[`field-${index}`] = 'Dê um nome ao campo.';
    });
    return found;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const found = localErrors();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const fields = draft.fields.map((field) => ({
      id: field.id,
      label: field.label.trim(),
      secret: field.secret,
      // Secreto existente em branco mantém o valor gravado; o resto vai como está.
      ...(field.secret && field.id && !field.value ? {} : { value: field.value }),
    }));
    setPending(true);
    try {
      const result = await withUnlock(() => {
        if (!editing) {
          return createVaultItem(
            {
              kind,
              name: draft.name,
              ...(kind === 'login' ? { url: draft.url, username: draft.username || undefined } : {}),
              label: draft.label,
              ...(hasPassword ? { password: draft.password } : { note: draft.note }),
              fields,
              rotationMonths: hasPassword ? draft.rotationMonths : null,
              ...(prepared ? { draftId: prepared.id, siteRule: prepared.siteRule } : {}),
            },
            createKey.current,
            csrfToken,
          );
        }
        const update: VaultItemUpdate = { expectedVersion: item.version };
        if (draft.name !== initial.name) update.name = draft.name;
        if (kind === 'login' && draft.url !== initial.url) update.url = draft.url;
        if (draft.label !== initial.label) update.label = draft.label;
        if (draft.username) update.username = draft.username;
        if (draft.password) update.password = draft.password;
        if (draft.note) update.note = draft.note;
        if (JSON.stringify(draft.fields) !== JSON.stringify(initial.fields)) update.fields = fields;
        if (draft.rotationMonths !== initial.rotationMonths) update.rotationMonths = draft.rotationMonths;
        return updateVaultItem(item.id, update, csrfToken);
      });
      if (!result) return;
      setDirty(false);
      markChanged();
      const reused = result.warnings.reusedWith;
      toast.success(editing ? 'Item salvo.' : reused > 0 ? `Salvo. A mesma senha está em outros ${reused} itens.` : 'Salvo no cofre.');
      if (onDone) onDone(result.item);
      else go({ screen: 'item', id: result.item.id });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VAULT_CONFLICT') {
        toast.error('O item mudou em outro lugar. Feche e abra de novo para ver a versão atual.');
      } else if (error instanceof ApiError && error.fields?.length) {
        setErrors(Object.fromEntries(error.fields.map((field) => [field.field, error.message])));
      } else {
        toast.error(apiErrorMessage(error));
      }
    } finally {
      setPending(false);
    }
  }

  const cancel = () => (onDone ? leaveGuarded(() => onDone(null)) : go({ screen: 'list' }));
  const errorProps = (key: string) =>
    errors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${key}-erro` } : {};
  const errorLine = (key: string) =>
    errors[key] ? (
      <p id={`${id}-${key}-erro`} className="mt-1.5 text-xs text-danger">
        {errors[key]}
      </p>
    ) : null;

  const generatorPanel = <GeneratorPanel options={generator} onChange={setGenerator} pin={kind === 'pin'} onGenerate={generate} generating={generating} />;
  const passwordLabel = kind === 'pin' ? 'PIN' : 'Senha';

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pb-20 md:pb-0" aria-labelledby={`${id}-titulo`} noValidate>
      <h3 id={`${id}-titulo`} className="text-[16px]/6 font-semibold text-fg">
        {editing ? `Editar ${item.name}` : NEW_TITLES[kind]}
      </h3>
      {prepared ? (
        <Alert tone="info" title={`Preparado por ${prepared.bot.name}`}>
          A senha nasce aqui: gere ou digite. O agente não vê a senha, só acha o item depois.
        </Alert>
      ) : null}

      <div>
        <Label htmlFor={`${id}-nome`}>Nome</Label>
        <Input id={`${id}-nome`} value={draft.name} maxLength={VAULT_LIMITS.nameChars} onChange={(event) => patch({ name: event.target.value })} autoComplete="off" placeholder={kind === 'login' ? 'Amazon' : kind === 'pin' ? 'Cartão do banco' : kind === 'note' ? 'Códigos de recuperação' : 'Wi-Fi de casa'} {...errorProps('name')} />
        {errorLine('name')}
      </div>

      {kind === 'login' ? (
        <>
          <div>
            <Label htmlFor={`${id}-url`}>Endereço do site</Label>
            <Input id={`${id}-url`} value={draft.url} maxLength={VAULT_LIMITS.urlChars} onChange={(event) => patch({ url: event.target.value })} inputMode="url" autoComplete="off" spellCheck={false} placeholder="amazon.com.br" {...errorProps('url')} />
            {errorLine('url')}
          </div>
          <div>
            <Label htmlFor={`${id}-usuario`}>Usuário</Label>
            <Input
              id={`${id}-usuario`}
              value={draft.username}
              maxLength={VAULT_LIMITS.usernameChars}
              onChange={(event) => patch({ username: event.target.value })}
              autoComplete="off"
              spellCheck={false}
              placeholder={editing && item.usernameMasked ? `${item.usernameMasked} (em branco mantém)` : 'e-mail ou nome de usuário'}
            />
          </div>
        </>
      ) : null}

      {hasPassword ? (
        <div>
          <Label htmlFor={`${id}-senha`}>{passwordLabel}</Label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Input
                id={`${id}-senha`}
                type={showPassword ? 'text' : 'password'}
                value={draft.password}
                maxLength={kind === 'pin' ? 12 : VAULT_LIMITS.passwordChars}
                inputMode={kind === 'pin' ? 'numeric' : undefined}
                onChange={(event) => patch({ password: kind === 'pin' ? event.target.value.replace(/\D/g, '') : event.target.value })}
                autoComplete="new-password"
                autoFocus={focusPassword}
                spellCheck={false}
                placeholder={editing ? 'Em branco mantém a atual' : undefined}
                className="pr-11 font-mono"
                {...errorProps('password')}
              />
              <span className="absolute right-1 top-1/2 -translate-y-1/2">
                <IconAction label={showPassword ? `Esconder ${passwordLabel.toLowerCase()}` : `Mostrar ${passwordLabel.toLowerCase()}`} icon={showPassword ? EyeOff : Eye} onClick={() => setShowPassword((value) => !value)} />
              </span>
            </div>
            <Button onClick={generate} disabled={generating} aria-label={`Gerar ${passwordLabel.toLowerCase()}`}>
              <RefreshCw className="size-4" strokeWidth={1.5} aria-hidden />
              <span className="max-sm:sr-only">Gerar</span>
            </Button>
            <Button variant="ghost" onClick={() => setGeneratorOpen((open) => !open)} aria-expanded={desktop ? generatorOpen : undefined} aria-label="Ajustar o gerador">
              <SlidersHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
              <span className="max-sm:sr-only">Ajustar</span>
            </Button>
          </div>
          {errorLine('password')}
          {kind !== 'pin' && draft.password ? <StrengthMeter score={check?.strength ?? null} hint="Conferindo…" /> : null}
          {siteRule ? <p className="mt-1.5 text-xs text-subtle">Gera dentro da regra do site: até {siteRule.maxLength} caracteres.</p> : null}
          {desktop && generatorOpen ? <div className="mt-3">{generatorPanel}</div> : null}
          {desktop ? null : (
            <VaultDialog open={generatorOpen} onOpenChange={setGeneratorOpen} title="Gerador" description="A senha nasce no servidor e só aparece para você.">
              {generatorPanel}
            </VaultDialog>
          )}
        </div>
      ) : (
        <div>
          <Label htmlFor={`${id}-nota`}>Nota</Label>
          <Textarea
            id={`${id}-nota`}
            value={draft.note}
            maxLength={VAULT_LIMITS.noteChars}
            onChange={(event) => patch({ note: event.target.value })}
            rows={6}
            spellCheck={false}
            placeholder={editing ? 'Em branco mantém a nota atual. O texto novo substitui o inteiro.' : 'O texto inteiro fica secreto.'}
            {...errorProps('note')}
          />
          {errorLine('note')}
        </div>
      )}

      {check && check.warnings.duplicates.length > 0 ? (
        <Alert
          tone="warning"
          title="Você já tem este login"
          action={
            <div className="flex flex-wrap gap-2">
              {check.warnings.duplicates.slice(0, 3).map((duplicate) => (
                <Button key={duplicate.id} size="sm" onClick={() => go({ screen: 'item', id: duplicate.id })}>
                  Abrir {duplicate.name}
                </Button>
              ))}
            </div>
          }
        >
          Mesmo site e mesmo usuário. Salvar cria outro item mesmo assim.
        </Alert>
      ) : null}
      {check && check.warnings.reusedWith > 0 ? (
        <Alert tone="warning" title={`Esta senha já está em ${check.warnings.reusedWith} ${check.warnings.reusedWith === 1 ? 'item' : 'itens'}`}>
          Se um desses sites vazar, os outros ficam expostos. Gere uma nova ou salve assim e aceite depois.
        </Alert>
      ) : null}

      <div>
        <Label htmlFor={`${id}-rotulo`}>Rótulo (opcional)</Label>
        <Input id={`${id}-rotulo`} value={draft.label} maxLength={VAULT_LIMITS.labelChars} onChange={(event) => patch({ label: event.target.value })} autoComplete="off" placeholder="Finanças, Casa, Trabalho" />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-fg">Campos extras</legend>
        {draft.fields.map((field, index) => (
          <div key={field.key} className="flex flex-col gap-2 rounded-md border border-line p-3">
            <div className="flex items-center gap-2">
              <Input
                aria-label={`Nome do campo ${index + 1}`}
                value={field.label}
                maxLength={VAULT_LIMITS.fieldLabelChars}
                onChange={(event) => patch({ fields: draft.fields.map((f, i) => (i === index ? { ...f, label: event.target.value } : f)) })}
                placeholder="Nome do campo"
                autoComplete="off"
                {...errorProps(`field-${index}`)}
              />
              <IconAction label={`Remover o campo ${field.label || index + 1}`} icon={Trash2} onClick={() => patch({ fields: draft.fields.filter((_, i) => i !== index) })} />
            </div>
            {errorLine(`field-${index}`)}
            <Input
              aria-label={`Valor do campo ${field.label || index + 1}`}
              type={field.secret ? 'password' : 'text'}
              value={field.value}
              maxLength={VAULT_LIMITS.fieldValueChars}
              onChange={(event) => patch({ fields: draft.fields.map((f, i) => (i === index ? { ...f, value: event.target.value } : f)) })}
              placeholder={field.secret && field.id ? 'Em branco mantém o valor' : 'Valor'}
              autoComplete="off"
              spellCheck={false}
            />
            <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm text-fg">
              <input type="checkbox" checked={field.secret} onChange={(event) => patch({ fields: draft.fields.map((f, i) => (i === index ? { ...f, secret: event.target.checked } : f)) })} className="size-4 accent-action" />
              Secreto
              <span className="text-xs text-subtle">{field.secret ? 'só você revela' : 'os agentes podem ler, como o nome da rede'}</span>
            </label>
          </div>
        ))}
        {draft.fields.length < VAULT_LIMITS.fields ? (
          <Button
            size="sm"
            variant="ghost"
            className="self-start"
            onClick={() => patch({ fields: [...draft.fields, { key: crypto.randomUUID(), label: '', secret: true, value: '' }] })}
          >
            <Plus className="size-4" strokeWidth={1.5} aria-hidden />
            Adicionar campo
          </Button>
        ) : null}
      </fieldset>

      {hasPassword ? (
        <div>
          <Label htmlFor={`${id}-troca`}>Troca recorrente</Label>
          <Select
            id={`${id}-troca`}
            value={draft.rotationMonths ?? 'off'}
            onChange={(event) => patch({ rotationMonths: event.target.value === 'off' ? null : (Number(event.target.value) as Draft['rotationMonths']) })}
            className="md:max-w-60"
          >
            <option value="off">Desligada</option>
            {VAULT_ROTATION_MONTHS.map((months) => (
              <option key={months} value={months}>
                A cada {months} meses
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      <div className="flex justify-end gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:border-t max-md:border-line max-md:bg-surface max-md:px-4 max-md:py-3 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <Button onClick={cancel} className="max-md:flex-1">
          Cancelar
        </Button>
        <Button type="submit" variant="primary" disabled={pending} className="max-md:flex-1">
          {pending ? 'Salvando…' : editing ? 'Salvar' : 'Salvar no cofre'}
        </Button>
      </div>
    </form>
  );
}
