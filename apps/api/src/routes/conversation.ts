// Rotas da conversa do agente (F6, F7; T6), sob /api/bots/:id. Casca fina: as regras vivem em ConversationService (core) e o formato dos dados nos schemas de
// @aion/shared, aplicados pelo Fastify na borda.
//
// Segurança: nenhuma rota é pública, então o hook de segurança exige sessão válida e, nas que alteram estado, Origin e token
// CSRF. O id do agente é um UUID validado antes de chegar ao serviço, que confere que ele existe (BOT_NOT_FOUND), e o do run, uma string de dígitos; corpos são estritos (campos extras recusados) e o texto da mensagem é
// limitado em tamanho e sem caracteres de controle.
//
// O SSE (`/conversation/events`) é GET, então não exige CSRF, mas exige sessão: o navegador manda o cookie por padrão. Ele
// transmite "a linha X mudou" como o ESTADO ATUAL da linha, com o id do evento; a retomada por `Last-Event-ID` (enviado
// sozinho pelo navegador ao reconectar) ou por `?after=` (primeira conexão, vindo do snapshot) é idempotente. A conexão
// vive no máximo `maxLifetimeMs`: ao cair o navegador reconecta e a sessão é conferida de novo (uma sessão revogada não
// fica com um stream aberto para sempre). Quando a API fecha (deploy, SIGTERM), todos os streams abertos são encerrados: sem
// isso o `close()` do servidor esperaria cada conexão SSE (longa por natureza) terminar sozinha.
import { Readable } from 'node:stream';
import type { ConversationService } from '@aion/core';
import {
  botIdParamsSchema,
  botRunParamsSchema,
  cancelComplementRequestSchema,
  continueRunRequestSchema,
  conversationEventsQuerySchema,
  conversationPageQuerySchema,
  conversationPageSchema,
  conversationPreferenceRequestSchema,
  conversationSnapshotSchema,
  contextStateSchema,
  contextMaintenanceRequestSchema,
  contextMaintenanceParamsSchema,
  contextMaintenanceCancelSchema,
  draftParamsSchema,
  draftViewSchema,
  modelChoiceSchema,
  runViewSchema,
  sendMessageRequestSchema,
  sendResultSchema,
  stopRunQuerySchema,
} from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

export interface ConversationRoutesOptions {
  conversations: ConversationService;
  /** Testes encurtam os tempos do SSE. */
  sse?: Partial<typeof SSE_DEFAULTS>;
}

const SSE_DEFAULTS = {
  /** Intervalo da consulta de novidades no banco. */
  pollMs: 500,
  /** Silêncio máximo antes de um comentário de batimento (mantém a conexão aberta por proxies). */
  pingMs: 15_000,
  /** Duração máxima de uma conexão; o navegador reconecta sozinho. */
  maxLifetimeMs: 5 * 60_000,
};

const PREFIX = '/bots/:id';

/** Id de evento válido (dígitos): o cabeçalho `Last-Event-ID` vem do cliente e não é confiável. */
const EVENT_ID = /^\d{1,18}$/;

/** Espera `ms`, acordando antes se a conexão fechar. */
const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });

