// O que o dono vê e corrige da proatividade: a chave de cada agente e as últimas decisões (Ajustes) e "Menos mensagens assim" (conversa). Casca fina do ProactivityFeedbackService; as preferências
// ficam em `settings.ts` e os acompanhamentos em `follow-ups.ts`.
//
// Segurança: nenhuma rota é pública (sessão no hook global; Origin e CSRF na gravação). A mensagem só é alcançada pelo agente dono dela.
import type { ProactivityFeedbackService, ProactivityService } from '@aion/core';
import { proactiveBotUpdateSchema, proactiveBotsSchema, proactiveDecisionListSchema, proactiveLessSchema, proactiveMessageParamsSchema } from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { originOf } from './origin';

export const proactivityRoutes: FastifyPluginAsyncZod<{ feedback: ProactivityFeedbackService; proactivity: ProactivityService }> = async (app, { feedback, proactivity }) => {
  app.get('/proactivity/bots', { schema: { response: { 200: proactiveBotsSchema } } }, async () => proactivity.listBots());
  app.put('/proactivity/bots', { bodyLimit: 1024, schema: { body: proactiveBotUpdateSchema, response: { 200: proactiveBotsSchema } } }, async (request) => proactivity.setBot(request.body, originOf(request)));

  app.get('/proactivity/decisions', { schema: { response: { 200: proactiveDecisionListSchema } } }, async () => ({ items: await feedback.recent() }));

  app.put(
    '/bots/:id/proactive-messages/:messageId/less',
    { bodyLimit: 1024, schema: { params: proactiveMessageParamsSchema, body: proactiveLessSchema, response: { 200: proactiveLessSchema } } },
    async (request) => {
      await feedback.setLess(request.params.id, request.params.messageId, request.body.less, originOf(request));
      return { less: request.body.less };
    },
  );
};
