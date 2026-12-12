// Prova pela borda HTTP do agente com perfil (plano "agentes com perfil", passo 4): criação sem nome, resposta ao cartão do nome, rotas da Alma (mesmo
// registrador da memória, limite de 10.000), proposta da Alma com o aprendizado automático desligado (aplicar e descartar) e a chave desse aprendizado.
// A regra está provada em @aion/core (`bots/naming.test.ts`, `memory/soul.test.ts`); aqui fica o que só a borda prova: contrato, sessão, CSRF, campos
// extras recusados e o fluxo de ponta a ponta com o motor real no mesmo processo e o provedor falso.
import { RunEngine, createOpenCodeGoClient } from '@aion/core';
import { startFakeUpstreams, type FakeUpstreams } from '@aion/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHROME_UA, ORIGIN, createTestApi, type TestApi } from './testing/harness';

const PROVIDER_KEY = 'valid-provider-key-ABCD';
const CLIENT_IP = '203.0.113.94';
const GHOST = '00000000-0000-4000-8000-000000000000';

let upstreams: FakeUpstreams;
let api: TestApi;
let engine: RunEngine;
let session: { cookie: string; csrfToken: string };

beforeAll(async () => {
  upstreams = await startFakeUpstreams();
  api = await createTestApi({ AION_OPENCODE_GO_BASE_URL: upstreams.opencodeGoBaseUrl, AION_COMPOSIO_BASE_URL: upstreams.composioBaseUrl });
  session = await api.login(CLIENT_IP);
  const provider = await call('POST', '/api/credentials/provider', { key: PROVIDER_KEY });
  if (provider.statusCode !== 200) throw new Error(`falha ao configurar o provedor falso: ${provider.statusCode}`);
  engine = new RunEngine({
    pool: api.pool,
    credentials: api.credentials,
    provider: createOpenCodeGoClient({ baseUrl: upstreams.opencodeGoBaseUrl, chatTimeoutMs: 15_000 }),
    models: api.models,
    logger: api.logger,
    config: { pollMs: 20, heartbeatMs: 40, flushMs: 15 },
  });
  engine.start();
});

afterAll(async () => {
  await engine.stop();
  api.app.server.closeAllConnections();
  await api.cleanup();
  await upstreams.stop();
});

async function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, headers: Record<string, string> = {}) {
  return api.app.inject({
    method,
    url,
    payload: payload as object | undefined,
    headers: { origin: ORIGIN, cookie: session.cookie, 'x-csrf-token': session.csrfToken, 'user-agent': CHROME_UA, ...headers },
    remoteAddress: CLIENT_IP,
  });
}

const json = <T = Record<string, unknown>>(response: { json: () => unknown }) => response.json() as T;
const errorOf = (response: { json: () => unknown }) => response.json() as { code: string; message: string };

