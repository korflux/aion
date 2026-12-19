// Prova HTTP dos itens do cofre (plano do cofre, passo 2) com a API real, o banco de teste real e um Have I Been Pwned falso em loopback (`AION_HIBP_BASE_URL`).
// A regra (selos, aceite, senhas anteriores, duplicata, limite) está provada em @aion/core (`vault/items.test.ts`); aqui fica o que só a borda prova: sessão,
// Origin e CSRF nas rotas novas, 423 com o cofre trancado, allowlist, `Idempotency-Key`, revelar por POST, a consulta de vazamento só com o prefixo e nenhum
// segredo nas respostas de leitura, nos logs nem na auditoria.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { VaultItem, VaultItemWriteResult, VaultList } from '@aion/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApi, ORIGIN, type TestApi } from './testing/harness';

const VAULT_PASSWORD = 'correto cavalo bateria grampo 42';
const STRONG = 'k7Q!x2Mz9Wr#pL4v';
const LEAKED = 'vazada-senha-123!X';
const leakedHash = createHash('sha1').update(LEAKED).digest('hex').toUpperCase();

let api: TestApi;
let hibp: Server;
const hibpPaths: string[] = [];
let nextIp = 160;

beforeAll(async () => {
  hibp = createServer((request, response) => {
    hibpPaths.push(request.url ?? '');
    const prefix = (request.url ?? '').split('/').pop();
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(prefix === leakedHash.slice(0, 5) ? `${'0'.repeat(35)}:0\r\n${leakedHash.slice(5)}:7\r\n` : `${'0'.repeat(35)}:0\r\n`);
  });
  await new Promise<void>((resolve) => hibp.listen(0, '127.0.0.1', resolve));
  api = await createTestApi({ AION_HIBP_BASE_URL: `http://127.0.0.1:${(hibp.address() as AddressInfo).port}` });
});
afterAll(async () => {
  await api?.cleanup();
  await new Promise((resolve) => hibp?.close(resolve));
});

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
async function client() {
  const session = await api.login(`203.0.113.${(nextIp += 1)}`);
  return (method: Method, url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> =>
    api.app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: session.cookie, origin: ORIGIN, 'x-csrf-token': session.csrfToken, ...headers } });
}

