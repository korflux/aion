// Acompanhamentos um a um: a lista dos soltos (anotados antes de existirem assuntos, sem `topic_id`) e o cancelamento de um deles ou de uma etapa de assunto. Anotar é
// com `topics.ts`; quem decide falar ou calar quando a hora chega é `decisions.ts`.
import type { FollowUpView } from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { resolveFollowUps } from './resolve-followups';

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

  /** Os soltos pendentes do agente, do que vence primeiro ao último. */
  async list(botId: string, db: Queryable = this.pool): Promise<FollowUpView[]> {
    const found = await db.query<FollowUpRow>("SELECT id, subject, due_at FROM proactive_followups WHERE bot_id = $1 AND topic_id IS NULL AND status = 'pending' ORDER BY due_at, id", [botId]);
    return found.rows.map(viewOf);
  }

  /** Cancelamento pedido ao agente na conversa: só alcança os acompanhamentos dele. `false` = não existe ou já encerrou. */
  async cancelAsBot(botId: string, id: string): Promise<boolean> {
    return withTransaction(this.pool, async (tx) => (await resolveFollowUps(tx, { status: 'cancelled', at: this.now(), id, botId })).length > 0);
  }

  /** Cancelamento pelo dono (Desfazer na conversa, Cancelar no perfil ou tirar uma etapa). Repetir num já cancelado não é erro; a auditoria não leva o assunto. */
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
