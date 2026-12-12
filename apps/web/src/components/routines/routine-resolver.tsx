'use client';

// Endereços antigos de rotina (`/rotinas/:id` e `/rotinas/:id/historico`, que cartões, avisos e favoritos salvos ainda trazem): a rotina não diz o agente na URL,
// então esta tela lê a rotina e troca o endereço pelo da tarefa dentro do agente (`taskHref`), preservando a query (`?cartao=` do "Editar" do cartão). Sem a
// rotina, "Não encontrado" com o caminho para o Início. Não pode ser um 308 do `next.config.ts`, que não conhece o agente.
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BotLoadError, BotLoading } from '@/components/bots/bot-states';
import { ApiError } from '@/lib/api-client';
import { RoutineNotFound } from './routine-states';
import { fetchRoutine } from './routines-api';
import { taskHref } from './task-href';

type Resolution = { status: 'loading' } | { status: 'not-found' } | { status: 'error'; message: string };

export function RoutineResolver({ routineId, part }: { routineId: string; part?: 'historico' }) {
  const router = useRouter();
  const search = useSearchParams().toString();
  const [state, setState] = useState<Resolution>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchRoutine(routineId).then(
      (routine) => {
        if (!cancelled) router.replace(`${taskHref(routine.bot.id, routine.id, part)}${search ? `?${search}` : ''}`);
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.code === 'ROUTINE_NOT_FOUND') setState({ status: 'not-found' });
        else setState({ status: 'error', message: error instanceof ApiError ? error.message : 'Não foi possível carregar a tarefa.' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [routineId, part, search, router, attempt]);

  if (state.status === 'not-found') return <RoutineNotFound />;
  if (state.status === 'error') {
    return (
      <BotLoadError
        message={state.message}
        onRetry={() => {
          setState({ status: 'loading' });
          setAttempt((value) => value + 1);
        }}
      />
    );
  }
  return <BotLoading label="Carregando tarefa" />;
}