describe('cofre: itens pela API', () => {
  it('jornada: cria, lista sem segredo, revela por POST, trancado responde 423, edita, exclui', async () => {
    const call = await client();
    expect((await call('POST', '/api/vault/setup', { password: VAULT_PASSWORD })).statusCode).toBe(201);
    const key = '0b5c2b2e-3a51-4b0f-8f3f-5a7c3c9e1d22';
    const body = { kind: 'login', name: 'Amazon', url: 'amazon.com.br', username: 'marco@exemplo.com', password: STRONG, fields: [{ label: 'PIN', secret: true, value: '9931' }] };
    const created = await call('POST', '/api/vault/items', body, { 'idempotency-key': key });
    expect(created.statusCode).toBe(201);
    const { item } = created.json<VaultItemWriteResult>();
    const again = await call('POST', '/api/vault/items', body, { 'idempotency-key': key });
    expect(again.statusCode).toBe(201);
    expect(again.json<VaultItemWriteResult>().item.id).toBe(item.id);

    const leaked = (await call('POST', '/api/vault/items', { kind: 'password', name: 'Antiga', password: LEAKED })).json<VaultItemWriteResult>().item;
    expect(leaked).toMatchObject({ status: 'leaked', breach: { count: 7 } });
    expect(hibpPaths.every((path) => /^\/range\/[0-9A-F]{5}$/.test(path))).toBe(true);
    expect(hibpPaths).toContain(`/range/${leakedHash.slice(0, 5)}`);

    const list = await call('GET', '/api/vault/items?kind=login');
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json<VaultList>().items.map((entry) => entry.id)).toEqual([item.id]);
    for (const secret of [STRONG, 'marco@exemplo.com', '9931']) expect(list.body).not.toContain(secret);

    const reveal = await call('POST', `/api/vault/items/${item.id}/reveal`, { target: 'password', purpose: 'copy' });
    expect(reveal.json()).toEqual({ value: STRONG });
    expect(reveal.headers['cache-control']).toBe('no-store');

    expect((await call('POST', '/api/vault/lock')).statusCode).toBe(200);
    const locked = await call('POST', `/api/vault/items/${item.id}/reveal`, { target: 'password', purpose: 'show' });
    expect(locked.statusCode).toBe(423);
    expect(locked.json()).toMatchObject({ code: 'VAULT_LOCKED' });
    expect((await call('POST', '/api/vault/items', { kind: 'note', name: 'Nota', note: 'x' })).statusCode).toBe(423);
    const renamed = await call('PATCH', `/api/vault/items/${item.id}`, { expectedVersion: 1, name: 'Amazon BR' });
    expect(renamed.json<VaultItemWriteResult>().item.name).toBe('Amazon BR');
    expect((await call('PATCH', `/api/vault/items/${item.id}`, { expectedVersion: 2, password: 'Outra!Senha#Forte7' })).statusCode).toBe(423);

    await call('POST', '/api/vault/unlock', { password: VAULT_PASSWORD });
    expect((await call('PATCH', `/api/vault/items/${item.id}`, { expectedVersion: 1, name: 'x' })).json()).toMatchObject({ code: 'VAULT_CONFLICT' });
    const changed = (await call('PATCH', `/api/vault/items/${item.id}`, { expectedVersion: 2, password: 'Outra!Senha#Forte7' })).json<VaultItemWriteResult>().item;
    expect(changed.previousPasswords).toHaveLength(1);
    expect((await call('POST', `/api/vault/items/${item.id}/reveal`, { target: 'password', versionId: changed.previousPasswords[0]!.id, purpose: 'show' })).json()).toEqual({ value: STRONG });

    const ack = await call('POST', `/api/vault/items/${leaked.id}/ack-breach`);
    expect(ack.json<VaultItem>().status).toBe('leaked');
    const check = await call('POST', '/api/vault/items/check', { kind: 'login', url: 'amazon.com.br', username: 'marco@exemplo.com', password: 'Outra!Senha#Forte7' });
    expect(check.json()).toMatchObject({ warnings: { duplicates: [{ id: item.id }], reusedWith: 1 }, strength: 4 });
    const generated = await call('POST', '/api/vault/generate', { mode: 'random', length: 20 });
    expect(generated.json<{ password: string }>().password).toHaveLength(20);

    expect((await call('DELETE', `/api/vault/items/${item.id}`, { expectedVersion: changed.version })).statusCode).toBe(204);
    expect((await call('GET', `/api/vault/items/${item.id}`)).json()).toMatchObject({ code: 'VAULT_ITEM_NOT_FOUND' });

    const audit = (await api.pool.query<{ row: string }>("SELECT row_to_json(audit_log)::text AS row FROM audit_log WHERE action LIKE 'vault.%'")).rows.map((r) => r.row).join('\n');
    const logs = api.logs.join('\n');
    for (const secret of [STRONG, LEAKED, 'Outra!Senha#Forte7', 'marco@exemplo.com', '9931', VAULT_PASSWORD]) {
      expect(audit).not.toContain(secret);
      expect(logs).not.toContain(secret);
    }
    expect(audit).toContain('vault.revealed');
  });

  it('exige sessão, Origin e CSRF nas rotas dos itens e recusa campo fora do contrato', async () => {
    const call = await client();
    const id = '00000000-0000-4000-8000-000000000000';
    const routes: [Method, string, unknown?][] = [
      ['GET', '/api/vault/items'],
      ['GET', `/api/vault/items/${id}`],
      ['POST', '/api/vault/items', { kind: 'note', name: 'N', note: 'x' }],
      ['PATCH', `/api/vault/items/${id}`, { expectedVersion: 1, name: 'x' }],
      ['DELETE', `/api/vault/items/${id}`, { expectedVersion: 1 }],
      ['POST', `/api/vault/items/${id}/reveal`, { target: 'password', purpose: 'show' }],
      ['POST', `/api/vault/items/${id}/accept`, { accept: true }],
      ['POST', `/api/vault/items/${id}/ack-breach`],
      ['POST', '/api/vault/items/check', { kind: 'login' }],
      ['POST', '/api/vault/generate', { mode: 'digits', length: 6 }],
    ];
    for (const [method, url, payload] of routes) {
      expect((await call(method, url, payload, { cookie: '' })).statusCode, url).toBe(401);
      if (method === 'GET') continue;
      expect((await call(method, url, payload, { 'x-csrf-token': '' })).json(), url).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
      expect((await call(method, url, payload, { origin: 'https://evil.test' })).json(), url).toMatchObject({ code: 'CSRF_ORIGIN_INVALID' });
    }
    const extra = await call('POST', '/api/vault/items', { kind: 'note', name: 'N', note: 'x', createdBy: 'bot' });
    expect(extra.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    // A sessão nova começa trancada: o 423 vem antes de olhar o corpo. Destrancada, o endereço que não é http ou https é recusado.
    expect((await call('POST', '/api/vault/items', { kind: 'login', name: 'X', url: 'javascript:alert(1)', password: STRONG })).statusCode).toBe(423);
    await call('POST', '/api/vault/unlock', { password: VAULT_PASSWORD });
    expect((await call('POST', '/api/vault/items', { kind: 'login', name: 'X', url: 'javascript:alert(1)', password: STRONG })).json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('exportar .txt (V19): sessão, CSRF, senha de novo, arquivo sem cache e nada do conteúdo em log ou auditoria', async () => {
    const call = await client();
    await call('POST', '/api/vault/unlock', { password: VAULT_PASSWORD });
    const secret = 'Exporta#Rota-9z!';
    expect((await call('POST', '/api/vault/items', { kind: 'login', name: 'Exportado', url: 'exporta.exemplo.com', username: 'dono.export', password: secret })).statusCode).toBe(201);
    expect((await call('POST', '/api/vault/export', { password: VAULT_PASSWORD }, { cookie: '' })).statusCode).toBe(401);
    expect((await call('POST', '/api/vault/export', { password: VAULT_PASSWORD }, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
    expect((await call('POST', '/api/vault/export', { password: VAULT_PASSWORD, format: 'csv' })).json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await call('POST', '/api/vault/export', { password: 'senha errada' })).json()).toMatchObject({ code: 'VAULT_UNLOCK_FAILED' });

    const before = api.logs.length;
    const file = await call('POST', '/api/vault/export', { password: VAULT_PASSWORD });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="aion-cofre-\d{4}-\d{2}-\d{2}\.txt"$/);
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.body.startsWith('Websites\r\n')).toBe(true);
    expect(file.body).toContain(`Website name: Exportado\r\nWebsite URL: exporta.exemplo.com\r\nLogin name: \r\nLogin: dono.export\r\nPassword: ${secret}`);
    // O conteúdo só existe na resposta.
    const audit = JSON.stringify((await api.pool.query('SELECT * FROM audit_log')).rows);
    for (const place of [api.logs.slice(before).join('\n'), audit]) {
      expect(place).not.toContain(secret);
      expect(place).not.toContain('dono.export');
      expect(place).not.toContain(VAULT_PASSWORD);
    }
  });

  it('importar .txt (V20): sessão, CSRF, trancado, allowlist, arquivo que não é do Kaspersky, prévia sem gravar, 201 idempotente e nada do conteúdo em log ou auditoria', async () => {
    const call = await client();
    const secret = 'Importa#Rota-7q!';
    const text = 'Websites\r\n\r\nWebsite name: Importado\r\nWebsite URL: https://importa.exemplo.com\r\nLogin name: \r\nLogin: dono.import\r\nPassword: ' + secret + '\r\nComment: \r\n\r\n---\r\n\r\n';
    expect((await call('POST', '/api/vault/import/preview', { text }, { cookie: '' })).statusCode).toBe(401);
    expect((await call('POST', '/api/vault/import', { text, includeDuplicates: [] }, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
    expect((await call('POST', '/api/vault/import/preview', { text })).statusCode).toBe(423);
    await call('POST', '/api/vault/unlock', { password: VAULT_PASSWORD });
    expect((await call('POST', '/api/vault/import/preview', { text, extra: 1 })).json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await call('POST', '/api/vault/import/preview', { text: 'nome;senha\nx;y' })).json()).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'text' }] });

    const before = api.logs.length;
    const preview = await call('POST', '/api/vault/import/preview', { text });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers['cache-control']).toBe('no-store');
    expect(preview.json()).toMatchObject({ total: 1, counts: { websites: 1 }, duplicates: [] });
    expect(preview.body).not.toContain(secret);
    expect(preview.body).not.toContain('dono.import');

    const key = crypto.randomUUID();
    const first = await call('POST', '/api/vault/import', { text, includeDuplicates: [] }, { 'idempotency-key': key });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ created: 1, counts: { websites: 1, applications: 0, password: 0, pin: 0, note: 0 } });
    expect((await call('POST', '/api/vault/import', { text, includeDuplicates: [] }, { 'idempotency-key': key })).json()).toMatchObject({ created: 1 });
    const listed = (await call('GET', '/api/vault/items?q=Importado')).json<VaultList>();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ host: 'importa.exemplo.com', usernameMasked: 'do•••t' });

    const audit = JSON.stringify((await api.pool.query("SELECT * FROM audit_log WHERE action = 'vault.imported'")).rows);
    expect(audit).toContain('kaspersky_txt');
    for (const place of [api.logs.slice(before).join('\n'), JSON.stringify((await api.pool.query('SELECT * FROM audit_log')).rows)]) {
      expect(place).not.toContain(secret);
      expect(place).not.toContain('dono.import');
      expect(place).not.toContain('importa.exemplo.com');
    }
  });
});

