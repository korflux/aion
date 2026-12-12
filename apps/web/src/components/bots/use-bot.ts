'use client';

// Carrega um bot completo (GET /api/bots/:id) para o editor e a conversa. O componente que usa este hook deve
// receber `key={id}`: assim o estado reinicia sozinho quando o id muda, sem setState dentro de efeito.
// Alterações feitas por `bots-api` (salvar, arquivar, desarquivar) chegam por `publishBot` a todo hook montado com o mesmo id: o editor abre no modal
// de Configurações por cima da conversa, que continua montada e, sem o aviso, mostraria o nome e o estado de antes.
import type { Bot } from '@aion/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/api-client';

export type BotLoad =
  | { status: 'loading' }
  | { status: 'ready'; bot: Bot }
  | { status: 'not-found' }
  | { status: 'error'; message: string };

const listeners = new Set<(bot: Bot) => void>();

/** Entrega o bot devolvido por uma alteração aos `useBot` montados com o mesmo id. */
export function publishBot(bot: Bot): void {
  for (const listener of listeners) listener(bot);
}

export function useBot(id: string): { load: BotLoad; retry: () => void; replace: (bot: Bot) => void } {
  const [load, setLoad] = useState<BotLoad>({ status: 'loading' });
  // Incrementar dispara nova busca (tentar de novo depois de erro).
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiFetch<Bot>(`/api/bots/${id}`).then(
      (bot) => {
        if (!cancelled) setLoad({ status: 'ready', bot });
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.code === 'BOT_NOT_FOUND') setLoad({ status: 'not-found' });
        else setLoad({ status: 'error', message: error instanceof ApiError ? error.message : 'Não foi possível carregar o agente.' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  useEffect(() => {
    const listener = (bot: Bot) => {
      if (bot.id === id) setLoad({ status: 'ready', bot });
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [id]);

  const retry = useCallback(() => {
    setLoad({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);
  /** Troca o bot carregado pelo devolvido por uma alteração (arquivar, desarquivar). */
  const replace = useCallback((bot: Bot) => setLoad({ status: 'ready', bot }), []);

  return { load, retry, replace };
}
