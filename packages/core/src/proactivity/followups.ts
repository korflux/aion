// Acompanhamentos (P3 de `docs/plano-proatividade.md`): o que o agente anotou para voltar ao assunto numa hora marcada. Anotar grava a linha da conversa com Desfazer
// na mesma transação. Quem decide falar ou calar quando a hora chega é `decisions.ts`.
//
// A linha de `app_settings` é travada antes de anotar, a mesma trava do desligamento: não nasce acompanhamento depois de o dono desligar a proatividade.
import { FOLLOW_UP_MAX_PENDING, type FollowUpCard, type FollowUpView } from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { recordConversationEvent } from '../conversation/events';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { resolveFollowUps } from './resolve-followups';
import { readProactivity } from './service';

export interface NoteFollowUp {
  botId: string;
  conversationId: string;
  runId: string;
  subject: string;
  dueAt: Date;
}

export interface FollowUpServiceOptions {
  pool: Pool;
  now?: () => Date;
}

interface FollowUpRow {
  id: string;
  subject: string;
  due_at: Date;
}
const viewOf = (row: FollowUpRow): FollowUpView => ({ id: row.id, subject: row.subject, dueAt: row.due_at.toISOString() });

export class FollowUpService {
  private readonly pool: Pool;
  private readonly now: () => Date;

  constructor({ pool, now = () => new Date() }: FollowUpServiceOptions) {
    this.pool = pool;
    this.now = now;
  }

  /** Os pendentes do agente, do que vence primeiro ao último. */
  async list(botId: string, db: Queryable = this.pool): Promise<FollowUpView[]> {
    const found = await db.query<FollowUpRow>("SELECT id, subject, due_at FROM proactive_followups WHERE bot_id = $1 AND status = 'pending' ORDER BY due_at, id", [botId]);
    return found.rows.map(viewOf);
  }

  /** Anota o acompanhamento e a linha da conversa. Repetir o mesmo assunto e horário devolve o que já existe (`created: false`). */
  async note({ botId, conversationId, runId, subject, dueAt }: NoteFollowUp): Promise<{ followUp: FollowUpView; created: boolean }> {
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      if ((await readProactivity(tx, { lock: true })).enabled !== true) throw new DomainError('PROACTIVITY_DISABLED');
      const pending = await this.list(botId, tx);
      const same = pending.find((item) => item.dueAt === dueAt.toISOString() && item.subject.toLowerCase() === subject.toLowerCase());
      if (same) return { followUp: same, created: false };
      if (pending.length >= FOLLOW_UP_MAX_PENDING) throw new DomainError('FOLLOW_UP_LIMIT');
      const inserted = await tx.query<FollowUpRow>(
        'INSERT INTO proactive_followups (bot_id, subject, due_at, created_at) VALUES ($1, $2, $3, $4) RETURNING id, subject, due_at',
        [botId, subject, dueAt, at],
      );
      const followUp = viewOf(inserted.rows[0] as FollowUpRow);
      const card: FollowUpCard = { type: 'follow_up_noted', followUpId: followUp.id, subject, dueAt: followUp.dueAt, status: 'pending' };
      const message = await tx.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, run_id, role, kind, status, content, data, created_at)
         VALUES ($1, $2, 'system', 'card', 'done', '', $3, $4) RETURNING id::text AS id`,
        [conversationId, runId, JSON.stringify(card), at],
      );
      const messageId = (message.rows[0] as { id: string }).id;
      await tx.query('UPDATE proactive_followups SET message_id = $2 WHERE id = $1', [followUp.id, messageId]);
      await recordConversationEvent(tx, conversationId, 'message', messageId, at);
      return { followUp, created: true };
    });
  }

  /** Cancelamento pedido ao agente na conversa: só alcança os acompanhamentos dele. `false` = não existe ou já encerrou. */
  async cancelAsBot(botId: string, id: string): Promise<boolean> {
    return withTransaction(this.pool, async (tx) => (await resolveFollowUps(tx, { status: 'cancelled', at: this.now(), id, botId })).length > 0);
  }

  /** Cancelamento pelo dono (Desfazer na conversa ou Cancelar no perfil). Repetir num já cancelado não é erro; a auditoria não leva o assunto. */
  async cancel(botId: string, id: string, origin: RequestOrigin): Promise<void> {
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      const cancelled = (await resolveFollowUps(tx, { status: 'cancelled', at, id, botId })).length > 0;
      if (!cancelled) {
        const known = await tx.query("SELECT 1 FROM proactive_followups WHERE id = $1 AND bot_id = $2 AND status = 'cancelled'", [id, botId]);
        if (!known.rowCount) throw new DomainError('FOLLOW_UP_NOT_FOUND');
        return;
      }
      await recordAudit(tx, { action: 'proactivity.follow_up_cancel', outcome: 'success', actor: 'owner', ip: origin.ip, userAgent: origin.userAgent, target: id, details: { botId } }, at);
    });
  }
}
