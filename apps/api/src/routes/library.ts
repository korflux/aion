// Biblioteca do agente (A12) e itens sem agente (A14). Casca fina: a lista vive em LibraryService (core), o envio direto em AttachmentService (as mesmas
// validações de ATT-01 e a cota total do upload do composer, com o arquivo nascendo guardado).
//
// Segurança: nenhuma rota é pública, então o hook de segurança exige sessão válida e, no envio, Origin e token CSRF. O id do agente é UUID validado na
// borda e conferido no serviço (BOT_NOT_FOUND); a consulta aceita só tipo, busca (até 120 caracteres) e cursor no formato do servidor. As listas trazem só
// metadados: o conteúdo abre pelas rotas de cada tipo.
import { DomainError, type AttachmentService, type LibraryService } from '@aion/core';
import { ATTACHMENT_UPLOAD_MAX, attachmentUploadHeadersSchema, attachmentViewSchema, botIdParamsSchema, libraryPageSchema, libraryQuerySchema, orphanQuerySchema } from '@aion/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

export interface LibraryRoutesOptions {
  library: LibraryService;
  attachments: AttachmentService;
}

export const libraryRoutes: FastifyPluginAsyncZod<LibraryRoutesOptions> = async (app, { library, attachments }) => {
  app.get('/bots/:id/library', { schema: { params: botIdParamsSchema, querystring: libraryQuerySchema, response: { 200: libraryPageSchema } } }, async (request) =>
    library.list(request.params.id, request.query),
  );

  app.get('/library/orphans', { schema: { querystring: orphanQuerySchema, response: { 200: libraryPageSchema } } }, async (request) => library.orphans(request.query));

  // Envio direto (A12): o corpo é o arquivo cru (`application/octet-stream`) e o nome vem no cabeçalho, como no upload do composer.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: ATTACHMENT_UPLOAD_MAX }, (_request, body, done) => done(null, body));
  app.post('/bots/:id/library/files', {
    config: { attachmentUpload: true },
    bodyLimit: ATTACHMENT_UPLOAD_MAX,
    schema: { params: botIdParamsSchema, headers: attachmentUploadHeadersSchema, response: { 201: attachmentViewSchema } },
  }, async (request, reply) => {
    if (!Buffer.isBuffer(request.body) || request.headers['content-type']?.split(';')[0]?.trim() !== 'application/octet-stream') throw new DomainError('ATTACHMENT_TYPE_UNSUPPORTED');
    return reply.status(201).send(await attachments.upload(request.params.id, request.headers['x-attachment-name'], request.body, { keep: true }));
  });
};
