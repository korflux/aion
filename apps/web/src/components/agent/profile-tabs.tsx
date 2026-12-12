'use client';

// As quatro abas do perfil do agente (`profile-panel.tsx`), cada uma lida só quando é aberta e sem nada novo no servidor além das rotas do passo 4:
//  - Tarefas: as tarefas programadas do agente (o store de rotinas, recortado pelo agente) e o feed "Hoje" (A8): as execuções do agente desde a meia-noite no fuso
//    do dono, relidas quando o estado do agente muda.
//  - Aprovações: as pendentes do agente com Aprovar e Recusar (a mesma rota do cartão da conversa) e o histórico das resolvidas (A7), paginado.
//  - Biblioteca: os itens mais recentes da Biblioteca do agente; doc e tabela abrem no painel de artefato da conversa (ou na página própria, no celular).
//  - Alma: os cartões da Alma e da memória e "Aprendeu recentemente" (A3), as últimas versões da Alma gravadas pelo próprio agente; a mais recente, se ainda é a
//    vigente, tem Desfazer (restaura a versão anterior como versão nova). Versões mais antigas não têm Desfazer: desfazê-las levaria junto o que veio depois.
//
// As páginas de cada aba ficam dentro do agente: a tarefa em `/bots/:id/tarefas/:routineId` (e a nova em `/tarefas/nova`), a Biblioteca em `/bots/:id/biblioteca` e a
// Alma em `/bots/:id/alma`.
import {
  APPROVAL_STATUS_LABELS,
  RUN_STATUS_LABELS,
  type ApprovalDecision,
  type ApprovalHistoryItem,
  type Bot,
  type BotSummary,
  type LibraryItem,
  type MemoryView,
  type PendingActivity,
  type RecentActivity,
} from '@aion/shared';
import { CalendarClock, Check, ChevronRight, FileText, Image as ImageIcon, Layers, Paperclip, Plus, Table2, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { conversationHref, originLabel } from '@/components/activities/activities-state';
import { respondApproval } from '@/components/approvals/approvals-api';
import { formatExpiry } from '@/components/approvals/approvals-state';
import { notifyApprovalsChanged } from '@/components/approvals/pending-approvals';
import { fetchMemory } from '@/components/memory/memory-api';
import { useRoutines } from '@/components/routines/routines-store';
import { useAppSettings } from '@/components/settings/settings-provider';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { browserTimeZone, formatNextRun, formatRelativeTime, formatTimeInZone, startOfDayInZone } from '@/lib/format';
import { useSession } from '@/lib/session-context';
import { useNow } from '@/lib/use-now';
import { fetchAgentActivities, fetchApprovalHistory, fetchLibrary, fetchSoulAutolearn } from './agent-api';
import { SoulLearnings } from './soul-learnings';
import { useSettingsHref } from '@/components/settings/use-settings-href';

export type ProfileTab = 'tarefas' | 'aprovacoes' | 'biblioteca' | 'alma';

type Load<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/**
 * Lê `fetcher` ao montar, sempre que ele muda (as dependências do chamador entram no `useCallback` dele) e quando `refreshKey` muda (o estado do agente). Numa
 * releitura que falha, o que já está na tela continua; só a primeira carga mostra o erro. `reload` relê sem voltar ao carregando.
 */
function useLoad<T>(fetcher: () => Promise<T>, refreshKey?: string): { load: Load<T>; reload: () => void } {
  const [load, setLoad] = useState<Load<T>>({ status: 'loading' });
  const reload = useCallback(() => {
    fetcher().then(
      (data) => setLoad({ status: 'ready', data }),
      (error: unknown) => setLoad((current) => (current.status === 'ready' ? current : { status: 'error', message: apiErrorMessage(error) })),
    );
  }, [fetcher]);
  useEffect(reload, [reload, refreshKey]);
  return { load, reload };
}

/** Fuso do dono para as datas do perfil; enquanto as preferências não chegam, o do navegador. */
function useOwnerTimeZone(): string {
  const { load } = useAppSettings();
  return load.status === 'ready' ? load.saved.timeZone : (browserTimeZone() ?? 'UTC');
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold text-fg">{children}</h3>
      {aside ? <span className="text-xs text-muted">{aside}</span> : null}
    </div>
  );
}

