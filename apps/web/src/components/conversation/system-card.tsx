'use client';

// Tudo que o sistema conta na conversa fora da fala do bot (F6, F7, F9, F11, F12, F13), em DUAS formas (phase 18, A12 a A15; as molduras estão em `card-frame.tsx`):
//   - CARTÃO neutro (`SystemCard`), só para o que pede uma decisão ou uma retomada do dono: aprovação (`approval-card.tsx`), rotina criada ou alterada e a proposta antiga
//     (`routine-card.tsx`), falha, limite atingido, a execução de rotina que falhou, estourou o limite ou expirou e os cartões do cofre (`vault/vault-cards.tsx`);
//   - LINHA discreta (`SystemLine`), para o que só informa: execução interrompida, modelo sem ferramentas, memória, Alma e objetivo (cartão antigo) atualizados, nome definido,
//     rotina executada com sucesso (ou iniciada ou interrompida), rotina perdida e os avisos de rotina confirmada, recusada ou editada. Desfazer, aplicar e "Ver rotina" ficam na
//     própria linha.
// A pergunta do nome do agente (`agent_naming`) é a exceção: é desenhada como fala do agente, com o campo da resposta (`agent-naming-card.tsx`).
// Os próximos tipos entram como novos casos de `SystemCardMessage`, escolhendo uma das duas formas, sem criar outra moldura.
//
// Faísca nos cartões (F1 e F7 da phase 5): só falha e limite atingido (aqui, `error`), a aprovação pendente (`waiting`, em `approval-card.tsx`) e a rotina que falhou
// (o estado do desfecho, em `routine-card.tsx`) mostram a Faísca na cor do agente; as linhas nunca a mostram (mantêm o ícone). Cada
// cartão decide se mostra e com que estado; a moldura (`card-frame.tsx`) decide o movimento.
import type { Bot, CardView } from '@aion/shared';
import { Gauge, Square, TriangleAlert, Wrench } from 'lucide-react';
import { modelFullName } from '@/components/models/model-label';
import { useModelEntry } from '@/components/models/use-models';
import { Button } from '@/components/ui/button';
import { ApprovalCardView } from './approval-card';
import { SystemCard, SystemLine } from './card-frame';
import { AgentNamedLine, AgentNamingCardView } from './agent-naming-card';
import { ObjectiveCardView } from './objective';
import { MemoryCardView } from './memory-card';
import { FollowUpCardView } from './follow-up-card';
import { TopicCardView } from './topic-card';
import { SoulCardView } from './soul-card';
import { VaultAccessRequestCardView, VaultDraftCardView, VaultItemCardView } from '@/components/vault/vault-cards';
import {
  RoutineChangeCardView,
  RoutineConfirmedCardView,
  RoutineEditedCardView,
  RoutineMissedCardView,
  RoutineProposalCardView,
  RoutineRefusedCardView,
  RoutineRunCardView,
} from './routine-card';

/** Lista curta de nomes de ações, no máximo 8 e o resto resumido. */
function StepList({ steps }: { steps: readonly string[] }) {
  const shown = steps.slice(0, 8);
  return (
    <ul className="list-disc pl-5 text-muted">
      {shown.map((step, index) => (
        <li key={`${index}-${step}`}>{step}</li>
      ))}
      {steps.length > shown.length ? <li>e mais {steps.length - shown.length}</li> : null}
    </ul>
  );
}

/** Relatório do que foi concluído antes de a execução parar. */
function CompletedSteps({ steps }: { steps: readonly string[] }) {
  if (steps.length === 0) return <p className="text-muted">Nenhuma etapa havia sido concluída.</p>;
  return (
    <>
      <p className="text-muted">Etapas concluídas:</p>
      <StepList steps={steps} />
    </>
  );
}

/** Aviso "Modelo sem ferramentas": o modelo aparece pelo nome completo (`modelFullName`, com o `display_name` dos perfis persistidos), como no seletor, e não pelo id gravado. */
function ModelWithoutToolsLine({ model }: { model: string }) {
  const name = modelFullName(model, useModelEntry(model));
  return (
    <SystemLine icon={Wrench} title="Modelo sem ferramentas" tone="warning">
      <p>
        O modelo <span className="font-mono text-[13px]">{name}</span> não chama ferramentas, então esta execução segue sem as ações do Composio.
      </p>
    </SystemLine>
  );
}

