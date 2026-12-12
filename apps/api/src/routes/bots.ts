// Rotas de bots (F5 e F6), todas sob /api/bots. Casca fina: a regra vive em BotService (core) e o formato dos dados
// (allowlist, tamanhos, campos extras recusados) nos schemas de @aion/shared, aplicados pelo Fastify na borda.
//
// Segurança: nenhuma rota é pública, então o hook de segurança exige sessão válida e, nas que alteram estado,
// Origin e token CSRF. O id da URL é um UUID validado antes de chegar ao serviço, que ainda confere que o bot
// existe (BOT_NOT_FOUND). Corpos nunca carregam id, datas ou campos internos (strictObject recusa o excesso).
import type { BotService } from '@aion/core';
import {
  botCreateSchema,
  botDeleteSchema,
  botIdParamsSchema,
  botListSchema,
  botSchema,
  botUpdateSchema,
  nameAgentRequestSchema,
} from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { originOf } from './origin';

export interface BotRoutesOptions {
  bots: BotService;
}

export const botRoutes: FastifyPluginAsyncZod<BotRoutesOptions> = async (app, { bots }) => {
  // Lista para o painel: ativos e arquivados juntos, só o resumo.
  app.get('/bots', { schema: { response: { 200: botListSchema } } }, async () => ({ bots: await bots.list() }));

  app.get(
    '/bots/:id',
    { schema: { params: botIdParamsSchema, response: { 200: botSchema } } },
    async (request) => bots.get(request.params.id),
  );

  // Criar: devolve o bot completo; a conversa única, a memória e a Alma nascem na mesma transação. Só com a cor (`{ color }`, a tela), nasce o agente sem nome:
  // nome provisório único ("Novo agente", "Novo agente 2"), `namedAt` nulo e o cartão que pergunta o nome na conversa. Com `name`, nasce já nomeado.
  app.post('/bots', { schema: { body: botCreateSchema, response: { 201: botSchema } } }, async (request, reply) => {
    return reply.status(201).send(await bots.create(request.body, originOf(request)));
  });

  // Resposta do dono ao cartão "Como você quer me chamar?": grava o nome (único entre os ativos), fecha o cartão e abre a primeira rodada do agente.
  // Repetir com o mesmo nome é inofensivo; outro nome depois de respondido é AGENT_ALREADY_NAMED.
  app.post(
    '/bots/:id/naming',
    { bodyLimit: 1024, schema: { params: botIdParamsSchema, body: nameAgentRequestSchema, response: { 200: botSchema } } },
    async (request) => bots.nameAgent(request.params.id, request.body.cardId, request.body.name, originOf(request)),
  );

  // Editar: parcial, só os campos enviados mudam.
  app.patch(
    '/bots/:id',
    { schema: { params: botIdParamsSchema, body: botUpdateSchema, response: { 200: botSchema } } },
    async (request) => bots.update(request.params.id, request.body, originOf(request)),
  );

  // Arquivar e desarquivar são ações (não campos editáveis) e idempotentes.
  app.post(
    '/bots/:id/archive',
    { schema: { params: botIdParamsSchema, response: { 200: botSchema } } },
    async (request) => bots.archive(request.params.id, originOf(request)),
  );

  app.post(
    '/bots/:id/unarchive',
    { schema: { params: botIdParamsSchema, response: { 200: botSchema } } },
    async (request) => bots.unarchive(request.params.id, originOf(request)),
  );

  // Excluir definitivamente (F6, DATA-01; irreversível): o corpo estrito `{ confirmName }` é validado aqui na borda e as regras (bot
  // arquivado, sem execução aberta, nome igual, limite de 5 por minuto) são do serviço. Responde 204 sem corpo.
  // ponytail: DELETE com corpo JSON depende de o proxy do Easypanel repassar o corpo, trocar o verbo para POST se ele o descartar (prova na T15).
  app.delete('/bots/:id', { schema: { params: botIdParamsSchema, body: botDeleteSchema } }, async (request, reply) => {
    await bots.deleteArchived(request.params.id, request.body.confirmName, originOf(request));
    return reply.status(204).send();
  });
};
