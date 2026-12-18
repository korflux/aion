'use client';

// Item do cofre (telas `cofre-item`, `cofre-vazada`, `cofre-troca`, `cofre-regra`, `cofre-anterior`, `cofre-mais` e `cofre-excluir`): os campos com Revelar e
// Copiar, "Trocar senha" e "Abrir site", os cuidados (aceitar como está, troca recorrente, regra do site), o histórico e o "Mais" com Editar, copiar o endereço e
// "Excluir item…" por último.
//
// O que só muda metadado (aceitar, ciente do vazamento, troca recorrente, regra do site) grava com o cofre trancado; o que toca segredo (revelar, copiar, trocar
// a senha, excluir) passa por `withUnlock`. Toda gravação leva a versão lida (`expectedVersion`): outra aba que mudou o item antes faz o servidor recusar com
// `VAULT_CONFLICT`, e a tela relê.
import { VAULT_ROTATION_MONTHS, type VaultItem, type VaultSiteRule } from '@aion/shared';
import { ArrowLeft, Copy, ExternalLink, History, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/settings/confirm-dialog';
import { StatusBadge } from '@/components/settings/status-badge';
import { Alert } from '@/components/ui/alert';
import { BottomSheet, BottomSheetContent, SheetOption, SheetOptions, SheetSeparator } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { ListSkeleton } from '@/components/ui/list';
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { Switch } from '@/components/ui/switch-track';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useMediaQuery } from '@/lib/use-media-query';
import { acknowledgeVaultBreach, acceptVaultItem, deleteVaultItem, fetchVaultItem, updateVaultItem } from './vault-api';
import { useVault } from './vault-context';
import { VaultDialog } from './vault-dialog';
import { VaultItemForm } from './vault-form';
import { DEFAULT_SYMBOLS, SiteRuleFields } from './vault-generator';
import { IconAction, SecretValue } from './secret-value';
import { ACCEPTABLE_STATUSES, DOTS, KIND_LABELS, STATUS_LABELS, initialOf, shortDate } from './vault-model';

type Load = { status: 'loading' } | { status: 'error'; message: string; missing: boolean } | { status: 'ready'; item: VaultItem };

/** Endereço do botão "Abrir site": o servidor só aceita http e https; sem esquema, vale https. */
const siteHref = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

export function VaultItemView({ id }: { id: string }) {
  const { changed, markChanged, go } = useVault();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<false | 'edit' | 'password'>(false);

  useEffect(() => {
    let cancelled = false;
    fetchVaultItem(id).then(
      (item) => !cancelled && setLoad({ status: 'ready', item }),
      (error: unknown) => !cancelled && setLoad({ status: 'error', message: apiErrorMessage(error), missing: error instanceof ApiError && error.code === 'VAULT_ITEM_NOT_FOUND' }),
    );
    return () => {
      cancelled = true;
    };
  }, [id, changed, attempt]);

  if (load.status === 'loading') return <ListSkeleton label="Carregando o item" rows={3} />;
  if (load.status === 'error') {
    return (
      <Alert
        tone={load.missing ? 'info' : 'danger'}
        title={load.missing ? 'Este item não existe mais' : 'Não foi possível abrir o item'}
        action={load.missing ? <Button onClick={() => go({ screen: 'list' })}>Voltar à lista</Button> : <Button onClick={() => setAttempt((n) => n + 1)}>Tentar novamente</Button>}
      >
        {load.missing ? 'Ele foi excluído aqui ou em outro aparelho.' : load.message}
      </Alert>
    );
  }
  if (editing) {
    return (
      <VaultItemForm
        kind={load.item.kind}
        item={load.item}
        focusPassword={editing === 'password'}
        onDone={(saved) => {
          setEditing(false);
          if (saved) {
            setLoad({ status: 'ready', item: saved });
            markChanged();
          }
        }}
      />
    );
  }
  return (
    <ItemDetails
      item={load.item}
      onItem={(item) => {
        setLoad({ status: 'ready', item });
        markChanged();
      }}
      onReload={() => setAttempt((n) => n + 1)}
      onEdit={(mode) => setEditing(mode)}
    />
  );
}

