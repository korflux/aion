// O que o agente acompanha: os assuntos com etapas (lista da aba Tarefas do perfil e Desfazer ou "Parar de cuidar") e os acompanhamentos um a um (os soltos, e tirar uma
// etapa de um assunto). Casca fina do TopicService e do FollowUpService.
//
// Segurança: nenhuma rota é pública (sessão no hook global; Origin e CSRF no cancelamento). O acompanhamento só é alcançado pelo agente dono dele.
import type { FollowUpService, TopicService } from '@aion/core';
import { botIdParamsSchema, followUpListSchema, followUpParamsSchema, topicListSchema, topicParamsSchema } from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { originOf } from './origin';

export const followUpRoutes: FastifyPluginAsyncZod<{ followUps: FollowUpService; topics: TopicService }> = async (app, { followUps, topics }) => {
  app.get('/bots/:id/topics', { schema: { params: botIdParamsSchema, response: { 200: topicListSchema } } }, async (request) => ({ items: await topics.list(request.params.id) }));

  app.post('/bots/:id/topics/:topicId/cancel', { bodyLimit: 1024, schema: { params: topicParamsSchema, response: { 200: topicListSchema } } }, async (request) => {
    await topics.cancel(request.params.id, request.params.topicId, originOf(request));
    return { items: await topics.list(request.params.id) };
  });

  app.get('/bots/:id/follow-ups', { schema: { params: botIdParamsSchema, response: { 200: followUpListSchema } } }, async (request) => ({ items: await followUps.list(request.params.id) }));

  app.post('/bots/:id/follow-ups/:followUpId/cancel', { bodyLimit: 1024, schema: { params: followUpParamsSchema, response: { 200: followUpListSchema } } }, async (request) => {
    await followUps.cancel(request.params.id, request.params.followUpId, originOf(request));
    return { items: await followUps.list(request.params.id) };
  });
};
