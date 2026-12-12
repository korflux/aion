// Linha "Objetivo atualizado" dos cartões antigos (phase 18, A12). O objetivo virou parte da Alma (plano "agentes com perfil") e o cartão deixou de ser
// criado; os gravados seguem no histórico como linha sem ação, com o texto da revisão. Mudar a direção do agente agora é na Alma.
import type { ObjectiveCard } from '@aion/shared';
import { Target } from 'lucide-react';
import { SystemLine } from './card-frame';

export function ObjectiveCardView({ card }: { card: ObjectiveCard }) {
  return (
    <SystemLine icon={Target} title="Objetivo atualizado">
      <p className="whitespace-pre-wrap break-words">{card.content}</p>
    </SystemLine>
  );
}
