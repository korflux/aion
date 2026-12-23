// Encerramento dos acompanhamentos pendentes: FONTE ÚNICA. Quem cancela (o dono, o agente ou o desligamento da proatividade) e quem conclui (a decisão, o prazo)
// passa por aqui, para o estado e a linha da conversa ("Vai acompanhar: ...") mudarem juntos.
import { recordConversationEvent } from '../conversation/events';
import type { Queryable } from '../db/pool';

export interface ResolveFollowUps {
  status: 'cancelled' | 'done' | 'expired';
  at: Date;
  /** Só este acompanhamento; ausente = todos os pendentes. */
  id?: string;
  botId?: string;
}

/** Encerra os pendentes escolhidos, na transação de quem chama, e devolve os ids encerrados. O que já estava encerrado não muda. */
export async function resolveFollowUps(tx: Queryable, { status, at, id, botId }: ResolveFollowUps): Promise<string[]> {
  const closed = await tx.query<{ id: string; message_id: string | null }>(
    `UPDATE proactive_followups SET status = $1, resolved_at = $2
      WHERE status = 'pending' AND ($3::uuid IS NULL OR id = $3) AND ($4::uuid IS NULL OR bot_id = $4)
      RETURNING id, message_id::text AS message_id`,
    [status, at, id ?? null, botId ?? null],
  );
  const cards = closed.rows.flatMap((row) => (row.message_id === null ? [] : [row.message_id]));
  if (cards.length > 0) {
    const updated = await tx.query<{ id: string; conversation_id: string }>(
      `UPDATE messages SET data = jsonb_set(data, '{status}', to_jsonb($2::text)) WHERE id = ANY($1::bigint[]) RETURNING id::text AS id, conversation_id`,
      [cards, status === 'cancelled' ? 'cancelled' : 'done'],
    );
    for (const card of updated.rows) await recordConversationEvent(tx, card.conversation_id, 'message', card.id, at);
  }
  return closed.rows.map((row) => row.id);
}
