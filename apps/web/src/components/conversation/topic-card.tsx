'use client';

// A linha "Vai cuidar" no pé da resposta (C6 do plano da conversa): o agente passou a cuidar de um assunto. Informa sem pedir decisão, com "Ver etapas", onde ficam as datas, a agenda e
// "Parar de cuidar". O que veio de e-mail também sai da agenda ao parar; o que o dono contou continua nela, e a linha diz qual dos dois aconteceu.
import type { Bot, TopicCard } from '@aion/shared';
import { Clock, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { TopicSteps, inCalendar } from '@/components/proactivity/topic-steps';
import { CHANGE_ACTION, ChangeLine } from './card-frame';

const undoneText = (card: TopicCard): string => {
  if (card.calendar === 'removed') return 'Desfeito: não vai cuidar e saiu da agenda';
  // Assunto de e-mail recém-desfeito: o que houve com a agenda só se sabe pelo cartão que o servidor regrava.
  if (card.source === 'email' && card.status === 'active') return 'Não vai cuidar';
  return inCalendar(card) ? 'Não vai cuidar. Continua na agenda' : 'Não vai cuidar';
};

export function TopicCardView({ card, bot }: { card: TopicCard; bot: Pick<Bot, 'id' | 'name'> }) {
  const [open, setOpen] = useState(false);
  /** Desfeito aqui: a linha muda com a resposta da chamada, antes de o cartão novo chegar pelo SSE. */
  const [undone, setUndone] = useState(false);
  const pending = card.steps.filter((step) => step.status === 'pending');

  if (undone || card.status === 'cancelled') return <ChangeLine icon={Undo2} label={undoneText(card)}>{undoneText(card)}</ChangeLine>;
  if (card.status === 'done' || pending.length === 0) return <ChangeLine icon={Clock} label={`Cuidou: ${card.title}`}>Cuidou: {card.title}</ChangeLine>;

  return (
    <ChangeLine
      icon={Clock}
      label={`Vai cuidar: ${card.title}`}
      actions={
        <button type="button" className={CHANGE_ACTION} onClick={() => setOpen(true)}>
          Ver etapas
        </button>
      }
    >
      Vai cuidar: <span className="font-medium text-fg">{card.title}</span>, {pending.length} {pending.length === 1 ? 'etapa' : 'etapas'}
      <TopicSteps topic={{ ...card, id: card.topicId }} bot={bot} open={open} onOpenChange={setOpen} onChanged={(change) => change === 'stopped' && setUndone(true)} />
    </ChangeLine>
  );
}