async function waitFor<T>(description: string, probe: () => Promise<T | null | false | undefined>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`prazo estourado esperando: ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

interface Item {
  id: string;
  card?: { type: string; status?: string; name?: string; version?: number | null; proposal?: string };
}
interface Bot {
  id: string;
  name: string;
  namedAt?: string | null;
}
interface SoulBody {
  content: string;
  version: number;
  limit: number;
  updatedBy: string | null;
}

const itemsOf = async (botId: string) => json<{ items: Item[] }>(await call('GET', `/api/bots/${botId}/conversation`)).items;

/** Bot com nome e modelo no cadastro, para o motor poder executar e o agente editar a própria Alma. */
async function createModelBot(): Promise<string> {
  const created = await call('POST', '/api/bots', { name: `Bot ${Math.random().toString(36).slice(2, 8)}`, color: '#60A5FA', model: 'opencode/glm-5.1', effort: null, stepLimit: 25 });
  expect(created.statusCode).toBe(201);
  return json<Bot>(created).id;
}

describe('agente sem nome e o cartão do nome', () => {
  it('criar só com a cor dá nome provisório único e o cartão; responder nomeia, repetir é inofensivo e outro nome é recusado', async () => {
    const first = await call('POST', '/api/bots', { color: '#60a5fa' });
    expect(first.statusCode).toBe(201);
    const agent = json<Bot>(first);
    expect(agent).toMatchObject({ name: 'Novo agente', namedAt: null });
    expect(json<Bot>(await call('POST', '/api/bots', { color: '#F472B6' })).name).toBe('Novo agente 2');

    const card = await waitFor('cartão do nome', async () => (await itemsOf(agent.id)).find((item) => item.card?.type === 'agent_naming'));
    expect(card.card).toMatchObject({ status: 'pending' });

    const named = await call('POST', `/api/bots/${agent.id}/naming`, { cardId: card.id, name: 'Ana' });
    expect(named.statusCode).toBe(200);
    expect(json<Bot>(named)).toMatchObject({ id: agent.id, name: 'Ana' });
    expect(json<Bot>(named).namedAt).toEqual(expect.any(String));
    const after = await itemsOf(agent.id);
    expect(after.find((item) => item.id === card.id)?.card).toMatchObject({ status: 'answered', name: 'Ana' });
    expect(after.filter((item) => item.card?.type === 'agent_named').map((item) => item.card?.name)).toEqual(['Ana']);

    // Repetição com o mesmo nome (duplo clique, nova tentativa da rede): mesmo resultado e nenhum cartão a mais.
    expect((await call('POST', `/api/bots/${agent.id}/naming`, { cardId: card.id, name: 'Ana' })).statusCode).toBe(200);
    expect((await itemsOf(agent.id)).filter((item) => item.card?.type === 'agent_named')).toHaveLength(1);
    const again = await call('POST', `/api/bots/${agent.id}/naming`, { cardId: card.id, name: 'Bia' });
    expect([again.statusCode, errorOf(again).code]).toEqual([409, 'AGENT_ALREADY_NAMED']);
    expect(json<Bot>(await call('GET', `/api/bots/${agent.id}`)).name).toBe('Ana');
  });

  it('borda: sessão, CSRF, campos extras, nome inválido, nome repetido, cartão de outro agente e agente inexistente', async () => {
    const agent = json<Bot>(await call('POST', '/api/bots', { color: '#34D399' }));
    const other = json<Bot>(await call('POST', '/api/bots', { color: '#FBBF24' }));
    const card = await waitFor('cartão do nome', async () => (await itemsOf(agent.id)).find((item) => item.card?.type === 'agent_naming'));
    const url = `/api/bots/${agent.id}/naming`;

    const anonymous = await api.app.inject({ method: 'POST', url, payload: { cardId: card.id, name: 'X' }, headers: { origin: ORIGIN }, remoteAddress: CLIENT_IP });
    expect([anonymous.statusCode, errorOf(anonymous).code]).toEqual([401, 'AUTH_SESSION_EXPIRED']);
    const noCsrf = await call('POST', url, { cardId: card.id, name: 'X' }, { 'x-csrf-token': '' });
    expect([noCsrf.statusCode, errorOf(noCsrf).code]).toEqual([403, 'CSRF_TOKEN_INVALID']);
    const noCsrfCreate = await call('POST', '/api/bots', { color: '#34D399' }, { 'x-csrf-token': '' });
    expect(noCsrfCreate.statusCode).toBe(403);

    for (const payload of [
      { cardId: card.id, name: '' },
      { cardId: card.id, name: 'x'.repeat(61) },
      { cardId: card.id, name: 'com\u0000nulo' },
      { cardId: 'abc', name: 'X' },
      { cardId: card.id, name: 'X', color: '#000000' },
      { name: 'X' },
    ]) {
      const bad = await call('POST', url, payload);
      expect([JSON.stringify(payload).slice(0, 40), bad.statusCode, errorOf(bad).code]).toEqual([JSON.stringify(payload).slice(0, 40), 422, 'VALIDATION_FAILED']);
    }
    for (const payload of [{ color: 'azul' }, { color: '#34D399', extra: 1 }, {}]) {
      expect((await call('POST', '/api/bots', payload)).statusCode).toBe(422);
    }

    // O cartão de um agente não nomeia outro (IDOR) e o agente inexistente é 404.
    const crossed = await call('POST', `/api/bots/${other.id}/naming`, { cardId: card.id, name: 'Cruzado' });
    expect(crossed.statusCode).toBe(404);
    expect(json<Bot>(await call('GET', `/api/bots/${other.id}`)).namedAt).toBeNull();
    expect(errorOf(await call('POST', `/api/bots/${GHOST}/naming`, { cardId: card.id, name: 'X' })).code).toBe('BOT_NOT_FOUND');

    // Nome já usado por outro agente ativo.
    const named = json<Bot>(await call('GET', `/api/bots/${await createModelBot()}`)).name;
    const taken = await call('POST', url, { cardId: card.id, name: named });
    expect([taken.statusCode, errorOf(taken).code]).toEqual([409, 'BOT_NAME_TAKEN']);
    expect((await itemsOf(agent.id)).find((item) => item.id === card.id)?.card?.status).toBe('pending');
  });
});

describe('rotas da Alma', () => {
  it('segurança e contrato: sessão, CSRF, campos extras e agente inexistente; o limite é 10.000', async () => {
    const botId = await createModelBot();
    const base = `/api/bots/${botId}/soul`;
    const routes: ['GET' | 'POST' | 'PUT', string, unknown?][] = [
      ['GET', base],
      ['PUT', base, { content: 'x', expectedVersion: 0 }],
      ['GET', `${base}/versions`],
      ['GET', `${base}/versions/1`],
      ['POST', `${base}/restore`, { version: 1, expectedVersion: 0 }],
      ['POST', `${base}/undo`, { cardId: '1' }],
      ['POST', `${base}/apply`, { cardId: '1' }],
      ['POST', `${base}/dismiss`, { cardId: '1' }],
      ['GET', '/api/settings/soul-autolearn'],
      ['PUT', '/api/settings/soul-autolearn', { enabled: false }],
    ];
    for (const [method, url, payload] of routes) {
      const anonymous = await api.app.inject({ method, url, payload: payload as object | undefined, headers: { origin: ORIGIN }, remoteAddress: CLIENT_IP });
      expect([url, anonymous.statusCode]).toEqual([url, 401]);
    }
    for (const [method, url, payload] of routes.filter(([method]) => method !== 'GET')) {
      const noCsrf = await call(method, url, payload, { 'x-csrf-token': '' });
      expect([url, noCsrf.statusCode, errorOf(noCsrf).code]).toEqual([url, 403, 'CSRF_TOKEN_INVALID']);
    }
    for (const [method, url, payload] of [
      ['PUT', base, { content: 'x', expectedVersion: 0, document: 'memory' }],
      ['PUT', base, { content: 'com nulo\u0000', expectedVersion: 0 }],
      ['POST', `${base}/apply`, { cardId: 'abc' }],
      ['POST', `${base}/dismiss`, { cardId: '1', extra: true }],
      ['PUT', '/api/settings/soul-autolearn', { enabled: 'sim' }],
      ['PUT', '/api/settings/soul-autolearn', { enabled: true, extra: 1 }],
    ] as const) {
      const bad = await call(method, url, payload);
      expect([url, bad.statusCode, errorOf(bad).code]).toEqual([url, 422, 'VALIDATION_FAILED']);
    }
    expect(errorOf(await call('GET', `/api/bots/${GHOST}/soul`)).code).toBe('BOT_NOT_FOUND');
    expect(errorOf(await call('POST', `${base}/apply`, { cardId: '987654321' })).code).toBe('NOT_FOUND');

    // A Alma tem limite próprio (10.000) e não se mistura com a memória.
    const view = json<SoulBody>(await call('GET', base));
    expect(view).toMatchObject({ content: '', version: 0, limit: 10_000 });
    const tooLarge = await call('PUT', base, { content: 'x'.repeat(10_001), expectedVersion: 0 });
    expect([tooLarge.statusCode, errorOf(tooLarge).code]).toEqual([422, 'SOUL_TOO_LARGE']);
    const saved = await call('PUT', base, { content: 'x'.repeat(10_000), expectedVersion: 0 });
    expect(json<SoulBody>(saved)).toMatchObject({ version: 1, updatedBy: 'owner' });
    expect(json<SoulBody>(await call('GET', `/api/bots/${botId}/memory`))).toMatchObject({ content: '', version: 0, limit: 8000 });
    const conflict = await call('PUT', base, { content: 'velha', expectedVersion: 0 });
    expect([conflict.statusCode, errorOf(conflict).code]).toEqual([409, 'SOUL_CONFLICT']);
    expect(json<{ versions: { version: number }[] }>(await call('GET', `${base}/versions`)).versions.map((item) => item.version)).toEqual([1]);
    expect(json<SoulBody>(await call('PUT', base, { content: 'Seja direto.', expectedVersion: 1 })).version).toBe(2);
    expect(json<SoulBody>(await call('POST', `${base}/restore`, { version: 1, expectedVersion: 2 }))).toMatchObject({ version: 3, content: 'x'.repeat(10_000) });
  });

  it('o agente edita a Alma e o dono desfaz; com o aprendizado desligado o agente propõe e o dono aplica ou descarta', async () => {
    const botId = await createModelBot();
    const base = `/api/bots/${botId}/soul`;
    expect(json<{ enabled: boolean }>(await call('GET', '/api/settings/soul-autolearn')).enabled).toBe(true);

    await call('POST', `/api/bots/${botId}/messages`, { content: '[alma:Responda em tópicos.] daqui para frente' });
    const applied = await waitFor('cartão Alma atualizada', async () => (await itemsOf(botId)).find((item) => item.card?.type === 'soul_updated'));
    expect(applied.card).toMatchObject({ status: 'applied', version: 1 });
    expect(json<SoulBody>(await call('GET', base))).toMatchObject({ content: 'Responda em tópicos.', version: 1, updatedBy: 'bot' });
    // Cartão já aplicado: aplicar de novo é inofensivo e descartar é conflito; o caminho dele é o Desfazer.
    expect((await call('POST', `${base}/apply`, { cardId: applied.id })).statusCode).toBe(200);
    expect(errorOf(await call('POST', `${base}/dismiss`, { cardId: applied.id })).code).toBe('SOUL_CONFLICT');
    expect(json<SoulBody>(await call('POST', `${base}/undo`, { cardId: applied.id }))).toMatchObject({ content: '', version: 2, updatedBy: 'owner' });

    const off = await call('PUT', '/api/settings/soul-autolearn', { enabled: false });
    expect(json<{ enabled: boolean }>(off)).toEqual({ enabled: false });
    try {
      await call('POST', `/api/bots/${botId}/messages`, { content: '[alma:Sem emojis.] vale sempre' });
      const proposed = await waitFor('proposta da Alma', async () => (await itemsOf(botId)).find((item) => item.card?.type === 'soul_updated' && item.card.status === 'proposed'));
      expect(json<SoulBody>(await call('GET', base)).version).toBe(2);
      expect(json<SoulBody>(await call('POST', `${base}/apply`, { cardId: proposed.id }))).toMatchObject({ content: 'Sem emojis.', version: 3 });
      expect((await call('POST', `${base}/apply`, { cardId: proposed.id })).statusCode).toBe(200);
      expect(errorOf(await call('POST', `${base}/dismiss`, { cardId: proposed.id })).code).toBe('SOUL_CONFLICT');

      await call('POST', `/api/bots/${botId}/messages`, { content: '[alma:Seja formal.] vale sempre' });
      const second = await waitFor('segunda proposta', async () => (await itemsOf(botId)).filter((item) => item.card?.type === 'soul_updated' && item.card.status === 'proposed')[0]);
      expect(json<SoulBody>(await call('POST', `${base}/dismiss`, { cardId: second.id }))).toMatchObject({ content: 'Sem emojis.', version: 3 });
      expect((await itemsOf(botId)).find((item) => item.id === second.id)?.card?.status).toBe('dismissed');
    } finally {
      await call('PUT', '/api/settings/soul-autolearn', { enabled: true });
    }
  });
});