function ItemDetails({ item, onItem, onReload, onEdit }: { item: VaultItem; onItem: (item: VaultItem) => void; onReload: () => void; onEdit: (mode: 'edit' | 'password') => void }) {
  const { csrfToken, withUnlock, go, markChanged } = useVault();
  const desktop = useMediaQuery('(min-width: 768px)');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const badge = item.status ? STATUS_LABELS[item.status] : null;
  const hasPassword = item.kind !== 'note';

  /** Grava e trata o conflito de versão (outra aba mudou o item): avisa e relê. */
  async function save(action: () => Promise<VaultItem | undefined>, success?: string) {
    setBusy(true);
    try {
      const next = await action();
      if (!next) return;
      onItem(next);
      if (success) toast.success(success);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VAULT_CONFLICT') {
        toast.error('O item mudou em outro lugar. Mostrando a versão atual.');
        onReload();
      } else toast.error(apiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const done = await withUnlock(async () => {
        await deleteVaultItem(item.id, item.version, csrfToken);
        return true;
      });
      if (!done) return;
      setConfirmDelete(false);
      toast.success(`"${item.name}" excluído.`);
      markChanged();
      go({ screen: 'list' });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VAULT_CONFLICT') {
        setConfirmDelete(false);
        toast.error('O item mudou em outro lugar. Confira antes de excluir.');
        onReload();
      } else toast.error(apiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(item.url ?? '');
      toast.success('Endereço copiado.');
    } catch {
      toast.error('Não foi possível copiar.');
    }
  };

  const rotationLabel = item.rotationMonths ? `A cada ${item.rotationMonths} meses${item.rotationDueAt ? ` · vence em ${shortDate(item.rotationDueAt)}` : ''}` : 'Desligada';
  const acceptable = item.status !== null && (ACCEPTABLE_STATUSES.includes(item.status) || (item.status === 'accepted' && !item.accepted.auto));

  return (
    <article aria-labelledby={`vault-item-${item.id}`} className="flex flex-col gap-5">
      <header className="flex items-start gap-3">
        <Button variant="ghost" size="icon" aria-label="Voltar à lista do cofre" onClick={() => go({ screen: 'list' })} className="@min-[640px]/vault:hidden max-md:hidden">
          <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
        </Button>
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-md bg-panel text-base font-semibold text-fg">
          {initialOf(item.name)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 id={`vault-item-${item.id}`} className="break-words text-[16px]/6 font-semibold text-fg">
            {item.name}
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-[13px]/[18px] text-muted">
            <span>{[KIND_LABELS[item.kind], item.label].filter(Boolean).join(' · ')}</span>
            {badge ? <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge> : null}
          </div>
        </div>
        {desktop ? (
          <Menu>
            <Tooltip>
              <TooltipTrigger asChild>
                <MenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Mais ações do item">
                    <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
                  </Button>
                </MenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">Mais ações do item</TooltipContent>
            </Tooltip>
            <MenuContent>
              <MenuItem onSelect={() => onEdit('edit')}>Editar</MenuItem>
              {item.url ? <MenuItem onSelect={copyAddress}>Copiar o endereço</MenuItem> : null}
              <MenuSeparator />
              <MenuItem danger onSelect={() => setConfirmDelete(true)}>
                Excluir item…
              </MenuItem>
            </MenuContent>
          </Menu>
        ) : (
          <>
            <IconAction label="Mais ações do item" icon={MoreHorizontal} onClick={() => setMoreOpen(true)} />
            <BottomSheet open={moreOpen} onOpenChange={setMoreOpen}>
              <BottomSheetContent title="Mais ações do item">
                <SheetOptions>
                  <SheetOption icon={<Pencil className="size-5" strokeWidth={1.5} aria-hidden />} label="Editar" onClick={() => (setMoreOpen(false), onEdit('edit'))} />
                  {item.url ? <SheetOption icon={<Copy className="size-5" strokeWidth={1.5} aria-hidden />} label="Copiar o endereço" onClick={() => (setMoreOpen(false), void copyAddress())} /> : null}
                  <SheetSeparator />
                  <SheetOption icon={<Trash2 className="size-5" strokeWidth={1.5} aria-hidden />} label="Excluir item…" danger onClick={() => (setMoreOpen(false), setConfirmDelete(true))} />
                </SheetOptions>
              </BottomSheetContent>
            </BottomSheet>
          </>
        )}
      </header>

      {item.status === 'leaked' ? (
        <Alert
          tone="danger"
          title={`Esta senha apareceu em ${item.breach.count?.toLocaleString('pt-BR') ?? 'vários'} vazamentos`}
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" onClick={() => onEdit('password')}>
                Trocar senha
              </Button>
              {item.breach.ackAt ? null : (
                <Button size="sm" disabled={busy} onClick={() => save(() => withUnlock(() => acknowledgeVaultBreach(item.id, csrfToken)), 'Anotado. O selo continua até a senha mudar.')}>
                  Estou ciente
                </Button>
              )}
            </div>
          }
        >
          {item.breach.ackAt
            ? `Você marcou ciente em ${shortDate(item.breach.ackAt)}. O selo só sai quando a senha mudar.`
            : 'Conferido ao salvar, sem enviar a senha: só o começo do resumo dela sai do servidor. Troque no site e aqui.'}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3">
        {item.kind === 'login' && item.usernameMasked ? (
          <Field label="Usuário">
            <SecretValue itemId={item.id} target="username" masked={item.usernameMasked} name="Usuário" copyOnly />
          </Field>
        ) : null}
        {hasPassword && item.hasPassword ? (
          <Field label={item.kind === 'pin' ? 'PIN' : 'Senha'}>
            <SecretValue itemId={item.id} target="password" masked={DOTS} name={item.kind === 'pin' ? 'PIN' : 'Senha'} />
          </Field>
        ) : null}
        {item.hasNote ? (
          <Field label="Nota">
            <SecretValue itemId={item.id} target="note" masked={DOTS} name="Nota" multiline />
          </Field>
        ) : null}
        {item.fields.map((field) => (
          <Field key={field.id} label={field.label}>
            {field.secret ? (
              <SecretValue itemId={item.id} target="field" fieldId={field.id} masked={DOTS} name={field.label} />
            ) : (
              <p className="flex min-h-10 items-center rounded-md border border-line px-3 text-sm text-fg">{field.value}</p>
            )}
          </Field>
        ))}
        {hasPassword ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => onEdit('password')}>
              <RefreshCw className="size-4" strokeWidth={1.5} aria-hidden />
              Trocar senha
            </Button>
            {item.url ? (
              <Button size="sm" asChild>
                <a href={siteHref(item.url)} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-4" strokeWidth={1.5} aria-hidden />
                  Abrir site
                </a>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasPassword ? (
        <section aria-label="Cuidados" className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-subtle">Cuidados</p>
          <div className="divide-y divide-line rounded-md border border-line">
            {acceptable ? (
              <div className="relative flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-fg">Aceitar como está</p>
                  <p className="text-[13px]/[18px] text-muted">Para Fraca, Razoável e Reutilizada; cai quando a senha muda.</p>
                </div>
                <Switch
                  label="Aceitar como está"
                  checked={item.accepted.active}
                  busy={busy}
                  onToggle={() => !busy && void save(() => acceptVaultItem(item.id, !item.accepted.active, false, csrfToken))}
                />
              </div>
            ) : item.accepted.auto && item.accepted.active ? (
              <p className="px-3 py-2.5 text-[13px]/[18px] text-muted">Aceita sozinha: a senha usa o máximo que a regra do site permite.</p>
            ) : null}
            <div className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-fg">Troca recorrente</p>
                <p className="text-[13px]/[18px] text-muted">{rotationLabel}</p>
              </div>
              <Menu>
                <MenuTrigger asChild>
                  <Button size="sm" disabled={busy}>
                    Mudar
                  </Button>
                </MenuTrigger>
                <MenuContent>
                  <MenuRadioGroup
                    value={String(item.rotationMonths ?? 'off')}
                    onValueChange={(value) => {
                      const months = value === 'off' ? null : (Number(value) as (typeof VAULT_ROTATION_MONTHS)[number]);
                      void save(() => updateVaultItem(item.id, { expectedVersion: item.version, rotationMonths: months }, csrfToken).then((result) => result.item));
                    }}
                  >
                    <MenuRadioItem value="off">Desligada</MenuRadioItem>
                    {VAULT_ROTATION_MONTHS.map((months) => (
                      <MenuRadioItem key={months} value={String(months)}>
                        A cada {months} meses
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuContent>
              </Menu>
            </div>
            {item.kind !== 'pin' ? (
              <div className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-fg">Regra do site</p>
                  <p className="truncate text-[13px]/[18px] text-muted">{item.siteRule ? ruleSummary(item.siteRule) : 'Sem regra: o gerador usa o padrão'}</p>
                </div>
                <Button size="sm" onClick={() => setRuleOpen(true)}>
                  Editar
                </Button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section aria-label="Histórico" className="flex flex-col gap-1.5 text-[13px]/[18px] text-muted">
        <p className="text-xs font-medium uppercase tracking-wide text-subtle">Histórico</p>
        {item.passwordChangedAt && item.previousPasswords.length > 0 ? (
          <p className="flex flex-wrap items-center gap-x-2">
            <History className="size-3.5" strokeWidth={1.5} aria-hidden />
            Senha trocada em {shortDate(item.passwordChangedAt)}
            <Button variant="ghost" size="sm" className="h-7 px-2 text-fg underline underline-offset-2" onClick={() => setHistoryOpen(true)}>
              Ver as anteriores ({item.previousPasswords.length})
            </Button>
          </p>
        ) : null}
        <p>
          Criado em {shortDate(item.createdAt)} · {item.createdBy.kind === 'bot' ? 'preparado por um agente' : 'por você'}
        </p>
      </section>

      <SiteRuleDialog open={ruleOpen} onOpenChange={setRuleOpen} item={item} onSave={(rule) => save(() => updateVaultItem(item.id, { expectedVersion: item.version, siteRule: rule }, csrfToken).then((r) => r.item), 'Regra do site salva.').then(() => setRuleOpen(false))} />
      <VaultDialog open={historyOpen} onOpenChange={setHistoryOpen} title="Senhas anteriores" description="As últimas 10. Revelar e copiar ficam registrados, sem o valor.">
        <ul className="flex flex-col gap-3">
          {item.previousPasswords.map((version) => (
            <li key={version.id} className="flex flex-col gap-1.5">
              <span className="text-xs text-muted">Usada até {shortDate(version.replacedAt)}</span>
              <SecretValue itemId={item.id} target="password" versionId={version.id} masked={DOTS} name="Senha anterior" />
            </li>
          ))}
        </ul>
      </VaultDialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Excluir "${item.name}"?`}
        description="O item e as senhas anteriores somem do cofre. Não há lixeira; os agentes deixam de achá-lo."
        confirmLabel="Excluir item"
        pending={busy}
        onConfirm={remove}
      />
    </article>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted">{label}</p>
      {children}
    </div>
  );
}

/** Resumo de uma linha da regra: "16 caracteres, sem os símbolos ' ` \"". */
export function ruleSummary(rule: VaultSiteRule): string {
  const sets = [rule.sets.upper && 'maiúsculas', rule.sets.lower && 'minúsculas', rule.sets.digits && 'números', rule.sets.symbols && (rule.symbols ? `símbolos ${rule.symbols}` : 'símbolos')].filter(Boolean);
  return `Até ${rule.maxLength} caracteres · ${sets.join(', ')}`;
}

function SiteRuleDialog({ open, onOpenChange, item, onSave }: { open: boolean; onOpenChange: (open: boolean) => void; item: VaultItem; onSave: (rule: VaultSiteRule | null) => void }) {
  return (
    <VaultDialog open={open} onOpenChange={onOpenChange} title="Regra do site" description="O que o site aceita. O gerador e o Trocar senha seguem esta regra.">
      <SiteRuleForm item={item} onCancel={() => onOpenChange(false)} onSave={onSave} />
    </VaultDialog>
  );
}

/** O conteúdo do diálogo só existe aberto, então a regra em edição começa sempre na gravada. */
function SiteRuleForm({ item, onCancel, onSave }: { item: VaultItem; onCancel: () => void; onSave: (rule: VaultSiteRule | null) => void }) {
  const [rule, setRule] = useState<VaultSiteRule>(item.siteRule ?? { maxLength: 32, sets: { upper: true, lower: true, digits: true, symbols: true }, symbols: DEFAULT_SYMBOLS });
  const valid = Object.values(rule.sets).some(Boolean);
  return (
      <div className="flex flex-col gap-4">
        <SiteRuleFields rule={rule} onChange={setRule} />
        <div className="flex flex-wrap justify-end gap-2">
          {item.siteRule ? (
            <Button variant="danger" onClick={() => onSave(null)}>
              Remover a regra
            </Button>
          ) : null}
          <Button onClick={onCancel}>Cancelar</Button>
          <Button variant="primary" disabled={!valid} onClick={() => onSave(rule)}>
            Salvar a regra
          </Button>
        </div>
      </div>
  );
}
