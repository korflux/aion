'use client';

// As duas linhas centralizadas da conversa: o separador de dia (C9) e as tarefas do dia que terminaram sem nada a contar (C7 e QUIET-01), recolhidas numa só.
import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { cn } from '@/lib/cn';
import { formatPastDayInZone, formatTimeInZone } from '@/lib/format';
import { useNow } from '@/lib/use-now';
import type { Entry } from './timeline';

export function DaySeparator({ at }: { at: string }) {
  const timeZone = useOwnerTimeZone();
  // Uma conversa aberta passa da meia-noite: "Hoje" vira "Ontem" sem recarregar.
  const now = useNow(60_000);
  return (
    <p data-day="" className="flex items-center gap-3 text-xs font-medium text-subtle before:flex-1 before:border-t before:border-line after:flex-1 after:border-t after:border-line">
      {formatPastDayInZone(at, timeZone, new Date(now))}
    </p>
  );
}

export function QuietRuns({ entry, highlightId }: { entry: Extract<Entry, { type: 'quiet' }>; highlightId: string | null }) {
  const timeZone = useOwnerTimeZone();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const count = entry.runs.length;
  return (
    <div data-quiet="" className={cn('relative rounded-md text-center text-[13px] text-muted', highlightId !== null && entry.itemIds.includes(highlightId) && 'outline-2 outline-focus')}>
      {entry.itemIds.map((id) => (
        <span key={id} id={`message-${id}`} className="absolute top-0" />
      ))}
      <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((value) => !value)} className="inline-flex h-9 items-center gap-1 rounded-md px-2 hover:bg-surface-hover hover:text-fg max-md:h-11">
        {`${count} ${count === 1 ? 'verificação' : 'verificações'} sem novidade`}
        <ChevronRight className={cn('size-4 transition-transform duration-150', open && 'rotate-90')} strokeWidth={1.5} aria-hidden />
      </button>
      {open ? (
        <ul id={listId} className="pt-1 pb-2 leading-[22px] [overflow-wrap:anywhere]">
          {entry.runs.map((run) => (
            <li key={run.id}>
              {formatTimeInZone(run.at, timeZone)} · {run.card.routineName}: {run.card.quietReason}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
