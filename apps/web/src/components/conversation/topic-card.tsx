'use client';

// O bloco "Vai cuidar" (tela "Você conta" de `docs/identidade/telas/18-cuidar-do-assunto-ui.html`): o agente passou a cuidar de um assunto. Informa sem pedir decisão, com "Ver
// etapas" e "Desfazer". O que veio de e-mail também sai da agenda ao desfazer; o que o dono contou continua nela, e a linha diz qual dos dois aconteceu.
import type { Bot, TopicCard } from '@aion/shared';
import { Clock, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { cancelTopic } from '@/components/agent/agent-api';
import { TopicSteps, inCalendar } from '@/components/proactivity/topic-steps';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { apiErrorMessage } from '@/lib/api-client';
import { formatDayInZone } from '@/lib/format';
import { useSession } from '@/lib/session-context';
import { SystemLine } from './card-frame';

const ACTION = 'min-h-9 text-sm font-medium text-info hover:underline disabled:opacity-50 max-md:min-h-11';

const undoneText = (card: TopicCard): string => {
  if (card.calendar === 'removed') return 'Desfeito: não vai cuidar e saiu da agenda';
  // Assunto de e-mail recém-desfeito: o que houve com a agenda só se sabe pelo cartão que o servidor regrava.
  if (card.source === 'email' && card.status === 'active') return 'Não vai cuidar';
  return inCalendar(card) ? 'Não vai cuidar. Continua na agenda' : 'Não vai cuidar';
};

export function TopicCardView({ card, bot }: { card: TopicCard; bot: Pick<Bot, 'id' | 'name'> }) {
  const { csrfToken } = useSession();
  const timeZone = useOwnerTimeZone();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  /** Desfeito aqui: a linha muda com a resposta da chamada, antes de o cartão novo chegar pelo SSE. */
  const [undone, setUndone] = useState(false);
  const pending = card.steps.filter((step) => step.status === 'pending');

  if (undone || card.status === 'cancelled') return <SystemLine icon={Undo2} title={undoneText(card)} />;
  if (card.status === 'done' || pending.length === 0) return <SystemLine icon={Clock} title={`Cuidou: ${card.title}`} />;

  async function undo() {
    if (busy) return;
    setBusy(true);
    try {
      await cancelTopic(bot.id, card.topicId, csrfToken);
      setUndone(true);
    } catch (error) {
      toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setBusy(false);
    }
  }

  const count = `${pending.length} ${pending.length === 1 ? 'etapa' : 'etapas'}`;
  const first = formatDayInZone(pending[0]!.dueAt, timeZone).toLowerCase();
  const started = pending.length < card.steps.filter((step) => step.status !== 'cancelled').length;
  return (
    <section aria-label={`Vai cuidar: ${card.title}`} className="flex w-full items-start gap-2.5 rounded-md border border-line px-3 py-2.5">
      <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.5} data-icon="Clock" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-fg [overflow-wrap:anywhere]">Vai cuidar: {card.title}</p>
        <p className="text-[13px]/[18px] text-muted">
          {inCalendar(card) ? `Na agenda · ${count}` : count}, {started ? 'próxima' : 'começa'} {first}
        </p>
        <div className="mt-0.5 flex gap-4">
          <button type="button" className={ACTION} onClick={() => setOpen(true)}>
            Ver etapas
          </button>
          <button type="button" className={ACTION} disabled={busy} aria-label={`Desfazer: ${card.title}`} onClick={() => void undo()}>
            Desfazer
          </button>
        </div>
      </div>
      <TopicSteps topic={{ ...card, id: card.topicId }} bot={bot} open={open} onOpenChange={setOpen} onChanged={(change) => change === 'stopped' && setUndone(true)} />
    </section>
  );
}
