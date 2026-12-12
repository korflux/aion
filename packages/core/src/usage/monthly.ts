// Gasto do mês por agente (A1 das telas): a mesma leitura e a mesma conta do relatório de custo (`readUsageCalls`, `addCall`, `MODEL_PRICES`), agrupadas pelo
// agente dono da conversa, no mês corrente no fuso do dono. Só números e nomes de agente; nenhum texto de conversa.
import type { MonthlyUsage } from '@aion/shared';
import type { Pool } from '../db/pool';
import { MODEL_PRICES } from '../models/prices';
import { readAppSettings } from '../settings/service';
import { addCall, emptyTotals, readUsageCalls, type CostTotals } from './cost-report';

export interface UsageServiceOptions {
  pool: Pool;
  /** Relógio injetável: os testes fixam o tempo. */
  now?: () => Date;
}


export class UsageService {
  private readonly pool: Pool;
  private readonly now: () => Date;

  constructor({ pool, now = () => new Date() }: UsageServiceOptions) {
    this.pool = pool;
    this.now = now;
  }

  /** Do primeiro instante do mês corrente (no fuso do dono) até agora. Agente excluído some do banco com as conversas e o uso dele. */
  async month(): Promise<MonthlyUsage> {
    const now = this.now();
    const { timeZone } = await readAppSettings(this.pool);
    const bounds = await this.pool.query<{ since: Date; month: string }>(
      `SELECT date_trunc('month', $1::timestamptz AT TIME ZONE $2) AT TIME ZONE $2 AS since, to_char($1::timestamptz AT TIME ZONE $2, 'YYYY-MM') AS month`,
      [now, timeZone],
    );
    const { since, month } = bounds.rows[0] as { since: Date; month: string };
    const calls = await readUsageCalls(this.pool, { since, until: new Date(now.getTime() + 1), timeZone });

    const byBot = new Map<string | null, CostTotals>();
    const total = emptyTotals();
    for (const call of calls) {
      const price = Object.hasOwn(MODEL_PRICES, call.model) ? MODEL_PRICES[call.model] : undefined;
      const totals = byBot.get(call.botId) ?? emptyTotals();
      addCall(totals, call, price);
      addCall(total, call, price);
      byBot.set(call.botId, totals);
    }
    const ids = [...byBot.keys()].filter((id): id is string => id !== null);
    const names = new Map((await this.pool.query<{ id: string; name: string }>('SELECT id::text AS id, name FROM bots WHERE id = ANY($1::uuid[])', [ids])).rows.map((row) => [row.id, row.name]));
    const agents = [...byBot.entries()]
      .map(([botId, totals]) => ({ botId, name: botId === null ? null : (names.get(botId) ?? null), calls: totals.calls, totalUsd: totals.totalUsd }))
      .sort((a, b) => (b.totalUsd ?? -1) - (a.totalUsd ?? -1) || b.calls - a.calls);
    return { month, totalUsd: total.totalUsd, agents };
  }
}