/**
 * Corpo do cartão conforme o tipo. `bot` é o dono da conversa (o id para o desfazer da memória e a rotina proposta; a cor para a Faísca dos cartões que a
 * mostram). `onRetry` só vem para a última falha, quando a conversa está livre.
 */
export function SystemCardMessage({ message, bot, onRetry }: { message: CardView; bot: Bot; onRetry?: () => void }) {
  const card = message.card;
  switch (card.type) {
    case 'run_interrupted':
      return (
        <SystemLine icon={Square} title="Execução interrompida">
          <CompletedSteps steps={card.steps} />
          {card.maybeCompleted.length > 0 ? (
            <div className="mt-2 text-warning">
              <p>Estas ações podem ter sido concluídas:</p>
              <StepList steps={card.maybeCompleted} />
            </div>
          ) : null}
        </SystemLine>
      );
    case 'run_limit':
      return (
        <SystemCard icon={Gauge} title={card.continuation?.automatic ? `Continuação automática ${card.continuation.count}/3` : "Limite atingido"} tone="warning" bot={bot} faiscaState="error" actions={card.limit === 'tokens' && !card.continuation?.automatic && onRetry ? <Button variant="primary" size="sm" onClick={onRetry}>Continuar</Button> : null}>
          <p>{card.continuation?.automatic ? 'O Aion retomou esta etapa automaticamente. O trecho anterior ficou incompleto e as ações confirmadas foram preservadas.' : card.limit === 'steps' ? 'O limite de chamadas de ferramenta desta execução foi atingido.' : card.limit === 'tokens' ? 'A resposta atingiu o limite de saída do modelo e está incompleta. Continuar preserva as ações já concluídas.' : 'O limite de tempo ativo desta execução foi atingido.'}</p>
          <CompletedSteps steps={card.steps} />
        </SystemCard>
      );
    case 'approval':
      return <ApprovalCardView card={card} bot={bot} />;
    case 'objective_updated':
      return <ObjectiveCardView card={card} />;
    case 'memory_updated':
      return <MemoryCardView card={card} cardId={message.id} botId={bot.id} />;
    case 'soul_updated':
      return <SoulCardView card={card} cardId={message.id} botId={bot.id} />;
    case 'follow_up_noted':
      return <FollowUpCardView card={card} botId={bot.id} />;
    case 'topic_noted':
      return <TopicCardView card={card} bot={bot} />;
    case 'agent_naming':
      return <AgentNamingCardView card={card} cardId={message.id} botId={bot.id} />;
    case 'agent_named':
      return <AgentNamedLine card={card} />;
    case 'routine_run':
      return <RoutineRunCardView card={card} bot={bot} />;
    case 'routine_missed':
      return <RoutineMissedCardView card={card} />;
    case 'routine_proposal':
      return <RoutineProposalCardView card={card} cardId={message.id} botId={bot.id} />;
    case 'routine_change':
      return <RoutineChangeCardView card={card} cardId={message.id} botId={bot.id} />;
    case 'routine_confirmed':
      return <RoutineConfirmedCardView card={card} />;
    // Avisos da phase 10 (o dono recusou ou editou, pelo cartão, o que o bot aplicou): uma linha, sem ações, como o "confirmada".
    case 'routine_refused':
      return <RoutineRefusedCardView card={card} />;
    case 'routine_edited':
      return <RoutineEditedCardView card={card} />;
    // Cofre (plano do cofre, passo 5): o item que o agente mostrou e o rascunho que ele preparou, os dois em cartão (pedem uma ação do dono).
    case 'vault_item':
      return <VaultItemCardView card={card} />;
    case 'vault_draft':
      return <VaultDraftCardView card={card} bot={bot} />;
    // Pedido de acesso do agente (passo 9): só o dono libera, aqui ou nos ajustes do cofre.
    case 'vault_access_request':
      return <VaultAccessRequestCardView card={card} messageId={message.id} bot={bot} />;
    case 'model_without_tools':
      return <ModelWithoutToolsLine model={card.model} />;
    case 'run_failed':
      return (
        <SystemCard
          icon={TriangleAlert}
          title="A execução falhou"
          tone="danger"
          bot={bot}
          faiscaState="error"
          actions={
            onRetry ? (
              <Button variant="primary" size="sm" onClick={onRetry}>
                Tentar novamente
              </Button>
            ) : null
          }
        >
          <p>{message.content}</p>
        </SystemCard>
      );
  }
}
