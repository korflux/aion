// Rotas da memória global, da memória por bot (F11, T8) e da Alma do bot: ler, salvar, histórico de versões, restaurar, desfazer pelo cartão e, na Alma,
// aplicar ou descartar a proposta. Casca fina: a
// regra (limite de 8.000 caracteres na memória e 10.000 na Alma, versão esperada, versões imutáveis, retenção) vive em MemoryService (core) e o formato dos
// dados (campos permitidos, versão como inteiro, texto sem caracteres de controle, tetos de tamanho) nos schemas de @aion/shared.
//
// Segurança: nenhuma rota é pública, então o hook de segurança exige sessão válida e, nas que alteram estado, Origin e token CSRF. O
// id do bot é UUID validado antes de chegar ao serviço, que confere que o bot existe (BOT_NOT_FOUND), e o desfazer só aceita um
// cartão da conversa DESTE bot (sem IDOR entre bots). Não existe rota para o bot escrever: as ferramentas do bot rodam no worker e só
// alcançam a memória e a Alma do próprio bot.
import type { MemoryService } from '@aion/core';
import {
  botIdParamsSchema,
  botMemoryVersionParamsSchema,
  memoryVersionDetailSchema,
  memoryVersionListSchema,
  memoryVersionParamsSchema,
  memoryViewSchema,
  restoreMemoryRequestSchema,
  saveMemoryRequestSchema,
  undoMemoryRequestSchema,
} from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { originOf } from './origin';

export interface MemoryRoutesOptions {
  memory: MemoryService;
}

const GLOBAL = { scope: 'global' } as const;

export const memoryRoutes: FastifyPluginAsyncZod<MemoryRoutesOptions> = async (app, { memory }) => {
  // ---- Memória global (tela Configurações → Memória global) ----
  app.get('/memory/global', { schema: { response: { 200: memoryViewSchema } } }, async () => memory.read(GLOBAL));

  app.put(
    '/memory/global',
    { schema: { body: saveMemoryRequestSchema, response: { 200: memoryViewSchema } } },
    async (request) => memory.save(GLOBAL, request.body.content, request.body.expectedVersion, originOf(request)),
  );

  app.get('/memory/global/versions', { schema: { response: { 200: memoryVersionListSchema } } }, async () => memory.listVersions(GLOBAL));

  app.get(
    '/memory/global/versions/:version',
    { schema: { params: memoryVersionParamsSchema, response: { 200: memoryVersionDetailSchema } } },
    async (request) => memory.getVersion(GLOBAL, request.params.version),
  );

  app.post(
    '/memory/global/restore',
    { schema: { body: restoreMemoryRequestSchema, response: { 200: memoryViewSchema } } },
    async (request) => memory.restore(GLOBAL, request.body.version, request.body.expectedVersion, originOf(request)),
  );

  // ---- Memória e Alma do bot: as mesmas rotas, `/bots/:id/memory` e `/bots/:id/soul`, num registrador só. A regra de cada documento (limite, cartão,
  // auditoria) é do `MemoryService` pelo `MemoryTarget`. ----
  for (const document of ['memory', 'soul'] as const) {
    const target = (botId: string) => ({ scope: document === 'soul' ? 'soul' : 'bot', botId }) as const;
    const base = `/bots/:id/${document}`;

    app.get(base, { schema: { params: botIdParamsSchema, response: { 200: memoryViewSchema } } }, async (request) => memory.read(target(request.params.id)));

    app.put(
      base,
      { schema: { params: botIdParamsSchema, body: saveMemoryRequestSchema, response: { 200: memoryViewSchema } } },
      async (request) => memory.save(target(request.params.id), request.body.content, request.body.expectedVersion, originOf(request)),
    );

    app.get(`${base}/versions`, { schema: { params: botIdParamsSchema, response: { 200: memoryVersionListSchema } } }, async (request) => memory.listVersions(target(request.params.id)));

    app.get(
      `${base}/versions/:version`,
      { schema: { params: botMemoryVersionParamsSchema, response: { 200: memoryVersionDetailSchema } } },
      async (request) => memory.getVersion(target(request.params.id), request.params.version),
    );

    app.post(
      `${base}/restore`,
      { schema: { params: botIdParamsSchema, body: restoreMemoryRequestSchema, response: { 200: memoryViewSchema } } },
      async (request) => memory.restore(target(request.params.id), request.body.version, request.body.expectedVersion, originOf(request)),
    );

    // Desfazer pelo cartão "Memória atualizada" ou "Alma atualizada" da conversa: restaura o texto de antes da edição do bot, como versão nova.
    app.post(
      `${base}/undo`,
      { schema: { params: botIdParamsSchema, body: undoMemoryRequestSchema, response: { 200: memoryViewSchema } } },
      async (request) =>
        document === 'soul' ? memory.undoSoulCard(request.params.id, request.body.cardId, originOf(request)) : memory.undoCard(request.params.id, request.body.cardId, originOf(request)),
    );
  }

  // Proposta da Alma com o aprendizado automático desligado (cartão `soul_updated` em `proposed`): o dono aplica ou descarta.
  app.post(
    '/bots/:id/soul/apply',
    { schema: { params: botIdParamsSchema, body: undoMemoryRequestSchema, response: { 200: memoryViewSchema } } },
    async (request) => memory.applySoulProposal(request.params.id, request.body.cardId, originOf(request)),
  );

  app.post(
    '/bots/:id/soul/dismiss',
    { schema: { params: botIdParamsSchema, body: undoMemoryRequestSchema, response: { 200: memoryViewSchema } } },
    async (request) => memory.dismissSoulProposal(request.params.id, request.body.cardId, originOf(request)),
  );
};
