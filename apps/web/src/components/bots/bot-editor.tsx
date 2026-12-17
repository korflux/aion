'use client';

// Editor do agente (F5) na seção Agentes do modal de Configurações (`?config=agentes&agente=<id>`, montado por `agents-settings.tsx`; o endereço antigo
// `/bots/[id]/editar` redireciona para ele), só para editar: nome com a prévia da Faísca na cor escolhida, cor, modelo e effort padrão (seletor da T5), limite de
// etapas, janela de contexto e a zona de arquivamento (arquivar; para um agente arquivado, desarquivar e excluir definitivamente, esta última em
// `delete-bot-dialog.tsx`). Criar é o diálogo da cor (`new-agent.tsx`): o agente nasce sem nome e responde ao cartão da conversa. O que ele é e faz fica na Alma
// (`/bots/[id]/alma`), não aqui. Os títulos começam no h3: o h2 é o da seção Agentes.
//
// Fluxo de salvar: valida no cliente com o mesmo schema da API (bot-form.ts), envia, e em caso de sucesso mostra o
// toast e leva à conversa do bot. Erros do servidor (nome em uso, campo inválido) aparecem no campo certo, e o foco
// vai para o primeiro campo com erro. Ao editar, a seção "Aprovações do agente" (F10, T7) lista as regras próprias do bot; ela salva
// na hora, por conta própria, e não depende do botão Salvar. A seção "Contas do conector" (phase 13) só LÊ as contas liberadas ao bot.
//
// Celular (catálogo `agenteAjustes` de `docs/identidade/telas/12-celular-e-app.html`, o único lugar de editar nome, cor e modelo): o cabeçalho deste editor é o
// único da tela (o do modal some com `&agente=`), com "Editar <nome>", e o Salvar vai para o rodapé fixo, "Salvar alterações" em largura total. Memória e
// Arquivos não aparecem: no celular eles ficam no perfil do agente (Alma e memória, Biblioteca).
import {
  CONTEXT_WINDOW_PRESETS, contextWindowLabel, type ContextPreferences,
  BOT_STEP_LIMIT_MAX,
  BOT_STEP_LIMIT_MIN,
  isHexColor,
  type Bot,
} from '@aion/shared';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { BotApprovalRules } from '@/components/approvals/bot-approval-rules';
import { ModelField } from '@/components/models/model-field';
import { useSettingsHref } from '@/components/settings/use-settings-href';
import { Select } from '@/components/ui/select';
import { ContextWindowHelp } from '@/components/settings/context-preferences';
import { fetchContextPreferences } from '@/components/settings/settings-api';
import { useModels } from '@/components/models/use-models';
import { ApiError } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { ArchiveDialog } from './archive-dialog';
import { errorsFromApi, formFromBot, isPresetColor, validateBotForm, type BotFormErrors, type BotFormValues } from './bot-form';
import { BotAvatar } from './bot-avatar';
import { BotConnectorAccounts } from './bot-connector-accounts';
import { BotLoading } from './bot-states';
import { archiveBot, unarchiveBot, updateBot } from './bots-api';
import { ColorPicker } from './color-picker';
import { DeleteBotDialog } from './delete-bot-dialog';
import { useBot } from './use-bot';
import { useHideTabBar } from '@/components/shell/tab-bar-visibility';

const sectionTitle = 'text-xs font-medium uppercase tracking-wide text-subtle';
const fieldError = 'mt-1.5 text-xs text-danger';

/** Junta ids para `aria-describedby`, ignorando os ausentes (ajuda sempre presente, erro só quando existe). */
const describedBy = (...ids: (string | false | undefined)[]): string | undefined => ids.filter(Boolean).join(' ') || undefined;

/** Mensagem segura para toast; erros da API já vêm sem detalhe técnico. */
const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : 'Não foi possível concluir.');

interface BotFormProps {
  /** O agente carregado. */
  bot: Bot;
}

