// Acompanhamentos pendentes do agente: a lista da aba Tarefas do perfil e o cancelamento (Desfazer na conversa ou Cancelar no perfil). Casca fina do FollowUpService.
//
// Segurança: nenhuma rota é pública (sessão no hook global; Origin e CSRF no cancelamento). O acompanhamento só é alcançado pelo agente dono dele.
import type { FollowUpService } from '@aion/core';
import { botIdParamsSchema, followUpListSchema, followUpParamsSchema } from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { originOf } from './origin';

export const followUpRoutes: FastifyPluginAsyncZod<{ followUps: FollowUpService }> = async (app, { followUps }) => {
  app.get('/bots/:id/follow-ups', { schema: { params: botIdParamsSchema, response: { 200: followUpListSchema } } }, async (request) => ({ items: await followUps.list(request.params.id) }));

  app.post('/bots/:id/follow-ups/:followUpId/cancel', { bodyLimit: 1024, schema: { params: followUpParamsSchema, response: { 200: followUpListSchema } } }, async (request) => {
    await followUps.cancel(request.params.id, request.params.followUpId, originOf(request));
    return { items: await followUps.list(request.params.id) };
  });
};