export const conversationRoutes: FastifyPluginAsyncZod<ConversationRoutesOptions> = async (app, { conversations, sse = {} }) => {
  const timing = { ...SSE_DEFAULTS, ...sse };
  // Encerramento da aplicação. `preClose` (e não `onClose`) é o hook certo: roda ANTES de o servidor passar a esperar as
  // conexões abertas, que é exatamente o que um stream SSE nunca deixaria terminar sozinho. O hook também ESPERA os streams
  // de fato terminarem (até 2 s): o `server.close()` só solta as conexões que já estão ociosas naquele instante, e uma
  // resposta que ainda está se encerrando seguraria o fechamento até o tempo de keep-alive (72 s).
  const shutdown = new AbortController();
  const openStreams = new Set<Promise<void>>();
  app.addHook('preClose', async () => {
    shutdown.abort();
    await Promise.race([Promise.all([...openStreams]), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  });

  // Metadados sem inferência. O único comando é "Compactar agora" (`mode` só `summarize`; a elisão manual saiu na phase 9 e `elision` volta como VALIDATION_FAILED
  // pelo schema do corpo), restrito a 1KiB e sujeito à sessão/Origin/CSRF já comuns às rotas.
  app.get(`${PREFIX}/conversation/context`, { schema: { params: botIdParamsSchema, response: { 200: contextStateSchema } } }, async (request) => conversations.contextState(request.params.id));
  app.post(`${PREFIX}/conversation/context/maintenance`, { bodyLimit: 1024, schema: { params: botIdParamsSchema, body: contextMaintenanceRequestSchema, response: { 200: contextStateSchema } } }, async (request) => conversations.maintainContext(request.params.id,request.body,request.auth!.sessionId));
  app.post(`${PREFIX}/conversation/context/maintenance/:requestId/cancel`, { bodyLimit: 1024, schema: { params: contextMaintenanceParamsSchema, body: contextMaintenanceCancelSchema, response: { 200: contextStateSchema } } }, async (request) => conversations.cancelContextMaintenance(request.params.id,request.params.requestId));
  // Estado inicial da tela: última página, execuções abertas, modelo em uso e ponto de retomada do SSE.
  app.get(
    `${PREFIX}/conversation`,
    { schema: { params: botIdParamsSchema, response: { 200: conversationSnapshotSchema } } },
    async (request) => conversations.snapshot(request.params.id),
  );

  // Rodadas anteriores a `before` (rolagem para cima e busca do trecho de um link "ver na conversa"): `rounds` de 1 a 50 (padrão 10), com teto de 300 itens.
  app.get(
    `${PREFIX}/conversation/messages`,
    { schema: { params: botIdParamsSchema, querystring: conversationPageQuerySchema, response: { 200: conversationPageSchema } } },
    async (request) => conversations.page(request.params.id, request.query.before, request.query.rounds),
  );

  // Envia uma mensagem: entra na fila da conversa (`kind: 'run'`) ou, com execução ativa, vira complemento pendente dela (`kind: 'complement'`).
  app.post(
    `${PREFIX}/messages`,
    { schema: { params: botIdParamsSchema, body: sendMessageRequestSchema, response: { 201: sendResultSchema } } },
    async (request, reply) => reply.status(201).send(await conversations.send(request.params.id, request.body.content, request.body.attachmentIds)),
  );

  // "Cancelar" de um complemento pendente: ele volta como rascunho devolvido (texto e anexos), que é a resposta.
  app.post(
    `${PREFIX}/complements/cancel`,
    { schema: { params: botIdParamsSchema, body: cancelComplementRequestSchema, response: { 200: draftViewSchema } } },
    async (request) => conversations.cancelComplement(request.params.id, request.body.complementId),
  );

  // Entrega o rascunho devolvido a este composer (uma vez só: outro aparelho recebe DRAFT_NOT_FOUND). Sem corpo além do id na rota.
  app.post(
    `${PREFIX}/draft/:draftId/consume`,
    { schema: { params: draftParamsSchema, response: { 200: draftViewSchema } } },
    async (request) => conversations.consumeDraft(request.params.id, request.params.draftId),
  );

  // Troca de modelo e effort feita no composer: vale para esta conversa, sem alterar o padrão do bot.
  app.patch(
    `${PREFIX}/conversation`,
    { schema: { params: botIdParamsSchema, body: conversationPreferenceRequestSchema, response: { 200: modelChoiceSchema } } },
    async (request) => conversations.setPreference(request.params.id, request.body.model, request.body.effort),
  );

  // Parar a execução ativa do bot. Assíncrono: o worker interrompe no próximo batimento e grava o cartão. `?runId=` (usado por
  // Atividades, cuja lista pode estar desatualizada) só para a execução se for essa a ativa.
  app.post(
    `${PREFIX}/runs/stop`,
    { schema: { params: botIdParamsSchema, querystring: stopRunQuerySchema, response: { 200: runViewSchema } } },
    async (request) => conversations.stop(request.params.id, request.query.runId),
  );

  // "Tentar novamente" do cartão de falha: nova execução sobre a mesma mensagem.
  app.post(
    `${PREFIX}/runs/:runId/retry`,
    { schema: { params: botRunParamsSchema, response: { 201: runViewSchema } } },
    async (request, reply) => reply.status(201).send(await conversations.retry(request.params.id, request.params.runId)),
  );

  // Continuar é distinto de repetir/regenerar e exige a revisão terminal vista pelo dono.
  app.post(
    `${PREFIX}/runs/:runId/continue`,
    { schema: { params: botRunParamsSchema, body: continueRunRequestSchema, response: { 201: runViewSchema } } },
    async (request, reply) => reply.status(201).send(await conversations.continueRun(request.params.id, request.params.runId, request.body.limitMessageId)),
  );


  // SSE da conversa. Sem ponto de retomada (nem cabeçalho nem `after`), começa do que for novo.
  app.get(
    `${PREFIX}/conversation/events`,
    { schema: { params: botIdParamsSchema, querystring: conversationEventsQuerySchema } },
    async (request, reply) => {
      const conversationId = await conversations.conversationIdOf(request.params.id);
      const header = request.headers['last-event-id'];
      let cursor =
        typeof header === 'string' && EVENT_ID.test(header)
          ? header
          : (request.query.after ?? (await conversations.latestEventId(conversationId)));

      const clientGone = new AbortController();
      const ended = new Promise<void>((resolve) => reply.raw.once('close', resolve));
      openStreams.add(ended);
      void ended.then(() => {
        openStreams.delete(ended);
        clientGone.abort();
      });
      // Encerra o stream quando o cliente desiste OU a API está fechando.
      const closed = { signal: AbortSignal.any([clientGone.signal, shutdown.signal]) };

      async function* frames(): AsyncGenerator<string> {
        yield 'retry: 3000\n\n';
        const startedAt = Date.now();
        let lastWrite = Date.now();
        try {
          while (!closed.signal.aborted && Date.now() - startedAt < timing.maxLifetimeMs) {
            const { updates, cursor: next } = await conversations.updatesSince(conversationId, cursor);
            cursor = next;
            for (const update of updates) {
              yield `id: ${update.id}\nevent: ${update.event}\ndata: ${JSON.stringify(update.data)}\n\n`;
              lastWrite = Date.now();
            }
            if (updates.length > 0) continue;
            if (Date.now() - lastWrite >= timing.pingMs) {
              yield ': ping\n\n';
              lastWrite = Date.now();
            }
            await sleep(timing.pollMs, closed.signal);
          }
        } catch (error) {
          // Cabeçalhos já foram enviados: só resta encerrar o stream; o navegador reconecta e retoma do último evento.
          request.log.error({ err: error }, 'falha no stream da conversa');
        }
      }

      return reply
        .header('content-type', 'text/event-stream; charset=utf-8')
        .header('x-accel-buffering', 'no')
        .send(Readable.from(frames(), { objectMode: false }));
    },
  );
};
