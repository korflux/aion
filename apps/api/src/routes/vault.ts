// API do cofre de senhas (plano do cofre, passos 1, 2 e 4: a chave do cofre, os itens, o acesso por agente e o rascunho do agente). Casca fina sobre
// `VaultService`, `VaultItemService` e `VaultAgentService` (core): a regra (Argon2id, chave em memória por sessão,
// bloqueio global de 5 falhas, força mínima da senha do cofre, auditoria) vive no serviço; esta rota só autentica, limita e traduz HTTP.
//
// Segurança, na ordem em que valem:
//   1. Sessão, Origin e CSRF vêm dos hooks centrais (`plugins/security.ts`); toda resposta é `no-store`.
//   2. Limites por SESSÃO, contados ao entrar (como `/api/docs`): leitura 120/min; criar o cofre 3/hora; destrancar, trancar e recuperar 20/min (o bloqueio
//      de 5 falhas é global e fica no serviço; este teto só contém o custo do Argon2id); trocar a senha e gerar outra chave de recuperação 5/hora; ajustes 60/min;
//      criar, editar, excluir, aceitar e "ciente" 60/min; revelar 30/min; conferir e gerar 120/min; acesso por agente 60/min (o dos ajustes); rascunho 120/min (o da leitura) e descartar 60/min (o dos ajustes).
//   3. Allowlist: os schemas de `@aion/shared` (`vault.ts`) são estritos; campo fora do contrato é `VALIDATION_FAILED` sem ecoar o valor.
//   4. A senha do cofre e a chave de recuperação só entram no corpo, que não é logado (`LOG_REDACT_PATHS` é a segunda barreira); a chave de recuperação só sai
//      na resposta da ação que a cria, uma vez.
import { KeyedSlidingWindowLimiter, type VaultAgentService, type VaultItemService, type VaultService } from '@aion/core';
import {
  VAULT_LIMITS,
  vaultAcceptSchema,
  vaultAccessSchema,
  vaultAccessUpdateSchema,
  vaultDraftParamsSchema,
  vaultDraftSchema,
  vaultChangePasswordSchema,
  vaultCheckResultSchema,
  vaultCheckSchema,
  vaultGenerateResultSchema,
  vaultGenerateSchema,
  vaultIdempotencyHeadersSchema,
  vaultItemCreateSchema,
  vaultItemDeleteSchema,
  vaultItemParamsSchema,
  vaultItemSchema,
  vaultItemUpdateSchema,
  vaultItemWriteResultSchema,
  vaultListQuerySchema,
  vaultListSchema,
  vaultRevealResultSchema,
  vaultRevealSchema,
  vaultNewRecoveryKeySchema,
  vaultRecoverSchema,
  vaultRecoveryKeyResultSchema,
  vaultSettingsSchema,
  vaultSetupSchema,
  vaultStatusSchema,
  vaultStrengthResultSchema,
  vaultStrengthSchema,
  vaultUnlockSchema,
} from '@aion/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { originOf } from './origin';

export interface VaultRoutesOptions {
  vault: VaultService;
  items: VaultItemService;
  agent: VaultAgentService;
}

/** Os corpos do cofre levam no máximo duas senhas de 256 caracteres; 8 KiB cobre o pior caso de escape JSON. */
const BODY_LIMIT = 8 * 1024;
const HOUR = 60 * 60_000;
/**
 * Corpo de criar e editar item: nota de 10.000 caracteres e 20 campos de 1.000 no pior caso de escape JSON (12 bytes por caractere astral), mais folga.
 * O limite global da API (256 KiB) recusaria um item válido.
 */
const ITEM_BODY_LIMIT = 12 * (VAULT_LIMITS.noteChars + VAULT_LIMITS.fields * (VAULT_LIMITS.fieldValueChars + VAULT_LIMITS.fieldLabelChars)) + 64 * 1024;

