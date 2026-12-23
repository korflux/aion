// O que o dono vê e corrige da proatividade (P9 e P10 de `docs/plano-proatividade.md`): as últimas decisões, em Ajustes, e "Menos mensagens assim", na conversa.
//
// A marca vive em `messages.data.proactive.less`, junto da mensagem que o dono marcou: é a FONTE ÚNICA para a tela e para as decisões seguintes do mesmo agente
// (`lessMarks`), e não some com o histórico de decisões, que dura 30 dias.
import { PROACTIVITY_RECENT_DECISIONS, type ProactiveDecisionView } from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { recordConversationEvent } from '../conversation/events';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { LESS_MAX_MARKS } from './decision-prompt';

/** As mensagens marcadas do agente que entram no pedido da decisão, da mais nova para a mais antiga. */
export async function lessMarks(db: Queryable, conversationId: string): Promise<{ origin: string; content: string; evidence: unknown }[]> {
  const found = await db.query<{ origin: string | null; content: string; evidence: unknown }>(
    `SELECT data -> 'proactive' ->> 'origin' AS origin, content, evidence_provenance AS evidence FROM messages
      WHERE conversation_id = $1 AND role = 'assistant' AND kind = 'text' AND data -> 'proactive' ->> 'less' = 'true' ORDER BY id DESC LIMIT $2`,
    [conversationId, LESS_MAX_MARKS],
  );
  return found.rows.map((row) => ({ ...row, origin: row.origin ?? '' }));
}

export class ProactivityFeedbackService {
  private readonly pool: Pool;
  private readonly now: () => Date;

  constructor({ pool, now = () => new Date() }: { pool: Pool; now?: () => Date }) {
    this.pool = pool;
    this.now = now;
  }

  /** As últimas vezes em que um agente falou ou preferiu calar, da mais nova para a mais antiga. A que falhou não decidiu nada e fica de fora. */
  async recent(): Promise<ProactiveDecisionView[]> {
    const found = await this.pool.query<{ id: string; outcome: 'spoke' | 'silent'; reason: string | null; message_id: string | null; finished_at: Date; bot_id: string; name: string; color: string }>(
      `SELECT d.id, d.outcome, d.reason, d.message_id::text AS message_id, d.finished_at, b.id AS bot_id, b.name, b.color
         FROM proactive_decisions d JOIN bots b ON b.id = d.bot_id
        WHERE d.outcome IN ('spoke', 'silent') ORDER BY d.finished_at DESC, d.id LIMIT $1`,
      [PROACTIVITY_RECENT_DECISIONS],
    );
    return found.rows.map((row) => ({
      id: row.id, bot: { id: row.bot_id, name: row.name, color: row.color }, outcome: row.outcome, reason: row.reason, messageId: row.message_id, at: row.finished_at.toISOString(),
    }));
  }

  /** Marca ou desmarca "Menos mensagens assim" numa mensagem que o agente começou. Repetir não muda nada; a auditoria não leva o texto. */
  async setLess(botId: string, messageId: string, less: boolean, origin: RequestOrigin): Promise<void> {
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      const found = await tx.query<{ conversation_id: string; less: boolean }>(
        `SELECT m.conversation_id, coalesce(m.data -> 'proactive' ->> 'less' = 'true', false) AS less FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE m.id = $1::bigint AND c.bot_id = $2 AND m.role = 'assistant' AND m.kind = 'text' AND jsonb_typeof(m.data -> 'proactive') = 'object' FOR UPDATE OF m`,
        [messageId, botId],
      );
      const message = found.rows[0];
      if (!message) throw new DomainError('PROACTIVE_MESSAGE_NOT_FOUND');
      if (message.less === less) return;
      await tx.query(
        less ? "UPDATE messages SET data = jsonb_set(data, '{proactive,less}', 'true') WHERE id = $1::bigint" : "UPDATE messages SET data = data #- '{proactive,less}' WHERE id = $1::bigint",
        [messageId],
      );
      await recordConversationEvent(tx, message.conversation_id, 'message', messageId, at);
      await recordAudit(tx, { action: 'proactivity.less_like_this', outcome: 'success', actor: 'owner', ip: origin.ip, userAgent: origin.userAgent, target: messageId, details: { botId, less } }, at);
    });
  }
}
