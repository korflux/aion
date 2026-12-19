// Prova HTTP da chave do cofre (plano do cofre, passo 1) com a API real e o banco de teste real, sem mock. A regra (prazo, bloqueio global, troca de senha,
// recuperação) está provada em @aion/core (`vault/vault.test.ts`); aqui fica o que só a borda prova: sessão, Origin e CSRF, allowlist, `no-store`, o envelope
// de erro com Retry-After no bloqueio, o medidor de força sem efeito colateral, sair da conta apagando a chave aberta e nenhum segredo nos logs nem na auditoria.
import type { VaultRecoveryKeyResult, VaultStatus } from '@aion/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApi, ORIGIN, type TestApi } from './testing/harness';

let api: TestApi;
let nextIp = 120;
const PASSWORD = 'correto cavalo bateria grampo 42';
const NEW_PASSWORD = 'outra frase longa de cofre 7781';

beforeAll(async () => {
  api = await createTestApi();
});
afterAll(async () => {
  await api?.cleanup();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
async function client() {
  const session = await api.login(`203.0.113.${(nextIp += 1)}`);
  const call = (method: Method, url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> =>
    api.app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: session.cookie, origin: ORIGIN, 'x-csrf-token': session.csrfToken, ...headers } });
  return { call, session };
}

describe('cofre: borda HTTP', () => {
  it('exige sessão em tudo e Origin e CSRF no que altera, sem gravar nada nas recusas', async () => {
    const { call } = await client();
    const routes: [Method, string, unknown?][] = [
      ['GET', '/api/vault'],
      ['POST', '/api/vault/setup', { password: PASSWORD }],
      ['POST', '/api/vault/unlock', { password: PASSWORD }],
      ['POST', '/api/vault/lock'],
      ['POST', '/api/vault/recover', { recoveryKey: 'A'.repeat(48), newPassword: NEW_PASSWORD }],
      ['PUT', '/api/vault/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }],
      ['PUT', '/api/vault/recovery-key', { password: PASSWORD }],
      ['PUT', '/api/vault/settings', { lockMinutes: 1, hideSeconds: 30, clipboardSeconds: null, breachCheck: true }],
    ];
    for (const [method, url, payload] of routes) {
      const anonymous = await call(method, url, payload, { cookie: '' });
      expect(anonymous.statusCode, url).toBe(401);
      if (method === 'GET') continue;
      expect((await call(method, url, payload, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
      expect((await call(method, url, payload, { origin: 'https://evil.test' })).json()).toMatchObject({ code: 'CSRF_ORIGIN_INVALID' });
    }
    expect((await api.pool.query('SELECT count(*)::int AS n FROM vault_keys')).rows[0]).toEqual({ n: 0 });
    const status = await call('GET', '/api/vault');
    expect(status.headers['cache-control']).toBe('no-store');
    expect(status.json<VaultStatus>()).toEqual({ setUp: false, unlockedUntil: null, blockedUntil: null, recoveryCreatedAt: null, settings: { lockMinutes: 5, hideSeconds: 60, clipboardSeconds: 30, breachCheck: true } });
  });

  it('recusa campo fora do contrato e senha fraca sem ecoar o valor', async () => {
    const { call } = await client();
    const extra = await call('POST', '/api/vault/setup', { password: PASSWORD, kdf: { memory: 1 } });
    expect(extra.statusCode).toBe(422);
    expect(extra.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(extra.body).not.toContain(PASSWORD);
    const weak = await call('POST', '/api/vault/setup', { password: 'senha123' });
    expect(weak.json()).toMatchObject({ code: 'VAULT_PASSWORD_WEAK' });
    expect(weak.body).not.toContain('senha123');
    expect((await call('PUT', '/api/vault/settings', { lockMinutes: 2, hideSeconds: 30, clipboardSeconds: null, breachCheck: true })).statusCode).toBe(422);
  });

  it('mede a força da senha do cofre no servidor, sem gravar, auditar nem registrar o valor', async () => {
    const { call } = await client();
    expect((await call('POST', '/api/vault/strength', { password: 'x' }, { cookie: '' })).statusCode).toBe(401);
    expect((await call('POST', '/api/vault/strength', { password: 'x' }, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
    const auditBefore = (await api.pool.query('SELECT count(*)::int AS n FROM audit_log')).rows[0];
    const weak = await call('POST', '/api/vault/strength', { password: 'senha12345' });
    expect(weak.statusCode).toBe(200);
    expect(weak.headers['cache-control']).toBe('no-store');
    expect(weak.json()).toMatchObject({ acceptable: false });
    const strong = await call('POST', '/api/vault/strength', { password: PASSWORD });
    expect(strong.json()).toEqual({ score: 4, acceptable: true });
    expect((await call('POST', '/api/vault/strength', { password: PASSWORD, extra: 1 })).statusCode).toBe(422);
    expect((await api.pool.query('SELECT count(*)::int AS n FROM audit_log')).rows[0]).toEqual(auditBefore);
    expect(api.logs.join('\n')).not.toContain('senha12345');
  });

  it('agentes com acesso e rascunho do agente: sessão, CSRF, auditoria só com o id e rascunho vencido como inexistente', async () => {
    const { call } = await client();
    const bot = (await call('POST', '/api/bots', { name: 'Agente do cofre', color: '#60A5FA' })).json<{ id: string }>().id;
    expect((await call('GET', '/api/vault/access', undefined, { cookie: '' })).statusCode).toBe(401);
    expect((await call('PUT', '/api/vault/access', { botId: bot, allowed: true }, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
    expect((await call('PUT', '/api/vault/access', { botId: bot, allowed: true, all: true })).statusCode).toBe(422);
    const before = await call('GET', '/api/vault/access');
    expect(before.headers['cache-control']).toBe('no-store');
    expect(before.json().bots).toContainEqual(expect.objectContaining({ id: bot, allowed: false }));
    const granted = await call('PUT', '/api/vault/access', { botId: bot, allowed: true });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().bots).toContainEqual(expect.objectContaining({ id: bot, allowed: true }));
    const audit = (await api.pool.query("SELECT target, details FROM audit_log WHERE action = 'vault.access_changed'")).rows;
    expect(audit).toEqual([{ target: bot, details: { allowed: true } }]);
    expect((await call('PUT', '/api/vault/access', { botId: '00000000-0000-4000-8000-000000000000', allowed: true })).json()).toMatchObject({ code: 'BOT_NOT_FOUND' });

    const draft = (await api.pool.query<{ id: string }>("INSERT INTO vault_drafts (id, bot_id, kind, name, expires_at) VALUES (gen_random_uuid(), $1, 'password', 'Wi-Fi', now() + interval '1 day') RETURNING id", [bot])).rows[0]!.id;
    expect((await call('GET', `/api/vault/drafts/${draft}`, undefined, { cookie: '' })).statusCode).toBe(401);
    const read = await call('GET', `/api/vault/drafts/${draft}`);
    expect(read.json()).toMatchObject({ id: draft, kind: 'password', name: 'Wi-Fi', username: null, bot: { id: bot, name: 'Agente do cofre' } });
    expect((await call('GET', '/api/vault/drafts/nao-e-uuid')).statusCode).toBe(422);
    // Descartar (passo 5): exige CSRF, apaga, audita com o id do rascunho e do agente, e a repetição responde como inexistente.
    const other = (await api.pool.query<{ id: string }>("INSERT INTO vault_drafts (id, bot_id, kind, name, expires_at) VALUES (gen_random_uuid(), $1, 'pin', 'Cartão', now() + interval '1 day') RETURNING id", [bot])).rows[0]!.id;
    expect((await call('DELETE', `/api/vault/drafts/${other}`, undefined, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
    expect((await call('DELETE', `/api/vault/drafts/${other}`)).statusCode).toBe(204);
    expect((await api.pool.query("SELECT target, details FROM audit_log WHERE action = 'vault.draft_discarded'")).rows).toEqual([{ target: other, details: { botId: bot } }]);
    expect((await call('DELETE', `/api/vault/drafts/${other}`)).json()).toMatchObject({ code: 'VAULT_ITEM_NOT_FOUND' });
    await api.pool.query("UPDATE vault_drafts SET expires_at = now() - interval '1 minute' WHERE id = $1", [draft]);
    const expired = await call('GET', `/api/vault/drafts/${draft}`);
    expect(expired.statusCode).toBe(404);
    expect(expired.json()).toMatchObject({ code: 'VAULT_ITEM_NOT_FOUND' });
  });

  it('pedido de acesso do agente: só o dono responde, com CSRF, contrato estrito e o agente da conversa, nunca um vindo do navegador', async () => {
    const { call } = await client();
    const bot = (await call('POST', '/api/bots', { name: 'Agente que pede', color: '#60A5FA' })).json<{ id: string }>().id;
    const decoy = (await call('POST', '/api/bots', { name: 'Outro agente', color: '#F472B6' })).json<{ id: string }>().id;
    // O cartão como a ferramenta o grava: mensagem de sistema na conversa do agente, só com o estado.
    const card = (
      await api.pool.query<{ id: string }>(
        "INSERT INTO messages (conversation_id, role, kind, status, content, data, created_at) SELECT id, 'system', 'card', 'done', '', '{\"type\":\"vault_access_request\",\"state\":\"pending\"}'::jsonb, now() FROM conversations WHERE bot_id = $1 RETURNING id::text AS id",
        [bot],
      )
    ).rows[0]!.id;
    const url = `/api/vault/access-requests/${card}`;
    expect((await call('POST', url, { decision: 'allow' }, { cookie: '' })).statusCode).toBe(401);
    expect((await call('POST', url, { decision: 'allow' }, { 'x-csrf-token': '' })).json()).toMatchObject({ code: 'CSRF_TOKEN_INVALID' });
    // O agente não vem do corpo: campo a mais é recusado sem tocar em nada.
    expect((await call('POST', url, { decision: 'allow', botId: decoy })).statusCode).toBe(422);
    expect((await call('POST', '/api/vault/access-requests/abc', { decision: 'allow' })).statusCode).toBe(422);
    const access = async () => (await call('GET', '/api/vault/access')).json<{ bots: { id: string; allowed: boolean }[] }>().bots;
    const mine = async () => (await access()).filter((item) => item.id === bot || item.id === decoy).map((item) => [item.id, item.allowed]);
    expect(await mine()).toEqual(expect.arrayContaining([[bot, false], [decoy, false]]));

    const allowed = await call('POST', url, { decision: 'allow' });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ state: 'allowed' });
    expect(await mine()).toEqual(expect.arrayContaining([[bot, true], [decoy, false]]));
    expect((await call('POST', url, { decision: 'dismiss' })).json()).toEqual({ state: 'allowed' });
    const audit = (await api.pool.query("SELECT target, details FROM audit_log WHERE action = 'vault.access_changed' AND target IN ($1, $2)", [bot, decoy])).rows;
    expect(audit).toEqual([{ target: bot, details: { allowed: true, source: 'card' } }]);

    // Uma mensagem que não é pedido de acesso não serve de atalho para liberar.
    const plain = (await api.pool.query<{ id: string }>("INSERT INTO messages (conversation_id, role, kind, status, content, created_at) SELECT id, 'user', 'text', 'done', 'oi', now() FROM conversations WHERE bot_id = $1 RETURNING id::text AS id", [decoy])).rows[0]!.id;
    expect((await call('POST', `/api/vault/access-requests/${plain}`, { decision: 'allow' })).statusCode).toBe(404);
    expect((await access()).find((item) => item.id === decoy)).toMatchObject({ allowed: false });
  });

  it('jornada do dono: cria, tranca, erra, destranca, troca a senha, gera outra chave e recupera', async () => {
    const a = await client();
    const b = await client();
    expect((await a.call('POST', '/api/vault/unlock', { password: PASSWORD })).json()).toMatchObject({ code: 'VAULT_NOT_SET_UP' });

    const created = await a.call('POST', '/api/vault/setup', { password: PASSWORD });
    expect(created.statusCode).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    const { recoveryKey, status } = created.json<VaultRecoveryKeyResult>();
    expect(recoveryKey).toMatch(/^([0-9A-Z]{6}-){7}[0-9A-Z]{6}$/);
    expect(status.setUp).toBe(true);
    expect(status.unlockedUntil).not.toBeNull();
    expect((await a.call('POST', '/api/vault/setup', { password: PASSWORD })).json()).toMatchObject({ code: 'VAULT_ALREADY_SET_UP' });

    // Outra sessão começa trancada; destrancar numa não destranca a outra.
    expect((await b.call('GET', '/api/vault')).json<VaultStatus>().unlockedUntil).toBeNull();
    const wrong = await b.call('POST', '/api/vault/unlock', { password: 'errada errada errada' });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json()).toMatchObject({ code: 'VAULT_UNLOCK_FAILED' });
    expect((await b.call('POST', '/api/vault/unlock', { password: PASSWORD })).json<VaultStatus>().unlockedUntil).not.toBeNull();
    expect((await a.call('POST', '/api/vault/lock')).json<VaultStatus>().unlockedUntil).toBeNull();
    expect((await b.call('GET', '/api/vault')).json<VaultStatus>().unlockedUntil).not.toBeNull();

    // Trocar a senha tranca as outras sessões; a que trocou segue aberta.
    expect((await a.call('PUT', '/api/vault/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).json<VaultStatus>().unlockedUntil).not.toBeNull();
    expect((await b.call('GET', '/api/vault')).json<VaultStatus>().unlockedUntil).toBeNull();
    expect((await b.call('POST', '/api/vault/unlock', { password: PASSWORD })).json()).toMatchObject({ code: 'VAULT_UNLOCK_FAILED' });

    const rotated = (await a.call('PUT', '/api/vault/recovery-key', { password: NEW_PASSWORD })).json<VaultRecoveryKeyResult>();
    expect(rotated.recoveryKey).not.toBe(recoveryKey);
    expect((await b.call('POST', '/api/vault/recover', { recoveryKey, newPassword: PASSWORD })).json()).toMatchObject({ code: 'VAULT_RECOVERY_FAILED' });
    const recovered = await b.call('POST', '/api/vault/recover', { recoveryKey: rotated.recoveryKey, newPassword: PASSWORD });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json<VaultRecoveryKeyResult>().status.unlockedUntil).not.toBeNull();
    expect((await a.call('GET', '/api/vault')).json<VaultStatus>().unlockedUntil).toBeNull();

    // Sair da conta apaga a chave aberta naquela sessão, sem esperar o prazo.
    expect(await api.vault.requireDek(b.session.sessionId)).toBeInstanceOf(Buffer);
    expect((await b.call('POST', '/api/auth/logout')).statusCode).toBe(204);
    await expect(api.vault.requireDek(b.session.sessionId)).rejects.toMatchObject({ code: 'VAULT_LOCKED' });

    // Bloqueio: o acerto da recuperação zerou a contagem; quatro falhas seguidas ainda respondem "incorreta" e a quinta bloqueia todas as sessões, com Retry-After.
    const c = await client();
    for (let i = 0; i < 4; i += 1) expect((await c.call('POST', '/api/vault/unlock', { password: 'errada errada errada' })).json()).toMatchObject({ code: 'VAULT_UNLOCK_FAILED' });
    const fifth = await c.call('POST', '/api/vault/unlock', { password: 'errada errada errada' });
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json()).toMatchObject({ code: 'VAULT_BLOCKED' });
    expect(Number(fifth.headers['retry-after'])).toBeGreaterThan(800);
    expect((await a.call('POST', '/api/vault/unlock', { password: PASSWORD })).json()).toMatchObject({ code: 'VAULT_BLOCKED' });
    expect((await a.call('GET', '/api/vault')).json<VaultStatus>().blockedUntil).not.toBeNull();

    // Nenhum segredo nos logs nem na auditoria.
    const audit = (await api.pool.query<{ row: string }>("SELECT row_to_json(audit_log)::text AS row FROM audit_log WHERE action LIKE 'vault.%'")).rows.map((r) => r.row).join('\n');
    const logs = api.logs.join('\n');
    for (const secret of [PASSWORD, NEW_PASSWORD, recoveryKey, rotated.recoveryKey, recovered.json<VaultRecoveryKeyResult>().recoveryKey]) {
      expect(audit).not.toContain(secret);
      expect(logs).not.toContain(secret);
    }
    expect(audit).toContain('vault.unlock_failed');
  });
});
