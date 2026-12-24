'use client';

// Tudo que o sistema conta na conversa fora da fala do bot (F6, F7, F9, F11, F12, F13). Cada tipo escolhe uma das formas de `card-frame.tsx`, e tipo novo entra como caso novo de
// `SystemCardMessage`, sem criar outra moldura:
//   - moldura forte: aprovação pendente, falha, limite atingido e a execução de rotina que falhou, estourou o limite ou expirou;
//   - cartão neutro: rotina criada ou alterada (e a proposta antiga) e os do cofre (`vault/vault-cards.tsx`);
//   - linha de "O que mudou" no pé da resposta (`answer-box.tsx`): memória, Alma, assunto e aprovação respondida;
//   - linha solta: execução interrompida, continuação automática, modelo sem ferramentas, objetivo (cartão antigo), nome definido, rotina perdida e os avisos de rotina.
// A execução de tarefa que deu certo não tem cartão: vira a origem da resposta ou a linha das verificações sem novidade (`timeline.ts`).
// A pergunta do nome do agente (`agent_naming`) é a exceção: é desenhada como resposta do agente, com o campo do nome (`agent-naming-card.tsx`).
import type { Bot, CardView } from '@aion/shared';
import { Gauge, Square, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { modelFullName } from '@/components/models/model-label';
import { useModelEntry } from '@/components/models/use-models';
import { Button } from '@/components/ui/button';
import { ApprovalCardView } from './approval-card';
import { NeedCard, SystemLine } from './card-frame';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { formatTimeInZone } from '@/lib/format';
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

/** Moldura forte do que parou o trabalho, com a hora e, quando dá para retomar, a ação. À parte para só ela depender do fuso do dono. */
function StoppedCard({ label, title, verb, at, bot, action, onAction, children }: { label: string; title: string; verb: string; at: string; bot: Bot; action?: string; onAction?: () => void; children: ReactNode }) {
  const timeZone = useOwnerTimeZone();
  return (
    <NeedCard
      label={label}
      title={title}
      detail={`${verb} às ${formatTimeInZone(at, timeZone)}`}
      tone="danger"
      bot={bot}
      actions={
        action && onAction ? (
          <Button variant="primary" size="sm" className="max-md:h-11 max-md:flex-1" onClick={onAction}>
            {action}
          </Button>
        ) : null
      }
    >
      {children}
    </NeedCard>
  );
}

/**
 * Corpo do cartão conforme o tipo. `bot` é o dono da conversa (o id para o desfazer da memória e a rotina proposta; a cor para a Faísca da moldura forte). `onRetry` só vem para a última falha, quando a conversa está livre.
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
      return card.continuation?.automatic ? (
        <SystemLine icon={Gauge} title={`Continuação automática ${card.continuation.count}/3`}>
          O Aion retomou esta etapa automaticamente. O trecho anterior ficou incompleto e as ações confirmadas foram preservadas.
        </SystemLine>
      ) : (
        <StoppedCard label="Limite atingido" title="Limite atingido" verb="A execução parou" at={message.createdAt} bot={bot} action={card.limit === 'tokens' ? 'Continuar' : undefined} onAction={onRetry}>
          <p>{card.limit === 'steps' ? 'O limite de chamadas de ferramenta desta execução foi atingido.' : card.limit === 'tokens' ? 'A resposta atingiu o limite de saída do modelo e está incompleta. Continuar preserva as ações já concluídas.' : 'O limite de tempo ativo desta execução foi atingido.'}</p>
          <CompletedSteps steps={card.steps} />
        </StoppedCard>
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
        <StoppedCard label="A execução falhou" title="Não consegui terminar" verb="A execução falhou" at={message.createdAt} bot={bot} action="Tentar novamente" onAction={onRetry}>
          <p>{message.content}</p>
        </StoppedCard>
      );
  }
}
