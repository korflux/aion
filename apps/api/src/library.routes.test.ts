// Prova pela borda HTTP da Biblioteca do agente (A12), dos itens sem agente (A14), do envio direto e do gasto do mês por agente (A1), com o motor real no
// mesmo processo e o provedor falso. A lista é uma consulta só no servidor; aqui se prova o recorte (só o que o agente acessa, o pendente do composer fora),
// a busca, o tipo, a paginação por cursor sem repetir nem pular, a sobrevivência do arquivo guardado à limpeza de 24 horas e a borda (sessão, CSRF, consulta).
import { randomUUID } from 'node:crypto';
import { RunEngine, createOpenCodeGoClient, purgePendingAttachments } from '@aion/core';
import { startFakeUpstreams, type FakeUpstreams } from '@aion/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHROME_UA, ORIGIN, createTestApi, type TestApi } from './testing/harness';

const PROVIDER_KEY = 'valid-provider-key-ABCD';
const CLIENT_IP = '203.0.113.95';
const GHOST = '00000000-0000-4000-8000-000000000000';

let upstreams: FakeUpstreams;
let api: TestApi;
let engine: RunEngine;
let session: { cookie: string; csrfToken: string };

beforeAll(async () => {
  upstreams = await startFakeUpstreams();
  api = await createTestApi({ AION_OPENCODE_GO_BASE_URL: upstreams.opencodeGoBaseUrl, AION_COMPOSIO_BASE_URL: upstreams.composioBaseUrl });
  session = await api.login(CLIENT_IP);
  expect((await call('POST', '/api/credentials/provider', { key: PROVIDER_KEY })).statusCode).toBe(200);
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

async function call(method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = {}) {
  return api.app.inject({
    method,
    url,
    payload: payload as object | undefined,
    headers: { origin: ORIGIN, cookie: session.cookie, 'x-csrf-token': session.csrfToken, 'user-agent': CHROME_UA, ...headers },
    remoteAddress: CLIENT_IP,
  });
}

/** Envio de arquivo cru, como a tela faz: o nome vai percent-encoded no cabeçalho. */
const upload = (url: string, name: string, bytes: Buffer, headers: Record<string, string> = {}) =>
  api.app.inject({
    method: 'POST',
    url,
    payload: bytes,
    headers: { cookie: session.cookie, origin: ORIGIN, 'x-csrf-token': session.csrfToken, 'content-type': 'application/octet-stream', 'x-attachment-name': encodeURIComponent(name), ...headers },
    remoteAddress: CLIENT_IP,
  });

const json = <T = Record<string, unknown>>(response: { json: () => unknown }) => response.json() as T;
const errorOf = (response: { json: () => unknown }) => response.json() as { code: string };

interface Page {
  items: { type: string; id: string; title: string; updatedAt: string; file?: { kind: string; bytes: number } }[];
  nextCursor: string | null;
}
const library = async (botId: string, query = '') => json<Page>(await call('GET', `/api/bots/${botId}/library${query}`));

async function createBot(): Promise<string> {
  const created = await call('POST', '/api/bots', { name: `Bot ${Math.random().toString(36).slice(2, 8)}`, color: '#60A5FA', model: 'opencode/glm-5.1', effort: null, stepLimit: 25 });
  expect(created.statusCode).toBe(201);
  return json<{ id: string }>(created).id;
}

async function createDoc(title: string, botIds: string[]): Promise<string> {
  const created = await call('POST', '/api/docs', { title, content: 'texto', operationId: randomUUID(), botIds });
  expect(created.statusCode).toBe(201);
  return json<{ id: string }>(created).id;
}

describe('Biblioteca do agente', () => {
  it('junta docs, tabelas e arquivos do agente; o pendente do composer fica fora; tipo e busca recortam; um item de dois agentes aparece nos dois', async () => {
    const mine = await createBot();
    const other = await createBot();
    const shared = await createDoc('Plano de viagem', [mine, other]);
    const onlyOther = await createDoc('Só do outro', [other]);
    const table = await call('POST', `/api/bots/${mine}/tables`, { name: 'Gastos 100%', operationId: randomUUID() });
    expect(table.statusCode).toBe(201);
    const tableId = json<{ id: string }>(table).id;

    const kept = await upload(`/api/bots/${mine}/library/files`, 'notas.txt', Buffer.from('linha um\nlinha dois'));
    expect(kept.statusCode).toBe(201);
    const keptId = json<{ id: string }>(kept).id;
    const pending = await upload(`/api/bots/${mine}/attachments`, 'rascunho.txt', Buffer.from('ainda no composer'));
    expect(pending.statusCode).toBe(201);
    const pendingId = json<{ id: string }>(pending).id;

    const all = await library(mine);
    expect(all.items.map((item) => [item.type, item.id]).sort()).toEqual([['doc', shared], ['file', keptId], ['table', tableId]].sort());
    expect(all.items.find((item) => item.type === 'file')).toMatchObject({ title: 'notas.txt', file: { kind: 'document', bytes: 19 } });
    expect(all.nextCursor).toBeNull();
    expect((await library(other)).items.map((item) => item.id).sort()).toEqual([shared, onlyOther].sort());

    expect((await library(mine, '?type=doc')).items.map((item) => item.id)).toEqual([shared]);
    expect((await library(mine, '?type=file')).items.map((item) => item.id)).toEqual([keptId]);
    // Busca por trecho, sem diferenciar maiúsculas nem acentos (nos dois sentidos) e sem curingas: "%" é texto.
    expect((await library(mine, '?q=VIAGEM')).items.map((item) => item.id)).toEqual([shared]);
    expect((await library(mine, `?q=${encodeURIComponent('VIÁGEM')}`)).items.map((item) => item.id)).toEqual([shared]);
    expect((await library(other, `?q=${encodeURIComponent('so do')}`)).items.map((item) => item.id)).toEqual([onlyOther]);
    expect((await library(mine, `?q=${encodeURIComponent('100%')}`)).items.map((item) => item.id)).toEqual([tableId]);
    expect((await library(mine, `?q=${encodeURIComponent('%')}`)).items.map((item) => item.id)).toEqual([tableId]);
    expect((await library(mine, '?q=nada-disso')).items).toEqual([]);

    // O arquivo guardado sobrevive à limpeza dos pendentes; o pendente do composer vence em 24 horas.
    await purgePendingAttachments(api.pool, new Date(Date.now() + 25 * 3600_000));
    const files = (await api.pool.query<{ id: string }>('SELECT id::text AS id FROM attachments WHERE id = ANY($1::bigint[]) ORDER BY id', [[keptId, pendingId]])).rows.map((row) => row.id);
    expect(files).toEqual([keptId]);
    // O guardado não é descartável como pendente do composer.
    const discard = await api.app.inject({ method: 'DELETE', url: `/api/bots/${mine}/attachments/${keptId}`, headers: { cookie: session.cookie, origin: ORIGIN, 'x-csrf-token': session.csrfToken }, remoteAddress: CLIENT_IP });
    expect(discard.statusCode).toBe(404);
  });

  it('pagina no servidor por cursor, sem repetir nem pular, com itens criados no mesmo instante', async () => {
    const botId = await createBot();
    const at = new Date('2026-12-01T12:00:00.123Z');
    const ids: string[] = [];
    for (let index = 0; index < 35; index += 1) {
      const id = randomUUID();
      ids.push(id);
      await api.pool.query("INSERT INTO docs (id, title, updated_by, created_at, updated_at) VALUES ($1, $2, 'owner', $3, $3)", [id, `Doc ${index}`, index < 20 ? at : new Date(at.getTime() + index * 1000)]);
      await api.pool.query('INSERT INTO doc_bot_access (doc_id, bot_id) VALUES ($1, $2)', [id, botId]);
    }
    const first = await library(botId);
    expect(first.items).toHaveLength(30);
    expect(first.nextCursor).toMatch(/~doc~/);
    const second = await library(botId, `?cursor=${encodeURIComponent(first.nextCursor!)}`);
    expect(second.nextCursor).toBeNull();
    const seen = [...first.items, ...second.items].map((item) => item.id);
    expect(new Set(seen).size).toBe(35);
    expect([...seen].sort()).toEqual([...ids].sort());
  });

  it('itens sem agente: só docs e tabelas sem nenhuma linha de acesso', async () => {
    const botId = await createBot();
    const orphan = await createDoc('Sem dono', []);
    const owned = await createDoc('Com dono', [botId]);
    const items = json<Page>(await call('GET', '/api/library/orphans')).items.map((item) => item.id);
    expect(items).toContain(orphan);
    expect(items).not.toContain(owned);
    expect(json<Page>(await call('GET', '/api/library/orphans?type=table')).items.every((item) => item.type === 'table')).toBe(true);
    expect((await call('GET', '/api/library/orphans?type=file')).statusCode).toBe(422);
  });

  it('borda: sessão, CSRF no envio, consulta inválida e agente inexistente', async () => {
    const botId = await createBot();
    for (const url of [`/api/bots/${botId}/library`, '/api/library/orphans']) {
      const anonymous = await api.app.inject({ method: 'GET', url, headers: { origin: ORIGIN }, remoteAddress: CLIENT_IP });
      expect([url, anonymous.statusCode]).toEqual([url, 401]);
    }
    expect((await upload(`/api/bots/${botId}/library/files`, 'a.txt', Buffer.from('x'), { 'x-csrf-token': '' })).statusCode).toBe(403);
    expect((await upload(`/api/bots/${botId}/library/files`, 'a.txt', Buffer.from('x'), { cookie: '' })).statusCode).toBe(401);
    expect(errorOf(await upload(`/api/bots/${GHOST}/library/files`, 'a.txt', Buffer.from('x'))).code).toBe('BOT_NOT_FOUND');
    for (const query of ['?type=imagem', `?q=${'x'.repeat(121)}`, '?q=', '?cursor=abc', '?cursor=2026-12-01T12:00:00.123Z~doc~;drop', '?extra=1']) {
      const bad = await call('GET', `/api/bots/${botId}/library${query}`);
      expect([query, bad.statusCode, errorOf(bad).code]).toEqual([query, 422, 'VALIDATION_FAILED']);
    }
    expect(errorOf(await call('GET', `/api/bots/${GHOST}/library`)).code).toBe('BOT_NOT_FOUND');
    expect((await call('GET', '/api/bots/nao-e-uuid/library')).statusCode).toBe(422);
  });
});

describe('gasto do mês por agente (A1)', () => {
  it('soma as chamadas do mês por agente, com o nome, só números', async () => {
    const botId = await createBot();
    const sent = await call('POST', `/api/bots/${botId}/messages`, { content: 'oi' });
    expect(sent.statusCode).toBe(201);
    const deadline = Date.now() + 15_000;
    for (;;) {
      const usage = await api.pool.query("SELECT 1 FROM model_call_usage u JOIN conversations c ON c.id = u.conversation_id WHERE c.bot_id = $1 AND u.state = 'completed'", [botId]);
      if (usage.rowCount) break;
      if (Date.now() > deadline) throw new Error('prazo estourado esperando o uso da execução');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const month = json<{ month: string; totalUsd: number | null; agents: { botId: string | null; name: string | null; calls: number; totalUsd: number | null }[] }>(await call('GET', '/api/usage/month'));
    expect(month.month).toMatch(/^\d{4}-\d{2}$/);
    const agent = month.agents.find((item) => item.botId === botId);
    expect(agent).toMatchObject({ name: expect.stringMatching(/^Bot /), calls: expect.any(Number) });
    expect(agent!.calls).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(month)).not.toContain('oi"');
    const anonymous = await api.app.inject({ method: 'GET', url: '/api/usage/month', headers: { origin: ORIGIN }, remoteAddress: CLIENT_IP });
    expect(anonymous.statusCode).toBe(401);
  });
});
