'use client';

// Histórico de uma tarefa do agente (rotina; F12 passo 5; design: Histórico da rotina), em `/bots/:id/tarefas/:routineId/historico`: tabela com Previsto, Real, Estado e Ação ("Ver na conversa", que leva
// ao cartão da execução na conversa do bot). Cada linha é um horário previsto já tratado: executado (com o estado da execução), perdido
// (serviço parado há mais de 60 minutos), pulado (a anterior ainda esperava na fila, ou a rotina foi pausada antes de começar) ou manual
// ("Executar agora"). Em 375 px cada linha vira um bloco empilhado. Paginação por "Carregar mais".
import { ROUTINE_HISTORY_LABELS, type RoutineHistoryItem, type RoutineHistoryState, type RoutineView } from '@aion/shared';
import { ArrowLeft, History } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { STATUS_TONE } from '@/components/activities/activities-state';
import { BotLoadError, BotLoading } from '@/components/bots/bot-states';
import { EmptyState } from '@/components/page';
import { BackLink } from '@/components/shell/back-link';
import { StatusBadge, type BadgeTone } from '@/components/settings/status-badge';
import { Button } from '@/components/ui/button';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { formatDateTimeInZone } from '@/lib/format';
import { fetchRoutine, fetchRoutineHistory } from './routines-api';
import { RoutineNotFound } from './routine-states';
import { taskHref } from './task-href';

/** Tom do selo: o dos estados de execução (fonte única em Atividades) mais os dois que só existem no histórico da rotina. */
const TONE: Record<RoutineHistoryState, BadgeTone> = { ...STATUS_TONE, missed: 'warning', skipped: 'neutral' };

type Load =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; routine: RoutineView; items: RoutineHistoryItem[]; nextCursor: string | null };