/** Formulário de edição e atalhos para os dados da conversa; arquivos seguem o ciclo de vida do bot. */
function BotForm({ bot }: BotFormProps) {
  const router = useRouter();
  const { csrfToken } = useSession();
  const formRef = useRef<HTMLFormElement>(null);

  const [values, setValues] = useState<BotFormValues>(() => formFromBot(bot));
  // "Personalizada" vale para uma cor salva fora das 12 pré-definidas, ou quando o dono a escolhe.
  const [customColor, setCustomColor] = useState(() => !isPresetColor(bot.color));
  const [errors, setErrors] = useState<BotFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [contextPreferences, setContextPreferences] = useState<ContextPreferences | null>(null);
  const [contextLoadError, setContextLoadError] = useState(false);
  const [contextAttempt, setContextAttempt] = useState(0);
  const models = useModels(true, 'profiles');
  useEffect(() => {
    let cancelled = false;
    fetchContextPreferences().then((saved) => { if (!cancelled) { setContextPreferences(saved); setContextLoadError(false); } }, () => { if (!cancelled) setContextLoadError(true); });
    return () => { cancelled = true; };
  }, [contextAttempt]);
  const favorite = models.state.status === 'ready' ? [...models.state.models].filter((entry) => entry.favorite).sort((a, b) => (a.favoritedAt ?? '').localeCompare(b.favoritedAt ?? '') || a.id.localeCompare(b.id))[0]?.id ?? null : null;
  const effectiveModel = bot.contextModel?.fromConversation ? bot.contextModel.model : values.model ?? (bot.model === null ? bot.contextModel?.model ?? favorite : favorite);
  // Incrementar leva o foco ao primeiro campo com erro, já depois de a tela mostrar `aria-invalid`.
  const [focusRequest, setFocusRequest] = useState(0);

  const [archivedAt, setArchivedAt] = useState(bot.archivedAt);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);

  useEffect(() => {
    if (focusRequest > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusRequest]);

  /** Altera um campo e apaga o erro dele (o dono já está corrigindo). */
  function edit<K extends keyof BotFormValues>(field: K, value: BotFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
  }

  function showErrors(next: BotFormErrors) {
    setErrors(next);
    setFocusRequest((value) => value + 1);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const result = validateBotForm(values);
    if (!result.draft) {
      showErrors(result.errors);
      return;
    }
    setErrors({});
    setFormError(null);
    setSaving(true);
    try {
      const saved = await updateBot(bot.id, result.draft, csrfToken);
      toast('Agente salvo');
      // Mantém "salvando" até a navegação concluir, para um segundo clique não reenviar.
      router.push(`/bots/${saved.id}`);
    } catch (error) {
      setSaving(false);
      if (error instanceof ApiError && error.code === 'BOT_NAME_TAKEN') {
        showErrors({ name: 'Já existe um agente ativo com esse nome.' });
      } else if (error instanceof ApiError && error.code === 'VALIDATION_FAILED') {
        showErrors(errorsFromApi(error.fields));
      } else if (error instanceof ApiError && error.code === 'BOT_NOT_FOUND') {
        setFormError('Este agente não existe mais.');
      } else {
        toast.error(messageOf(error), { duration: Infinity });
      }
    }
  }

  async function confirmArchive() {
    setArchiveBusy(true);
    try {
      await archiveBot(bot.id, csrfToken);
      toast('Agente arquivado');
      router.push(`/bots/${bot.id}`);
    } catch (error) {
      setArchiveBusy(false);
      setArchiveOpen(false);
      toast.error(messageOf(error), { duration: Infinity });
    }
  }

  async function restore() {
    setArchiveBusy(true);
    try {
      const restored = await unarchiveBot(bot.id, csrfToken);
      setArchivedAt(restored.archivedAt);
      toast('Agente desarquivado');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'BOT_NAME_TAKEN') {
        setFormError('Já existe um agente ativo com esse nome. Renomeie este agente e salve antes de desarquivar.');
      } else {
        toast.error(messageOf(error), { duration: Infinity });
      }
    } finally {
      setArchiveBusy(false);
    }
  }

  const previewColor = isHexColor(values.color) ? values.color : '#9CA3AF';
  const settingsHref = useSettingsHref();
  const listHref = settingsHref('agentes');

  return (
    // `max-md:-mb-10` desfaz o respiro de baixo da seção do modal (`pb-10` de `SectionContent`), para o rodapé do celular encostar no fim da rolagem.
    <form ref={formRef} onSubmit={(event) => void onSubmit(event)} noValidate className="mx-auto w-full max-w-[640px] max-md:-mb-10">
      {/* Cabeçalho fixo no topo da rolagem do modal, com Salvar sempre à mão (no celular, no rodapé). A seta volta à lista dos agentes sem salvar (como Cancelar, que
          some no celular por falta de espaço). Como o conteúdo rola por baixo, ele é OPACO, na superfície do modal. */}
      <header className="sticky top-0 z-10 -mx-1 flex h-12 md:h-[52px] items-center justify-between gap-3 border-b border-line bg-surface px-1">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="icon">
            <Link href={listHref} replace scroll={false} aria-label="Voltar aos agentes">
              <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
            </Link>
          </Button>
          <h3 className="min-w-0 truncate text-[18px]/[26px] font-semibold text-fg">
            <span className="md:hidden">Editar </span>
            {bot.name}
          </h3>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button asChild variant="ghost" size="sm" className="max-md:hidden">
            <Link href={listHref} replace scroll={false}>Cancelar</Link>
          </Button>
          <Button type="submit" variant="primary" size="sm" className="max-md:hidden" disabled={saving}>
            {saving ? <LoaderCircle data-icon="LoaderCircle" className="size-4 animate-spin" strokeWidth={1.5} aria-hidden /> : null}
            Salvar
          </Button>
        </div>
      </header>

      <div className="flex flex-col gap-8 pb-6 pt-4">
        {formError ? (
          <p className="rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger" data-testid="form-error">
            {formError}
          </p>
        ) : null}

        <section aria-labelledby="sec-identidade" className="flex flex-col gap-5">
          <h4 id="sec-identidade" className={sectionTitle}>
            Identidade
          </h4>
          <div className="flex flex-col items-start gap-3 md:flex-row md:gap-4">
            {/* Prévia da Faísca na cor atual, ociosa e parada (design: 96 px à esquerda do Nome no desktop e acima dele no celular). A troca de cor é imediata. */}
            <BotAvatar owner={{ name: values.name, color: previewColor }} size={96} state="idle" still />
            <div className="min-w-0 w-full flex-1">
              <Label htmlFor="nome">Nome</Label>
              <Input
                id="nome"
                name="nome"
                value={values.name}
                onChange={(event) => edit('name', event.target.value)}
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={describedBy(errors.name && 'nome-erro')}
              />
              {errors.name ? (
                <p id="nome-erro" className={fieldError}>
                  {errors.name}
                </p>
              ) : null}
            </div>
          </div>
          <ColorPicker
            value={values.color}
            custom={customColor}
            onChange={(color, custom) => {
              setCustomColor(custom);
              edit('color', color);
            }}
            error={errors.color}
          />
        </section>

        <section aria-labelledby="sec-comportamento" className="flex flex-col gap-5">
          <h4 id="sec-comportamento" className={sectionTitle}>
            Comportamento
          </h4>
          <ModelField
            model={values.model}
            effort={values.effort}
            onChange={({ model, effort }) => {
              setValues((current) => ({ ...current, model, effort }));
              setErrors((current) => ({ ...current, model: undefined, effort: undefined }));
              setFormError(null);
              models.reload();
            }}
            error={errors.model ?? errors.effort}
          />
        </section>

        <section aria-labelledby="sec-execucao" className="flex flex-col gap-5">
          <h4 id="sec-execucao" className={sectionTitle}>
            Execução
          </h4>
          <div>
            <Label htmlFor="contexto-bot">Contexto</Label>
            <Select id="contexto-bot" value={values.contextWindowTokens ?? 'global'} onChange={(event) => edit('contextWindowTokens', event.target.value === 'global' ? null : Number(event.target.value) as BotFormValues['contextWindowTokens'])}
              aria-invalid={errors.contextWindowTokens || contextLoadError ? true : undefined} aria-describedby="contexto-bot-ajuda">
              <option value="global">Usar global{contextPreferences ? ` (${contextWindowLabel(contextPreferences.bots)})` : ''}</option>
              {CONTEXT_WINDOW_PRESETS.map((tokens) => <option key={tokens} value={tokens}>{contextWindowLabel(tokens)}</option>)}
            </Select>
            <p id="contexto-bot-ajuda" className="mt-1.5 text-xs text-subtle">{values.contextWindowTokens === null ? `Global: ${contextPreferences ? contextWindowLabel(contextPreferences.bots) : 'carregando…'}` : `Este agente: ${contextWindowLabel(values.contextWindowTokens)}`}.</p>
            {contextPreferences ? <ContextWindowHelp preferred={values.contextWindowTokens ?? contextPreferences.bots} model={effectiveModel} capacity={bot.contextModel?.model === effectiveModel ? bot.contextModel.capacity : models.state.status === 'ready' ? models.state.models.find((entry) => entry.id === effectiveModel)?.contextCapacity ?? null : null} /> : null}
            {errors.contextWindowTokens ? <p role="alert" className={fieldError}>{errors.contextWindowTokens}</p> : null}
            {contextLoadError ? <div><p role="alert" className={fieldError}>Não foi possível ler o contexto global.</p><Button onClick={() => setContextAttempt((value) => value + 1)}>Tentar novamente</Button></div> : null}
          </div>
          <div>
            <Label htmlFor="limite-etapas">Limite de etapas</Label>
            <Input
              id="limite-etapas"
              name="limite-etapas"
              type="number"
              inputMode="numeric"
              min={BOT_STEP_LIMIT_MIN}
              max={BOT_STEP_LIMIT_MAX}
              step={1}
              value={values.stepLimit}
              onChange={(event) => edit('stepLimit', event.target.value)}
              aria-invalid={errors.stepLimit ? true : undefined}
              aria-describedby={describedBy('limite-ajuda', errors.stepLimit && 'limite-erro')}
              className="max-w-56"
            />
            <p id="limite-ajuda" className="mt-1.5 text-xs text-subtle">
              Chamadas de ferramenta por execução
            </p>
            {errors.stepLimit ? (
              <p id="limite-erro" className={fieldError}>
                {errors.stepLimit}
              </p>
            ) : null}
          </div>
        </section>

        <section aria-labelledby="sec-memoria" className="flex flex-col gap-3 max-md:hidden">
          <h4 id="sec-memoria" className={sectionTitle}>
            Memória
          </h4>
          <p className="text-sm text-muted">Notas que o agente relê em toda execução. Você e o agente podem editar; cada alteração vira uma versão restaurável.</p>
          <div>
            <Button asChild variant="secondary">
              <Link href={`/bots/${bot.id}/memoria`}>Abrir memória do agente</Link>
            </Button>
          </div>
        </section>

        <section aria-labelledby="sec-arquivos" className="flex flex-col gap-3 max-md:hidden">
          <h4 id="sec-arquivos" className={sectionTitle}>Arquivos</h4>
          <p className="text-sm text-muted">Arquivos anexados à conversa deste agente. Arquivar mantém os arquivos; excluir definitivamente o agente também os remove.</p>
          <div><Button asChild variant="secondary"><Link href={`/bots/${bot.id}/arquivos`}>Abrir arquivos do agente</Link></Button></div>
        </section>

        <section aria-labelledby="sec-aprovacoes" className="flex flex-col gap-3">
          <h4 id="sec-aprovacoes" className={sectionTitle}>
            Aprovações do agente
          </h4>
          <BotApprovalRules botId={bot.id} />
        </section>

        {/* Contas do Composio liberadas ao bot (phase 13): SÓ LEITURA. A liberação se edita em Configurações → Conexões, a única tela de edição (decisão 7). */}
        <section aria-labelledby="sec-contas" className="flex flex-col gap-3">
          <h4 id="sec-contas" className={sectionTitle}>
            Contas do conector
          </h4>
          <BotConnectorAccounts botId={bot.id} />
        </section>

        <section aria-labelledby="sec-arquivamento" className="flex flex-col gap-3 border-t border-line pt-6">
          <h4 id="sec-arquivamento" className={sectionTitle}>
            Arquivamento
          </h4>
          {archivedAt ? (
            <>
              <p className="text-sm text-muted">Este agente está arquivado. Ele não aparece na lista principal e suas tarefas seguem pausadas.</p>
              {/* Lado a lado no desktop; no mobile empilham em largura total, com a ação de perigo por último (design). */}
              <div className="flex flex-col gap-2 md:flex-row">
                <Button variant="secondary" onClick={() => void restore()} disabled={archiveBusy}>
                  Desarquivar
                </Button>
                <DeleteBotDialog botId={bot.id} botName={bot.name} color={bot.color} />
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-muted">O agente sai da lista principal e suas tarefas são pausadas. Conversa e memória são preservadas.</p>
              <div>
                <ArchiveDialog
                  open={archiveOpen}
                  onOpenChange={setArchiveOpen}
                  botName={bot.name}
                  busy={archiveBusy}
                  onConfirm={() => void confirmArchive()}
                >
                  <Button variant="danger" className="border border-danger/40">
                    Arquivar agente
                  </Button>
                </ArchiveDialog>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Rodapé do celular (catálogo `agenteAjustes`): fixo no fim da rolagem do modal, opaco, com a margem da área segura. A barra inferior não aparece aqui. */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-surface px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        <Button type="submit" variant="primary" className="w-full" disabled={saving}>
          {saving ? <LoaderCircle data-icon="LoaderCircle" className="size-4 animate-spin" strokeWidth={1.5} aria-hidden /> : null}
          Salvar alterações
        </Button>
      </div>
    </form>
  );
}

/** Carrega o bot a editar e entrega o formulário já preenchido (`key={id}` reinicia o carregamento ao trocar de bot). */
/**
 * Agente inexistente ou falha ao carregar, dentro da seção Agentes: sem o cabeçalho de página (`BotNotFound`, `BotLoadError` têm h1 e "Voltar"), com o caminho de
 * volta à lista e, na falha, a nova tentativa.
 */
function EditorUnavailable({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const settingsHref = useSettingsHref();
  return (
    <div className="flex flex-col items-start gap-3 py-4">
      <p role="alert" className="text-sm text-fg">{message}</p>
      <div className="flex flex-wrap gap-2">
        {onRetry ? <Button variant="secondary" size="sm" onClick={onRetry}>Tentar novamente</Button> : null}
        <Button asChild variant="ghost" size="sm">
          <Link href={settingsHref('agentes')} replace scroll={false}>Voltar aos agentes</Link>
        </Button>
      </div>
    </div>
  );
}

function EditLoader({ id }: { id: string }) {
  const { load, retry } = useBot(id);
  if (load.status === 'loading') return <BotLoading />;
  if (load.status === 'not-found') return <EditorUnavailable message="Este agente não existe ou foi removido." />;
  if (load.status === 'error') return <EditorUnavailable message={load.message} onRetry={retry} />;
  return <BotForm bot={load.bot} />;
}

/** Ponto de entrada: edita o agente `botId`. */
export function BotEditor({ botId }: { botId: string }) {
  // Formulário com Salvar: tela de tarefa, sem a barra inferior do celular (UI-01).
  useHideTabBar(true);
  return <EditLoader key={botId} id={botId} />;
}