/** Estado de carregando ou de erro de uma seção: o texto ocupa o lugar da lista, sem inventar conteúdo. */
function LoadState({ load, label }: { load: Load<unknown>; label: string }) {
  if (load.status === 'loading') return <p role="status" className="text-sm text-muted">Carregando {label}…</p>;
  if (load.status === 'error') return <p className="text-sm text-danger">{load.message}</p>;
  return null;
}

/** Linha de lista do perfil: ícone, título, uma linha de detalhe e, quando leva a outra tela, o link e a seta. */
function Row({ icon, title, detail, href, children }: { icon: ReactNode; title: string; detail?: ReactNode; href?: string; children?: ReactNode }) {
  const body = (
    <>
      <span aria-hidden className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-surface text-muted">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-fg" title={title}>
          {title}
        </span>
        {detail ? <span className="text-xs text-muted">{detail}</span> : null}
        {children}
      </span>
      {href ? <ChevronRight aria-hidden className="mt-1.5 size-4 shrink-0 text-muted" strokeWidth={1.5} /> : null}
    </>
  );
  const className = 'flex items-start gap-3 rounded-md px-2 py-2';
  return (
    <li>
      {href ? (
        <Link href={href} className={cn(className, 'transition-colors hover:bg-surface-hover')}>
          {body}
        </Link>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  );
}

// ---- Tarefas ----

function TasksPane({ bot, runState }: { bot: Bot; runState: BotSummary['runState'] }) {
  const { status, routines } = useRoutines();
  const mine = routines.filter((routine) => routine.bot.id === bot.id && routine.status !== 'completed');
  const active = mine.filter((routine) => routine.status === 'active').length;
  const timeZone = useOwnerTimeZone();
  const fetchToday = useCallback(() => fetchAgentActivities(bot.id, startOfDayInZone(new Date(), timeZone)), [bot.id, timeZone]);
  // A execução que começa, pausa ou termina muda o estado do agente: o feed relê na hora, sem relógio próprio.
  const { load } = useLoad(fetchToday, runState);

  return (
    <>
      <section aria-labelledby="perfil-tarefas" className="flex flex-col gap-1">
        <SectionTitle aside={active > 0 ? `${active} ${active === 1 ? 'ativa' : 'ativas'}` : undefined}>
          <span id="perfil-tarefas">Tarefas programadas</span>
        </SectionTitle>
        {status === 'ready' || mine.length > 0 ? (
          mine.length > 0 ? (
            <ul className="-mx-2 flex flex-col">
              {mine.map((routine) => (
                <Row
                  key={routine.id}
                  icon={<CalendarClock className="size-4" strokeWidth={1.5} />}
                  title={routine.name}
                  detail={routine.status === 'paused' ? 'Pausada' : routine.nextRunAt ? formatNextRun(routine.nextRunAt, routine.timezone) : 'Sem próxima execução'}
                  href={`/bots/${bot.id}/tarefas/${routine.id}`}
                />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nenhuma tarefa programada.</p>
          )
        ) : (
          <p role="status" className="text-sm text-muted">{status === 'error' ? 'Não foi possível carregar as tarefas.' : 'Carregando tarefas…'}</p>
        )}
        <Button asChild variant="ghost" size="sm" className="self-start">
          <Link href={`/bots/${bot.id}/tarefas/nova`}>
            <Plus className="size-4" strokeWidth={1.5} aria-hidden />
            Nova tarefa programada
          </Link>
        </Button>
      </section>

      <section aria-labelledby="perfil-hoje" className="flex flex-col gap-1">
        <SectionTitle>
          <span id="perfil-hoje">Hoje</span>
        </SectionTitle>
        <LoadState load={load} label="o dia" />
        {load.status === 'ready' ? (
          load.data.items.length > 0 ? (
            <ul className="-mx-2 flex flex-col">
              {load.data.items.map((item) => (
                <TodayRow key={item.runId} bot={bot} item={item} timeZone={timeZone} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nada por aqui hoje.</p>
          )
        ) : null}
      </section>
    </>
  );
}

function TodayRow({ bot, item, timeZone }: { bot: Bot; item: RecentActivity; timeZone: string }) {
  const failed = item.status === 'failed' || item.status === 'limit_reached';
  const owner = { bot: { id: bot.id, name: bot.name, color: bot.color, archived: bot.archivedAt !== null } };
  return (
    <Row
      icon={failed ? <X className="size-4 text-danger" strokeWidth={1.5} /> : <Check className="size-4" strokeWidth={1.5} />}
      title={originLabel(item)}
      detail={`${RUN_STATUS_LABELS[item.status]} · ${formatTimeInZone(item.createdAt, timeZone)}`}
      href={item.messageId !== null ? conversationHref(owner, item.messageId) : undefined}
    />
  );
}

// ---- Aprovações ----

/** O que a decisão registrada acrescenta ao estado ("Aprovada · sempre permitir"): só as que gravaram regra. */
const DECISION_SUFFIX: Partial<Record<ApprovalDecision, string>> = { allow_always: 'sempre permitir', deny_always: 'negar sempre' };

function ApprovalsPane({ bot, runState }: { bot: Bot; runState: BotSummary['runState'] }) {
  const settingsHref = useSettingsHref();
  const fetchPending = useCallback(() => fetchAgentActivities(bot.id), [bot.id]);
  // A aprovação que chega ou é resolvida por outro caminho muda o estado do agente (aguardando ↔ não): as duas listas releem.
  const { load: pending, reload: reloadPending } = useLoad(fetchPending, runState);
  const [history, setHistory] = useState<{ items: ApprovalHistoryItem[]; next: string | null } | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(
    (cursor: string | null) => {
      fetchApprovalHistory(bot.id, cursor).then(
        (page) => setHistory((current) => ({ items: cursor === null ? page.items : [...(current?.items ?? []), ...page.items], next: page.nextCursor })),
        (error: unknown) => setHistoryError(apiErrorMessage(error)),
      );
    },
    [bot.id],
  );
  useEffect(() => loadHistory(null), [loadHistory, runState]);
  const refresh = useCallback(() => {
    reloadPending();
    loadHistory(null);
  }, [reloadPending, loadHistory]);

  return (
    <>
      <section aria-labelledby="perfil-aguardando" className="flex flex-col gap-1">
        <SectionTitle>
          <span id="perfil-aguardando">Aguardando você</span>
        </SectionTitle>
        <LoadState load={pending} label="as pendências" />
        {pending.status === 'ready' ? (
          pending.data.pending.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {pending.data.pending.map((item) => (
                <PendingApproval key={item.approvalId} bot={bot} item={item} onDone={refresh} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nada aguardando você.</p>
          )
        ) : null}
      </section>

      <section aria-labelledby="perfil-historico" className="flex flex-col gap-1">
        <SectionTitle>
          <span id="perfil-historico">Histórico</span>
        </SectionTitle>
        {history === null ? (
          historyError ? <p className="text-sm text-danger">{historyError}</p> : <p role="status" className="text-sm text-muted">Carregando o histórico…</p>
        ) : history.items.length > 0 ? (
          <>
            <ul className="-mx-2 flex flex-col">
              {history.items.map((item) => (
                <Row
                  key={item.id}
                  icon={item.status === 'approved' ? <Check className="size-4" strokeWidth={1.5} /> : <X className="size-4" strokeWidth={1.5} />}
                  title={item.actionLabel}
                  detail={[
                    item.accountLabel,
                    [APPROVAL_STATUS_LABELS[item.status], item.decision ? DECISION_SUFFIX[item.decision] : undefined].filter(Boolean).join(' · '),
                    formatRelativeTime(item.decidedAt),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  href={item.messageId !== null ? `/bots/${bot.id}?mensagem=${item.messageId}` : undefined}
                />
              ))}
            </ul>
            {history.next !== null ? (
              <Button variant="ghost" size="sm" className="self-start" onClick={() => loadHistory(history.next)}>
                Carregar mais
              </Button>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted">Nenhuma aprovação resolvida ainda.</p>
        )}
      </section>

      <Link href={settingsHref('agentes', bot.id)} className="text-sm font-medium text-info underline-offset-4 hover:underline">
        Regras de aprovação de {bot.name}
      </Link>
    </>
  );
}

/** Pendência do agente com Aprovar (uma vez) e Recusar, pela mesma rota do cartão da conversa; "Sempre" fica no cartão, onde a ação inteira está à vista. */
function PendingApproval({ bot, item, onDone }: { bot: Bot; item: PendingActivity; onDone: () => void }) {
  const { csrfToken } = useSession();
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);
  async function respond(decision: 'allow_once' | 'deny') {
    setBusy(true);
    try {
      await respondApproval(item.approvalId, decision, csrfToken);
      notifyApprovalsChanged();
      onDone();
    } catch (error) {
      toast.error(apiErrorMessage(error));
      setBusy(false);
    }
  }
  const detail = [item.accountLabel, item.docTitle ? `Doc "${item.docTitle}"` : undefined, formatExpiry(item.expiresAt, now)].filter(Boolean).join(' · ');
  return (
    <li className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-fg">{item.actionLabel}</p>
        <p className="text-xs text-muted">{detail}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void respond('allow_once')}>
          Aprovar
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void respond('deny')}>
          Recusar
        </Button>
        {item.messageId !== null ? (
          <Link href={`/bots/${bot.id}?mensagem=${item.messageId}`} className="ml-auto text-xs font-medium text-info underline-offset-4 hover:underline">
            Ver na conversa
          </Link>
        ) : null}
      </div>
    </li>
  );
}

// ---- Biblioteca ----

/** Quantos itens a aba mostra; a lista inteira, com busca e filtros, é a página da Biblioteca. */
const LIBRARY_PREVIEW = 6;

const LIBRARY_KIND: Record<LibraryItem['type'], string> = { doc: 'Doc', table: 'Tabela', file: 'Arquivo' };

function LibraryPane({ bot, artifactHref }: { bot: Bot; artifactHref: (target: { type: 'doc' | 'table'; id: string }) => string }) {
  const fetcher = useCallback(() => fetchLibrary(bot.id), [bot.id]);
  const { load } = useLoad(fetcher);
  return (
    <section aria-labelledby="perfil-biblioteca" className="flex flex-col gap-1">
      <SectionTitle>
        <span id="perfil-biblioteca">Biblioteca</span>
      </SectionTitle>
      <LoadState load={load} label="a Biblioteca" />
      {load.status === 'ready' ? (
        load.data.items.length > 0 ? (
          <ul className="-mx-2 flex flex-col">
            {load.data.items.slice(0, LIBRARY_PREVIEW).map((item) => (
              <Row
                key={`${item.type}:${item.id}`}
                icon={
                  item.type === 'doc' ? (
                    <FileText className="size-4" strokeWidth={1.5} />
                  ) : item.type === 'table' ? (
                    <Table2 className="size-4" strokeWidth={1.5} />
                  ) : item.file?.kind === 'image' ? (
                    <ImageIcon className="size-4" strokeWidth={1.5} />
                  ) : (
                    <Paperclip className="size-4" strokeWidth={1.5} />
                  )
                }
                title={item.title}
                detail={`${LIBRARY_KIND[item.type]} · ${formatRelativeTime(item.updatedAt)}`}
                href={item.type === 'file' ? `/bots/${bot.id}/arquivos` : artifactHref({ type: item.type, id: item.id })}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">A Biblioteca de {bot.name} está vazia.</p>
        )
      ) : null}
      <Button asChild size="sm" className="self-start">
        <Link href={`/bots/${bot.id}/biblioteca`}>Abrir a Biblioteca</Link>
      </Button>
    </section>
  );
}

// ---- Alma ----

interface SoulData {
  soul: MemoryView;
  memory: MemoryView;
  autolearn: boolean;
}

/** Quantos aprendizados recentes a aba mostra. */
const LEARNED_PREVIEW = 3;

async function fetchSoulData(botId: string): Promise<SoulData> {
  const [soul, memory, autolearn] = await Promise.all([fetchMemory({ kind: 'soul', botId }), fetchMemory({ kind: 'bot', botId }), fetchSoulAutolearn()]);
  return { soul, memory, autolearn: autolearn.enabled };
}

function SoulPane({ bot }: { bot: Bot }) {
  const settingsHref = useSettingsHref();
  const fetcher = useCallback(() => fetchSoulData(bot.id), [bot.id]);
  const { load, reload } = useLoad(fetcher);

  return (
    <>
      <section aria-labelledby="perfil-alma" className="flex flex-col gap-2">
        <SectionTitle>
          <span id="perfil-alma">Alma</span>
        </SectionTitle>
        <LoadState load={load} label="a Alma" />
        {load.status === 'ready' ? (
          <div className="grid grid-cols-2 gap-2">
            <Link
              href={`/bots/${bot.id}/alma`}
              className="flex flex-col gap-1 rounded-md border border-line bg-surface p-3 transition-colors hover:bg-surface-hover"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Alma</p>
              <p className="text-sm text-fg">Quem {bot.name} é, como trabalha e o que busca</p>
              <p className="mt-auto text-xs text-muted">
                v{load.data.soul.version} · {load.data.autolearn ? 'aprende sozinha' : 'só propõe'}
              </p>
            </Link>
            <Link
              href={`/bots/${bot.id}/memoria`}
              className="flex flex-col gap-1 rounded-md border border-line bg-surface p-3 transition-colors hover:bg-surface-hover"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Memória</p>
              <p className="text-sm text-fg">Fatos sobre você e o trabalho</p>
              <p className="mt-auto text-xs text-muted">
                {load.data.memory.content.length.toLocaleString('pt-BR')} / {load.data.memory.limit.toLocaleString('pt-BR')} · v{load.data.memory.version}
              </p>
            </Link>
          </div>
        ) : null}
      </section>

      {load.status === 'ready' ? (
        <section aria-labelledby="perfil-aprendeu" className="flex flex-col gap-1">
          <SectionTitle>
            <span id="perfil-aprendeu">Aprendeu recentemente</span>
          </SectionTitle>
          <SoulLearnings botId={bot.id} botName={bot.name} currentVersion={load.data.soul.version} limit={LEARNED_PREVIEW} onUndone={reload} />
        </section>
      ) : null}

      <Link
        href={settingsHref('regras')}
        scroll={false}
        className="flex items-center gap-3 rounded-md border border-line px-3 py-2 text-sm transition-colors hover:bg-surface-hover"
      >
        <Layers aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.5} />
        <span className="flex-1">
          <span className="block font-medium text-fg">Regras globais</span>
          <span className="block text-xs text-muted">Valem para todos os agentes · Editar em Configurações</span>
        </span>
      </Link>
    </>
  );
}

/** A aba aberta. Montada de novo a cada troca (`key` no chamador), então cada aba lê os dados só quando aparece. */
export function ProfileTabPane({
  tab,
  bot,
  runState,
  artifactHref,
}: {
  tab: ProfileTab;
  bot: Bot;
  runState: BotSummary['runState'];
  artifactHref: (target: { type: 'doc' | 'table'; id: string }) => string;
}) {
  switch (tab) {
    case 'tarefas':
      return <TasksPane bot={bot} runState={runState} />;
    case 'aprovacoes':
      return <ApprovalsPane bot={bot} runState={runState} />;
    case 'biblioteca':
      return <LibraryPane bot={bot} artifactHref={artifactHref} />;
    case 'alma':
      return <SoulPane bot={bot} />;
  }
}
