'use client';

// "Últimas decisões" em Ajustes → Proatividade (P10): quando um agente falou ou preferiu calar, e por quê, para o dono calibrar o nível. "Ver" abre a conversa na
// mensagem. Só leitura, com o próprio erro: uma falha aqui não esconde os controles de cima.
import { type ProactiveDecisionView } from '@aion/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { fetchProactiveDecisions } from '@/components/settings/settings-api';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { Button } from '@/components/ui/button';
import { ListGroup, ListSkeleton } from '@/components/ui/list';
import { apiErrorMessage } from '@/lib/api-client';
import { formatPastInZone } from '@/lib/format';

/** A lista já lida; separada da leitura para o teste desenhar cada estado. */
export function DecisionList({ items, timeZone, now }: { items: readonly ProactiveDecisionView[]; timeZone: string; now?: Date }) {
  if (items.length === 0) return <p className="text-[13px]/5 text-subtle">Nada por enquanto. Aqui aparece quando um agente falou ou preferiu ficar em silêncio.</p>;
  return (
    <ListGroup>
      {items.map((item) => (
        <li key={item.id} className="flex min-h-14 items-center gap-3 px-3 py-1.5">
          <BotAvatar owner={item.bot} size={32} still className="shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium text-fg [overflow-wrap:anywhere]">
              {item.bot.name} {item.outcome === 'spoke' ? 'falou' : 'ficou em silêncio'}
            </span>
            <span className="text-[13px]/[18px] text-muted [overflow-wrap:anywhere]">
              {formatPastInZone(item.at, timeZone, now)}
              {item.reason ? ` · ${item.reason}` : ''}
            </span>
          </span>
          {item.messageId !== null ? (
            <Button variant="ghost" size="sm" asChild>
              <Link href={`/bots/${item.bot.id}?mensagem=${item.messageId}`} aria-label={`Ver a mensagem de ${item.bot.name}`}>
                Ver
              </Link>
            </Button>
          ) : null}
        </li>
      ))}
    </ListGroup>
  );
}

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; items: ProactiveDecisionView[] };

export function RecentDecisions() {
  const timeZone = useOwnerTimeZone();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const read = useCallback(() => {
    fetchProactiveDecisions().then(
      ({ items }) => setLoad({ status: 'ready', items }),
      (error: unknown) => setLoad({ status: 'error', message: apiErrorMessage(error) }),
    );
  }, []);
  useEffect(read, [read]);

  if (load.status === 'loading') return <ListSkeleton label="Carregando as últimas decisões" rows={2} />;
  if (load.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          {load.message}
        </p>
        <Button onClick={read}>Tentar novamente</Button>
      </div>
    );
  }
  return <DecisionList items={load.items} timeZone={timeZone} />;
}
