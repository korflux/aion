// Gasto do mês por agente (A1 das telas, Configurações → Geral). Só números e nomes de agente, nunca conteúdo: a soma vem de `model_call_usage` pelos
// preços da tabela única do core (`models/prices.ts`), no mês corrente no fuso do dono.
import { z } from 'zod';

/** Um agente no mês. `botId` nulo é o gasto sem agente: o do antigo Chat geral, que fica no histórico. `totalUsd` nulo = alguma chamada de modelo sem preço conhecido. */
export const monthlyAgentUsageSchema = z.object({
  botId: z.uuid().nullable(),
  name: z.string().nullable(),
  calls: z.number().int().nonnegative(),
  totalUsd: z.number().nonnegative().nullable(),
});
export type MonthlyAgentUsage = z.infer<typeof monthlyAgentUsageSchema>;

export const monthlyUsageSchema = z.object({
  /** Mês no fuso do dono, `AAAA-MM`. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  totalUsd: z.number().nonnegative().nullable(),
  /** Do maior gasto ao menor; os sem preço conhecido no fim. */
  agents: z.array(monthlyAgentUsageSchema),
});
export type MonthlyUsage = z.infer<typeof monthlyUsageSchema>;