export const vaultRoutes: FastifyPluginAsyncZod<VaultRoutesOptions> = async (app, { vault, items, agent }) => {
  const reads = new KeyedSlidingWindowLimiter({ max: 120, windowMs: 60_000 });
  const setups = new KeyedSlidingWindowLimiter({ max: 3, windowMs: HOUR });
  const unlocks = new KeyedSlidingWindowLimiter({ max: 20, windowMs: 60_000 });
  const secrets = new KeyedSlidingWindowLimiter({ max: 5, windowMs: HOUR });
  const settings = new KeyedSlidingWindowLimiter({ max: 60, windowMs: 60_000 });
  const itemWrites = new KeyedSlidingWindowLimiter({ max: 60, windowMs: 60_000 });
  const reveals = new KeyedSlidingWindowLimiter({ max: 30, windowMs: 60_000 });
  const tools = new KeyedSlidingWindowLimiter({ max: 120, windowMs: 60_000 });
  const session = (request: FastifyRequest) => request.auth!.sessionId;
  const limit = (limiter: KeyedSlidingWindowLimiter) => async (request: FastifyRequest) => {
    limiter.consume(session(request));
  };

  app.get('/vault', { onRequest: limit(reads), schema: { response: { 200: vaultStatusSchema } } }, async (request) => vault.status(session(request)));

  // Cria o cofre e devolve a chave de recuperação uma vez; a sessão que criou já fica destrancada.
  app.post('/vault/setup', { onRequest: limit(setups), bodyLimit: BODY_LIMIT, schema: { body: vaultSetupSchema, response: { 201: vaultRecoveryKeyResultSchema } } }, async (request, reply) =>
    reply.status(201).send(await vault.setup(session(request), request.body.password, originOf(request))),
  );
  app.post('/vault/unlock', { onRequest: limit(unlocks), bodyLimit: BODY_LIMIT, schema: { body: vaultUnlockSchema, response: { 200: vaultStatusSchema } } }, async (request) =>
    vault.unlock(session(request), request.body.password, originOf(request)),
  );
  app.post('/vault/lock', { onRequest: limit(unlocks), schema: { response: { 200: vaultStatusSchema } } }, async (request) => vault.lock(session(request), originOf(request)));
  // Medidor da senha do cofre (criar, trocar, recuperar): não exige o cofre destrancado e não grava nada; a senha só é medida e descartada.
  app.post('/vault/strength', { onRequest: limit(tools), bodyLimit: BODY_LIMIT, schema: { body: vaultStrengthSchema, response: { 200: vaultStrengthResultSchema } } }, async (request) =>
    vault.strength(request.body.password),
  );
  // "Esqueci a senha do cofre": a chave de recuperação abre o cofre e obriga a criar outra senha e outra chave.
  app.post('/vault/recover', { onRequest: limit(unlocks), bodyLimit: BODY_LIMIT, schema: { body: vaultRecoverSchema, response: { 200: vaultRecoveryKeyResultSchema } } }, async (request) =>
    vault.recover(session(request), request.body.recoveryKey, request.body.newPassword, originOf(request)),
  );
  app.put('/vault/password', { onRequest: limit(secrets), bodyLimit: BODY_LIMIT, schema: { body: vaultChangePasswordSchema, response: { 200: vaultStatusSchema } } }, async (request) =>
    vault.changePassword(session(request), request.body.currentPassword, request.body.newPassword, originOf(request)),
  );
  app.put('/vault/recovery-key', { onRequest: limit(secrets), bodyLimit: BODY_LIMIT, schema: { body: vaultNewRecoveryKeySchema, response: { 200: vaultRecoveryKeyResultSchema } } }, async (request) =>
    vault.newRecoveryKey(session(request), request.body.password, originOf(request)),
  );
  app.put('/vault/settings', { onRequest: limit(settings), bodyLimit: BODY_LIMIT, schema: { body: vaultSettingsSchema, response: { 200: vaultStatusSchema } } }, async (request) =>
    vault.updateSettings(session(request), request.body, originOf(request)),
  );

  // ---- Agente (passo 4) ----
  // Agentes com acesso (V12): a lista dos ativos com a chave de cada um; ligar e desligar é auditado com o id do agente. Não exige o cofre destrancado: não toca em segredo.
  app.get('/vault/access', { onRequest: limit(reads), schema: { response: { 200: vaultAccessSchema } } }, async () => agent.listAccess());
  app.put('/vault/access', { onRequest: limit(settings), bodyLimit: BODY_LIMIT, schema: { body: vaultAccessUpdateSchema, response: { 200: vaultAccessSchema } } }, async (request) =>
    agent.setAccess(request.body, originOf(request)),
  );
  // O rascunho do agente para o formulário: tipo, nome, endereço, usuário e regra do site, nunca senha. Vencido ou já usado responde 404.
  app.get('/vault/drafts/:draftId', { onRequest: limit(reads), schema: { params: vaultDraftParamsSchema, response: { 200: vaultDraftSchema } } }, async (request) => agent.draft(request.params.draftId));
  // "Descartar" do cartão do rascunho (passo 5): auditado com o id do rascunho e do agente.
  app.delete('/vault/drafts/:draftId', { onRequest: limit(settings), schema: { params: vaultDraftParamsSchema } }, async (request, reply) => {
    await agent.discardDraft(request.params.draftId, originOf(request));
    return reply.code(204).send();
  });

  // ---- Itens (passo 2) ----
  // Lista com os dois filtros e a busca, e as contagens de cada filtro; só metadados, nunca senha, nota ou valor secreto.
  app.get('/vault/items', { onRequest: limit(reads), schema: { querystring: vaultListQuerySchema, response: { 200: vaultListSchema } } }, async (request) => items.list(request.query));
  app.get('/vault/items/:itemId', { onRequest: limit(reads), schema: { params: vaultItemParamsSchema, response: { 200: vaultItemSchema } } }, async (request) => items.get(request.params.itemId));
  // Criar (cofre destrancado): `Idempotency-Key` opcional; a repetição devolve o item já criado, também com 201.
  app.post(
    '/vault/items',
    { onRequest: limit(itemWrites), bodyLimit: ITEM_BODY_LIMIT, schema: { headers: vaultIdempotencyHeadersSchema, body: vaultItemCreateSchema, response: { 201: vaultItemWriteResultSchema } } },
    async (request, reply) => reply.status(201).send(await items.create(session(request), request.body, originOf(request), request.headers['idempotency-key'])),
  );
  app.patch(
    '/vault/items/:itemId',
    { onRequest: limit(itemWrites), bodyLimit: ITEM_BODY_LIMIT, schema: { params: vaultItemParamsSchema, body: vaultItemUpdateSchema, response: { 200: vaultItemWriteResultSchema } } },
    async (request) => items.update(session(request), request.params.itemId, request.body, originOf(request)),
  );
  app.delete('/vault/items/:itemId', { onRequest: limit(itemWrites), bodyLimit: BODY_LIMIT, schema: { params: vaultItemParamsSchema, body: vaultItemDeleteSchema } }, async (request, reply) => {
    await items.delete(session(request), request.params.itemId, request.body.expectedVersion, originOf(request));
    return reply.status(204).send();
  });
  // Revelar ou copiar um valor (senha atual ou anterior, usuário, nota, campo secreto): POST para levar Origin e CSRF; auditado sem o valor.
  app.post('/vault/items/:itemId/reveal', { onRequest: limit(reveals), bodyLimit: BODY_LIMIT, schema: { params: vaultItemParamsSchema, body: vaultRevealSchema, response: { 200: vaultRevealResultSchema } } }, async (request) => ({
    value: await items.reveal(session(request), request.params.itemId, request.body, originOf(request)),
  }));
  app.post('/vault/items/:itemId/accept', { onRequest: limit(itemWrites), bodyLimit: BODY_LIMIT, schema: { params: vaultItemParamsSchema, body: vaultAcceptSchema, response: { 200: vaultItemSchema } } }, async (request) =>
    items.accept(request.params.itemId, request.body, originOf(request)),
  );
  app.post('/vault/items/:itemId/ack-breach', { onRequest: limit(itemWrites), schema: { params: vaultItemParamsSchema, response: { 200: vaultItemSchema } } }, async (request) =>
    items.acknowledgeBreach(request.params.itemId, originOf(request)),
  );
  // Conferência antes de salvar (duplicata, reutilização e força) e gerador: não gravam nada.
  app.post('/vault/items/check', { onRequest: limit(tools), bodyLimit: BODY_LIMIT, schema: { body: vaultCheckSchema, response: { 200: vaultCheckResultSchema } } }, async (request) =>
    items.check(session(request), request.body),
  );
  app.post('/vault/generate', { onRequest: limit(tools), bodyLimit: BODY_LIMIT, schema: { body: vaultGenerateSchema, response: { 200: vaultGenerateResultSchema } } }, async (request) => items.generate(request.body));
};
