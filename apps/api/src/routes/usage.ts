// Gasto do mês por agente (A1, Configurações → Geral). Casca fina: a conta vive em UsageService (core), com os preços da tabela única do core.
// Segurança: não é pública (sessão exigida pelo hook de segurança); é uma consulta sem entrada e devolve só números e nomes de agente.
import type { UsageService } from '@aion/core';
import { monthlyUsageSchema } from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

export interface UsageRoutesOptions {
  usage: UsageService;
}

export const usageRoutes: FastifyPluginAsyncZod<UsageRoutesOptions> = async (app, { usage }) => {
  app.get('/usage/month', { schema: { response: { 200: monthlyUsageSchema } } }, async () => usage.month());
};
