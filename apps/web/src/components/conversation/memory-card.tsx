'use client';

// Linha "Lembrou: ..." no pé da resposta (F11 passos 1 e 2; C6 do plano da conversa): o bot editou a própria memória. Mostra o que entrou, que leva à página da memória (o diff inteiro
// e as versões ficam lá), e "Desfazer". Desfazer restaura o texto de antes da edição como VERSÃO NOVA do dono; só vale enquanto a memória ainda está na versão que o bot gravou.
// Quando a versão atual (do contexto da conversa, `agent-card-context.tsx`) já é outra, a linha diz "Já mudou depois" no lugar do botão; o conflito na resposta (MEMORY_CONFLICT)
// dá o mesmo texto. O estado "desfeito" chega pelo SSE (o servidor atualiza o cartão na mesma transação), mas a linha já o mostra com a resposta da própria chamada.
import type { MemoryCard } from '@aion/shared';
import { Brain } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { undoMemoryCard } from '@/components/memory/memory-api';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useAgentCards } from './agent-card-context';
import { CHANGE_ACTION, ChangeLine } from './card-frame';
import { ChangeText } from './change-text';

export function MemoryCardView({ card, cardId, botId }: { card: MemoryCard; cardId: string; botId: string }) {
  const { csrfToken } = useSession();
  const [busy, setBusy] = useState(false);
  /** Desfeito pela resposta desta chamada, antes de o evento do SSE chegar. */
  const [undoneHere, setUndoneHere] = useState(false);
  const [conflict, setConflict] = useState(false);
  const { memoryVersion } = useAgentCards();
  const undone = card.status === 'undone' || undoneHere;
  const superseded = conflict || (memoryVersion !== undefined && memoryVersion !== card.version);

  async function undo() {
    if (busy) return;
    setBusy(true);
    try {
      await undoMemoryCard(botId, cardId, csrfToken);
      setUndoneHere(true);
      toast('Edição da memória desfeita');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'MEMORY_CONFLICT') setConflict(true);
      else toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ChangeLine
      icon={Brain}
      label="Memória atualizada"
      actions={
        undone ? null : superseded ? (
          <span>Já mudou depois</span>
        ) : (
          <button type="button" className={CHANGE_ACTION} disabled={busy} onClick={() => void undo()}>
            Desfazer
          </button>
        )
      }
    >
      {undone ? 'Desfeito' : <ChangeText verb="Lembrou" removedVerb="Esqueceu" lines={card.preview} href={`/bots/${botId}/memoria`} linkLabel="Ver memória" />}
    </ChangeLine>
  );
}
