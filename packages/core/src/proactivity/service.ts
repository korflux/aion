// Preferências da proatividade (P1, P2, P6 e P7 de `docs/plano-proatividade.md`): FONTE ÚNICA da leitura e da gravação das colunas `proactivity_*` de `app_settings`.
// Só o dono altera. Desligar cancela, na mesma transação, os acompanhamentos pendentes: religar depois não traz de volta conversas que o dono mandou parar.
//
// A linha de `app_settings` é travada antes de ler e gravar. É a mesma trava que a decisão de falar usa, então uma decisão em curso termina antes da troca ou já vê
// a chave nova.
import { proactivityUpdateSchema, type ProactiveBots, type ProactiveBotUpdate, type ProactivitySettings, type ProactivityUpdate } from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { resolveFollowUps } from './resolve-followups';

/** Lê as preferências; `lock` trava a linha até o fim da transação de quem chama. */
export async function readProactivity(db: Queryable, { lock = false }: { lock?: boolean } = {}): Promise<ProactivitySettings> {
  const found = await db.query<ProactivitySettings>(
    `SELECT proactivity_enabled AS enabled, proactivity_level AS level, to_char(proactivity_quiet_from, 'HH24:MI') AS "quietFrom",
            to_char(proactivity_quiet_to, 'HH24:MI') AS "quietTo", proactivity_email AS email, proactivity_calendar AS calendar
       FROM app_settings${lock ? ' FOR UPDATE' : ''}`,
  );
  const row = found.rows[0];
  if (!row) throw new Error('APP_SETTINGS_MISSING');
  return row;
}

/** A chave deste agente (P18). A geral, de `readProactivity`, vale por cima. */
export async function isProactive(db: Queryable, botId: string): Promise<boolean> {
  return ((await db.query('SELECT 1 FROM bots WHERE id = $1 AND proactive AND archived_at IS NULL', [botId])).rowCount ?? 0) > 0;
}

export interface ProactivityServiceOptions {
  pool: Pool;
  /** Relógio injetável: os testes fixam o tempo. */
  now?: () => Date;
}

export class ProactivityService {
  private readonly pool: Pool;
  private readonly now: () => Date;

  constructor({ pool, now = () => new Date() }: ProactivityServiceOptions) {
    this.pool = pool;
    this.now = now;
  }

  async read(): Promise<ProactivitySettings> {
    return readProactivity(this.pool);
  }

  /** Os agentes ativos e a chave de cada um. */
  async listBots(): Promise<ProactiveBots> {
    const found = await this.pool.query<ProactiveBots['bots'][number]>('SELECT id::text, name, color, proactive FROM bots WHERE archived_at IS NULL ORDER BY lower(name), id');
    return { bots: found.rows };
  }

  /** Liga ou desliga um agente. Desligar cancela, na mesma transação, o que ele acompanha; os outros não mudam. Repetir o mesmo estado não audita. */
  async setBot({ botId, proactive }: ProactiveBotUpdate, origin: RequestOrigin): Promise<ProactiveBots> {
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      await readProactivity(tx, { lock: true }); // a mesma trava das decisões e de quem anota
      const changed = await tx.query('UPDATE bots SET proactive = $2 WHERE id = $1 AND archived_at IS NULL AND proactive <> $2', [botId, proactive]);
      if (changed.rowCount === 0) {
        if ((await tx.query('SELECT 1 FROM bots WHERE id = $1 AND archived_at IS NULL', [botId])).rowCount === 0) throw new DomainError('BOT_NOT_FOUND');
        return;
      }
      const cancelled = proactive ? 0 : (await resolveFollowUps(tx, { status: 'cancelled', at, botId })).length;
      await recordAudit(tx, { action: 'proactivity.bot', outcome: 'success', actor: 'owner', ip: origin.ip, userAgent: origin.userAgent, target: botId, details: { proactive, cancelledFollowups: cancelled } }, at);
    });
    return this.listBots();
  }

  /** Grava só os campos informados e devolve o estado completo. Audita os campos e quantos acompanhamentos o desligamento cancelou, sem o assunto deles. */
  async update(input: ProactivityUpdate, origin: RequestOrigin): Promise<ProactivitySettings> {
    const checked = proactivityUpdateSchema.safeParse(input);
    if (!checked.success) {
      throw new DomainError('VALIDATION_FAILED', { fields: checked.error.issues.map((issue) => ({ field: String(issue.path[0] ?? 'proactivity'), reason: 'Valor inválido.' })) });
    }
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      await tx.query('INSERT INTO app_settings (singleton, updated_at) VALUES (true, $1) ON CONFLICT (singleton) DO NOTHING', [at]);
      const next = { ...(await readProactivity(tx, { lock: true })), ...checked.data };
      if (next.quietFrom === next.quietTo) {
        throw new DomainError('VALIDATION_FAILED', { fields: [{ field: 'quietTo', reason: 'O início e o fim do silêncio precisam ser diferentes.' }] });
      }
      await tx.query(
        `UPDATE app_settings SET proactivity_enabled = $1, proactivity_level = $2, proactivity_quiet_from = $3, proactivity_quiet_to = $4,
           proactivity_email = $5, proactivity_calendar = $6, updated_at = $7`,
        [next.enabled, next.level, next.quietFrom, next.quietTo, next.email, next.calendar, at],
      );
      const cancelled =
        checked.data.enabled === false
          ? (await resolveFollowUps(tx, { status: 'cancelled', at })).length
          : 0;
      await recordAudit(
        tx,
        { action: 'settings.proactivity', outcome: 'success', actor: 'owner', ip: origin.ip, userAgent: origin.userAgent, target: 'app_settings', details: { ...checked.data, cancelledFollowups: cancelled } },
        at,
      );
      return next;
    });
  }
}