/** Histórico completo da rotina `routineId` do agente `agentId`; a rotina de outro agente não existe ali. */
export function RoutineHistoryView({ routineId, agentId }: { routineId: string; agentId: string }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchRoutine(routineId), fetchRoutineHistory(routineId, null)]).then(
      ([routine, page]) => {
        if (!cancelled) setLoad({ status: 'ready', routine, items: page.items, nextCursor: page.nextCursor });
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.code === 'ROUTINE_NOT_FOUND') setLoad({ status: 'not-found' });
        else setLoad({ status: 'error', message: error instanceof ApiError ? error.message : 'Não foi possível carregar o histórico.' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [routineId, attempt]);

  const loadMore = useCallback(async () => {
    if (load.status !== 'ready' || load.nextCursor === null) return;
    setLoadingMore(true);
    try {
      const page = await fetchRoutineHistory(routineId, load.nextCursor);
      setLoad((current) => (current.status === 'ready' ? { ...current, items: [...current.items, ...page.items], nextCursor: page.nextCursor } : current));
    } catch (error) {
      setLoad({ status: 'error', message: apiErrorMessage(error) });
    } finally {
      setLoadingMore(false);
    }
  }, [load, routineId]);

  if (load.status === 'loading') return <BotLoading label="Carregando histórico" />;
  if (load.status === 'not-found' || (load.status === 'ready' && load.routine.bot.id !== agentId)) return <RoutineNotFound agentId={agentId} />;
  if (load.status === 'error') {
    return (
      <BotLoadError
        message={load.message}
        onRetry={() => {
          setLoad({ status: 'loading' });
          setAttempt((value) => value + 1);
        }}
      />
    );
  }

  const { routine, items, nextCursor } = load;
  return (
    <div className="mx-auto w-full max-w-[920px]">
      <header className="flex min-h-12 md:min-h-[52px] items-center gap-2 px-4 md:gap-3 md:px-6">
        {/* No celular o "Voltar" é o do pai fixo (a tarefa, `BackLink`); no desktop segue o atalho para o editor da tarefa. */}
        <BackLink />
        <Button asChild variant="ghost" size="icon" className="max-md:hidden">
          <Link href={taskHref(agentId, routine.id)} aria-label="Voltar para a tarefa">
            <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-[18px]/[26px] font-semibold text-fg" title={routine.name}>
          Histórico: {routine.name}
        </h1>
      </header>

      {items.length === 0 ? (
        <EmptyState icon={History}>Ainda não executou.</EmptyState>
      ) : (
        <div className="px-4 pb-10 md:px-6">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Execuções de {routine.name}</caption>
            <thead className="max-md:sr-only">
              <tr className="border-b border-line text-xs font-medium uppercase tracking-wide text-subtle">
                <th scope="col" className="py-2 pr-4 font-medium">Previsto</th>
                <th scope="col" className="py-2 pr-4 font-medium">Real</th>
                <th scope="col" className="py-2 pr-4 font-medium">Estado</th>
                <th scope="col" className="py-2 font-medium">Ação</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-line max-md:flex max-md:flex-wrap max-md:items-center max-md:justify-between max-md:gap-x-4 max-md:gap-y-1 max-md:py-3">
                  <td className="py-3 pr-4 tabular-nums max-md:p-0">
                    <span className="md:hidden text-xs text-subtle">Previsto: </span>
                    {formatDateTimeInZone(item.scheduledFor, routine.timezone)}
                    {item.manual ? <span className="ml-2 text-xs text-subtle">(manual)</span> : null}
                  </td>
                  <td className="py-3 pr-4 tabular-nums text-muted max-md:order-3 max-md:w-full max-md:p-0 max-md:text-xs">
                    <span className="md:hidden text-subtle">Real: </span>
                    {item.startedAt ? formatDateTimeInZone(item.startedAt, routine.timezone) : '—'}
                  </td>
                  <td className="py-3 pr-4 max-md:p-0">
                    <StatusBadge tone={TONE[item.state]}>{ROUTINE_HISTORY_LABELS[item.state]}</StatusBadge>
                  </td>
                  <td className="py-3 max-md:order-4 max-md:p-0">
                    {item.messageId ? (
                      <Link href={`/bots/${routine.bot.id}?mensagem=${item.messageId}`} className="text-fg underline underline-offset-4">
                        Ver na conversa
                      </Link>
                    ) : (
                      <span className="text-subtle">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {nextCursor !== null ? (
            <div className="mt-4 flex justify-center">
              <Button variant="secondary" onClick={() => void loadMore()} disabled={loadingMore}>
                Carregar mais
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Quantas execuções a coluna da tarefa do agente mostra. */
const RECENT_RUNS = 5;

/**
 * As execuções mais recentes da rotina, compactas, ao lado do editor da tarefa do agente (`/bots/:id/tarefas/:routineId`), com o link para o histórico inteiro.
 * Falha de leitura vira uma linha de aviso: o editor ao lado continua usável.
 */
export function RoutineRecentRuns({ routine }: { routine: RoutineView }) {
  const [load, setLoad] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; items: RoutineHistoryItem[] }>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    fetchRoutineHistory(routine.id, null).then(
      (page) => {
        if (!cancelled) setLoad({ status: 'ready', items: page.items.slice(0, RECENT_RUNS) });
      },
      () => {
        if (!cancelled) setLoad({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [routine.id]);

  return (
    <section aria-labelledby="tarefa-historico" className="flex flex-col gap-2">
      <h2 id="tarefa-historico" className="text-xs font-medium uppercase tracking-wide text-subtle">
        Últimas execuções
      </h2>
      {load.status === 'loading' ? (
        <p role="status" className="text-sm text-muted">Carregando…</p>
      ) : load.status === 'error' ? (
        <p className="text-sm text-danger">Não foi possível carregar as execuções.</p>
      ) : load.items.length === 0 ? (
        <p className="text-sm text-muted">Ainda não executou.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {load.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span className="tabular-nums text-muted">{formatDateTimeInZone(item.scheduledFor, routine.timezone)}</span>
              {item.messageId ? (
                <Link href={`/bots/${routine.bot.id}?mensagem=${item.messageId}`} aria-label={`${ROUTINE_HISTORY_LABELS[item.state]}: ver na conversa`}>
                  <StatusBadge tone={TONE[item.state]}>{ROUTINE_HISTORY_LABELS[item.state]}</StatusBadge>
                </Link>
              ) : (
                <StatusBadge tone={TONE[item.state]}>{ROUTINE_HISTORY_LABELS[item.state]}</StatusBadge>
              )}
            </li>
          ))}
        </ul>
      )}
      <Link href={taskHref(routine.bot.id, routine.id, 'historico')} className="text-sm text-fg underline underline-offset-4">
        Ver o histórico inteiro
      </Link>
    </section>
  );
}

