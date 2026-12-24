// Encerramento dos acompanhamentos pendentes: FONTE ÚNICA. Quem cancela (o dono, o agente ou o desligamento da proatividade) e quem conclui (a decisão, o prazo)
// passa por aqui, para o estado e a linha da conversa ("Vai acompanhar: ..." ou o cartão do assunto) mudarem juntos. Um assunto termina com a última etapa dele.
import type { TopicCard } from '@aion/shared';
import { recordConversationEvent } from '../conversation/events';
import type { Queryable } from '../db/pool';

export interface ResolveFollowUps {
  status: 'cancelled' | 'done' | 'expired';
  at: Date;
  /** Só este acompanhamento; ausente = todos os pendentes. */
  id?: string;
  botId?: string;
  /** Só as etapas deste assunto. */
  topicId?: string;
}

/** Encerra os pendentes escolhidos, na transação de quem chama, e devolve os ids encerrados. O que já estava encerrado não muda. */
export async function resolveFollowUps(tx: Queryable, { status, at, id, botId, topicId }: ResolveFollowUps): Promise<string[]> {
  const closed = await tx.query<{ id: string; message_id: string | null; topic_id: string | null }>(
    `UPDATE proactive_followups SET status = $1, resolved_at = $2
      WHERE status = 'pending' AND ($3::uuid IS NULL OR id = $3) AND ($4::uuid IS NULL OR bot_id = $4) AND ($5::uuid IS NULL OR topic_id = $5)
      RETURNING id, message_id::text AS message_id, topic_id`,
    [status, at, id ?? null, botId ?? null, topicId ?? null],
  );
  const cards = closed.rows.flatMap((row) => (row.message_id === null ? [] : [row.message_id]));
  if (cards.length > 0) {
    const updated = await tx.query<{ id: string; conversation_id: string }>(
      `UPDATE messages SET data = jsonb_set(data, '{status}', to_jsonb($2::text)) WHERE id = ANY($1::bigint[]) RETURNING id::text AS id, conversation_id`,
      [cards, status === 'cancelled' ? 'cancelled' : 'done'],
    );
    for (const card of updated.rows) await recordConversationEvent(tx, card.conversation_id, 'message', card.id, at);
  }
  for (const topic of new Set(closed.rows.flatMap((row) => row.topic_id ?? []))) {
    await tx.query('SELECT 1 FROM proactive_topics WHERE id = $1 FOR UPDATE', [topic]);
    // Sem etapa pendente o assunto terminou: cancelado se nenhuma chegou a acontecer ou se foi o assunto inteiro que se cancelou.
    await tx.query(
      `UPDATE proactive_topics t SET resolved_at = $2,
              status = CASE WHEN $3 OR NOT EXISTS (SELECT 1 FROM proactive_followups f WHERE f.topic_id = t.id AND f.status <> 'cancelled') THEN 'cancelled' ELSE 'done' END
        WHERE t.id = $1 AND t.status = 'active' AND NOT EXISTS (SELECT 1 FROM proactive_followups f WHERE f.topic_id = t.id AND f.status = 'pending')`,
      [topic, at, status === 'cancelled' && id === undefined],
    );
    await refreshTopicCard(tx, topic, at);
  }
  return closed.rows.map((row) => row.id);
}

/** O cartão de um assunto, sempre montado do banco. */
export async function readTopicCard(db: Queryable, topicId: string): Promise<TopicCard> {
  const topic = await db.query<{ title: string; source: TopicCard['source']; status: TopicCard['status']; starts_at: Date | null; event_state: string }>(
    'SELECT title, source, status, starts_at, event_state FROM proactive_topics WHERE id = $1',
    [topicId],
  );
  const row = topic.rows[0];
  if (!row) throw new Error('PROACTIVE_TOPIC_MISSING');
  const steps = await db.query<{ id: string; subject: string; due_at: Date; status: string }>('SELECT id, subject, due_at, status FROM proactive_followups WHERE topic_id = $1 ORDER BY due_at, id', [topicId]);
  const calendar = row.event_state === 'created' || row.event_state === 'existing' || row.event_state === 'removed' ? row.event_state : 'none';
  return {
    type: 'topic_noted', topicId, title: row.title, source: row.source, status: row.status, startsAt: row.starts_at?.toISOString() ?? null, calendar,
    steps: steps.rows.map((step) => ({ id: step.id, what: step.subject, dueAt: step.due_at.toISOString(), status: step.status === 'pending' || step.status === 'cancelled' ? step.status : 'done' })),
  };
}

/** Regrava o cartão do assunto na conversa e avisa a tela. */
export async function refreshTopicCard(tx: Queryable, topicId: string, at: Date): Promise<void> {
  const updated = await tx.query<{ id: string; conversation_id: string }>(
    'UPDATE messages m SET data = $2 FROM proactive_topics t WHERE t.id = $1 AND m.id = t.message_id RETURNING m.id::text AS id, m.conversation_id',
    [topicId, JSON.stringify(await readTopicCard(tx, topicId))],
  );
  for (const card of updated.rows) await recordConversationEvent(tx, card.conversation_id, 'message', card.id, at);
}
