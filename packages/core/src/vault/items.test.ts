// Prova dos itens do cofre (plano do cofre, passo 2) no banco de teste real, com o relógio controlado e a consulta de vazamento falsa: cofre trancado,
// segredos nunca em claro no banco, cada selo e o que o tira, aceite que cai e grupo que reabre, senhas anteriores, duplicata, idempotência, limite, filtros,
// gerador e o cliente do Have I Been Pwned (só o prefixo sai). A borda HTTP fica em `apps/api/src/vault.routes.test.ts`.
import { createHash } from 'node:crypto';
import type { VaultItemCreate } from '@aion/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createPool, type Pool } from '../db/pool';
import { DomainError } from '../errors';
import { createMigratedTestDatabase } from '../testing/migrate';
import { createHibpClient, type BreachChecker } from './breaches';
import { fitsSiteRuleAtMax, generatePassword } from './generator';
import { VaultItemService, maskUsername, parseItemUrl } from './items';
import { formatKasperskyTxt } from './kaspersky';
import { VaultService } from './service';

const ORIGIN = { ip: '203.0.113.91', userAgent: 'vault-items-test' };
const VAULT_PASSWORD = 'correto cavalo bateria grampo 42';
const MASTER = Buffer.alloc(32, 9);
const STRONG = 'k7Q!x2Mz9Wr#pL4v';

let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
let pool: Pool;
let clock = new Date('2026-12-17T12:00:00Z');
const now = () => clock;
/** Senhas que a consulta falsa dá como vazadas; `down` simula a consulta fora do ar. */
const leaked = new Set<string>(['vazada-senha-123!X']);
let down = false;
const breaches: BreachChecker = { count: async (password) => (down ? null : leaked.has(password) ? 42 : 0) };
let keys: VaultService;
let items: VaultItemService;

beforeAll(async () => {
  database = await createMigratedTestDatabase(inject('adminDatabaseUrl'));
  pool = createPool(database.url, { applicationName: 'vault-items-test' });
});
afterAll(async () => {
  await pool?.end();
  await database?.drop();
});
beforeEach(async () => {
  await pool.query('DELETE FROM vault_items');
  await pool.query('DELETE FROM vault_keys');
  await pool.query('UPDATE app_settings SET vault_breach_check = true');
  clock = new Date('2026-12-17T12:00:00Z');
  down = false;
  keys = new VaultService({ pool, now });
  items = new VaultItemService({ pool, keys, masterKey: MASTER, breaches, now });
  await keys.setup('s1', VAULT_PASSWORD, ORIGIN);
});

const login = (fields: Partial<VaultItemCreate> = {}): VaultItemCreate => ({ kind: 'login', name: 'Amazon', url: 'amazon.com.br', username: 'marco@exemplo.com', password: STRONG, ...fields });
const create = (input: VaultItemCreate, key?: string) => items.create('s1', input, ORIGIN, key);
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
};

describe('formatos', () => {
  it('mascara o usuário e aceita só endereço http ou https', () => {
    expect(maskUsername('marco@exemplo.com')).toBe('ma•••@exemplo.com');
    expect(maskUsername('12345-4')).toBe('12•••4');
    expect(maskUsername('ab')).toBe('a•••');
    expect(parseItemUrl('www.Amazon.com.br/conta')).toEqual({ url: 'www.Amazon.com.br/conta', host: 'amazon.com.br' });
    for (const url of ['javascript:alert(1)', 'ftp://x.com', 'https://user:pw@x.com', 'http://']) expect(() => parseItemUrl(url)).toThrow(DomainError);
  });

  it('gera senhas que respeitam as opções', () => {
    for (let i = 0; i < 50; i += 1) {
      const password = generatePassword({ mode: 'random', length: 16, sets: { upper: true, lower: true, digits: true, symbols: true }, symbols: '!#$', minDigits: 3, avoidSimilar: true, startWithLetter: true });
      expect(password).toHaveLength(16);
      expect(password).toMatch(/^[A-Za-z]/);
      expect(password).toMatch(/[A-Z]/);
      expect(password).toMatch(/[a-z]/);
      expect(password).toMatch(/[!#$]/);
      expect(password.replace(/\D/g, '').length).toBeGreaterThanOrEqual(3);
      expect(password).not.toMatch(/[l1IO0o|%]/);
    }
    expect(generatePassword({ mode: 'digits', length: 6, sets: { upper: true, lower: true, digits: true, symbols: true }, symbols: '', minDigits: 0, avoidSimilar: false, startWithLetter: false })).toMatch(/^\d{6}$/);
    expect(generatePassword({ mode: 'passphrase', length: 5, sets: { upper: true, lower: true, digits: true, symbols: true }, symbols: '', minDigits: 0, avoidSimilar: false, startWithLetter: false }).split('-')).toHaveLength(5);
    const none = { upper: false, lower: false, digits: false, symbols: false };
    expect(() => generatePassword({ mode: 'random', length: 16, sets: none, symbols: '', minDigits: 0, avoidSimilar: false, startWithLetter: false })).toThrow(DomainError);
    expect(() => generatePassword({ mode: 'random', length: 8, sets: { ...none, lower: true, digits: true }, symbols: '', minDigits: 9, avoidSimilar: false, startWithLetter: false })).toThrow(DomainError);
    const rule = { maxLength: 8, sets: { upper: false, lower: true, digits: true, symbols: false }, symbols: '' };
    expect(fitsSiteRuleAtMax('abcd1234', rule)).toBe(true);
    expect(fitsSiteRuleAtMax('abcd123', rule)).toBe(false);
    expect(fitsSiteRuleAtMax('abcd123!', rule)).toBe(false);
  });

  it('a consulta de vazamento só envia o prefixo do SHA-1 e conta pelo sufixo, com preenchimento', async () => {
    const hash = createHash('sha1').update('senha').digest('hex').toUpperCase();
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fake = (body: string, status = 200) =>
      (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), headers: init?.headers as Record<string, string> });
        return new Response(body, { status });
      }) as typeof fetch;
    const hit = createHibpClient({ baseUrl: 'https://hibp.test', fetchImpl: fake(`${'A'.repeat(35)}:0\r\n${hash.slice(5)}:9\r\n`) });
    expect(await hit.count('senha')).toBe(9);
    expect(calls[0]!.url).toBe(`https://hibp.test/range/${hash.slice(0, 5)}`);
    expect(calls[0]!.headers['add-padding']).toBe('true');
    expect(JSON.stringify(calls)).not.toContain(hash.slice(5));
    expect(await createHibpClient({ baseUrl: 'https://hibp.test', fetchImpl: fake(`${'B'.repeat(35)}:3\n`) }).count('senha')).toBe(0);
    expect(await createHibpClient({ baseUrl: 'https://hibp.test', fetchImpl: fake('', 503) }).count('senha')).toBeNull();
    expect(await createHibpClient({ baseUrl: 'https://hibp.test', fetchImpl: fake('<html>') }).count('senha')).toBeNull();
    const throwing = (async () => {
      throw new Error('rede');
    }) as unknown as typeof fetch;
    expect(await createHibpClient({ baseUrl: 'https://hibp.test', fetchImpl: throwing }).count('senha')).toBeNull();
  });
});

describe('VaultItemService', () => {
  it('trancado não cria, não muda segredo, não exclui nem revela; nome e aceite mudam trancado', async () => {
    const { item } = await create(login());
    keys.forgetSession('s1');
    expect(await codeOf(create(login({ name: 'Outro' })))).toBe('VAULT_LOCKED');
    expect(await codeOf(items.update('s1', item.id, { expectedVersion: 1, password: 'x' }, ORIGIN))).toBe('VAULT_LOCKED');
    expect(await codeOf(items.reveal('s1', item.id, { target: 'password', purpose: 'show' }, ORIGIN))).toBe('VAULT_LOCKED');
    expect(await codeOf(items.delete('s1', item.id, 1, ORIGIN))).toBe('VAULT_LOCKED');
    const renamed = await items.update('s1', item.id, { expectedVersion: 1, name: 'Amazon BR', rotationMonths: 6 }, ORIGIN);
    expect(renamed.item).toMatchObject({ name: 'Amazon BR', rotationMonths: 6, version: 2 });
    expect((await pool.query('SELECT count(*)::int AS n FROM vault_items')).rows[0]).toEqual({ n: 1 });
  });

  it('grava senha, nota, usuário e campos secretos só cifrados, e revela cada um', async () => {
    const { item } = await create(
      login({ fields: [{ label: 'Rede', secret: false, value: 'Casa-5G' }, { label: 'PIN do cartão', secret: true, value: '9931' }] }),
    );
    const note = (await create({ kind: 'note', name: 'Cofre físico', note: 'combinação 12-34-56' })).item;
    const raw = (await pool.query<{ row: string }>('SELECT row_to_json(vault_items)::text AS row FROM vault_items')).rows.map((r) => r.row).join('\n');
    for (const secret of [STRONG, 'marco@exemplo.com', '9931', 'combinação 12-34-56']) expect(raw).not.toContain(secret);
    expect(raw).toContain('Casa-5G');
    expect(item).toMatchObject({ usernameMasked: 'ma•••@exemplo.com', host: 'amazon.com.br', status: 'strong', hasPassword: true });
    expect(item.fields).toEqual([expect.objectContaining({ label: 'Rede', secret: false, value: 'Casa-5G' }), expect.objectContaining({ label: 'PIN do cartão', secret: true, value: null })]);
    expect(note.status).toBeNull();

    const reveal = (target: 'password' | 'username' | 'note' | 'field', id = item.id, fieldId?: string) => items.reveal('s1', id, { target, fieldId, purpose: 'show' }, ORIGIN);
    expect(await reveal('password')).toBe(STRONG);
    expect(await reveal('username')).toBe('marco@exemplo.com');
    expect(await reveal('field', item.id, item.fields[1]!.id)).toBe('9931');
    expect(await reveal('note', note.id)).toBe('combinação 12-34-56');
    expect(await codeOf(reveal('note'))).toBe('VAULT_ITEM_NOT_FOUND');
    const audit = (await pool.query<{ row: string }>("SELECT row_to_json(audit_log)::text AS row FROM audit_log WHERE action LIKE 'vault.%'")).rows.map((r) => r.row).join('\n');
    for (const secret of [STRONG, 'marco@exemplo.com', '9931', 'Amazon', 'amazon.com.br']) expect(audit).not.toContain(secret);
  });

  it('valida o tipo: endereço e usuário só no login, PIN só números, nota com texto', async () => {
    expect(await codeOf(create({ kind: 'password', name: 'Wi-Fi', url: 'x.com', password: STRONG }))).toBe('VALIDATION_FAILED');
    expect(await codeOf(create({ kind: 'pin', name: 'Cartão', password: '12a4' }))).toBe('VALIDATION_FAILED');
    expect(await codeOf(create({ kind: 'note', name: 'Nota', note: '   ' }))).toBe('VALIDATION_FAILED');
    expect(await codeOf(create(login({ password: '' })))).toBe('VALIDATION_FAILED');
    const pin = (await create({ kind: 'pin', name: 'Cartão', password: '4321' })).item;
    expect(pin).toMatchObject({ strength: null, status: 'strong' });
  });

  it('selos: fraca e razoável, aceite que cai quando a senha muda, e o aceite automático pela regra do site', async () => {
    const weak = (await create(login({ name: 'Loja', url: 'loja.com', password: 'senha123' }))).item;
    expect(weak.status).toBe('weak');
    const accepted = await items.accept(weak.id, { accept: true, group: false }, ORIGIN);
    expect(accepted).toMatchObject({ status: 'accepted', accepted: { active: true, auto: false } });
    const changed = (await items.update('s1', weak.id, { expectedVersion: accepted.version, password: 'senha1234' }, ORIGIN)).item;
    expect(changed.status).toBe('weak');
    expect(changed.accepted.active).toBe(false);

    const rule = { maxLength: 6, sets: { upper: false, lower: false, digits: true, symbols: false }, symbols: '' };
    const auto = (await create({ kind: 'password', name: 'Portal antigo', password: '804215', siteRule: rule })).item;
    expect(auto).toMatchObject({ status: 'accepted', accepted: { active: true, auto: true } });
    const short = (await create({ kind: 'password', name: 'Portal antigo 2', password: '80421', siteRule: rule })).item;
    expect(short.status).toBe('weak');
  });

  it('reutilizada: o grupo aceito fica Aceita até entrar outro item com a mesma senha', async () => {
    const a = (await create(login({ name: 'A', url: 'a.com' }))).item;
    const b = await create(login({ name: 'B', url: 'b.com' }));
    expect(b.warnings.reusedWith).toBe(1);
    expect(b.item.status).toBe('reused');
    expect((await items.get(a.id)).status).toBe('reused');
    expect((await items.list({ status: 'reused' })).items.map((item) => item.reuse!.groupKey)).toEqual([a.reuse?.groupKey ?? b.item.reuse!.groupKey, b.item.reuse!.groupKey]);

    await items.accept(a.id, { accept: true, group: true }, ORIGIN);
    expect((await items.get(a.id)).status).toBe('accepted');
    expect((await items.get(b.item.id)).status).toBe('accepted');
    const c = (await create(login({ name: 'C', url: 'c.com' }))).item;
    for (const id of [a.id, b.item.id, c.id]) expect((await items.get(id)).status).toBe('reused');
    expect((await items.check('s1', { kind: 'login', password: STRONG })).warnings.reusedWith).toBe(3);
  });

  it('vazada: "ciente" não tira o selo; a consulta fora do ar deixa sem conferir; o ajuste desligado não consulta', async () => {
    const item = (await create(login({ password: 'vazada-senha-123!X' }))).item;
    expect(item).toMatchObject({ status: 'leaked', breach: { count: 42 } });
    const acked = await items.acknowledgeBreach(item.id, ORIGIN);
    expect(acked.status).toBe('leaked');
    expect(acked.breach.ackAt).not.toBeNull();
    const fixed = (await items.update('s1', item.id, { expectedVersion: acked.version, password: STRONG }, ORIGIN)).item;
    expect(fixed).toMatchObject({ status: 'strong', breach: { count: 0, ackAt: null } });

    down = true;
    const unchecked = (await create(login({ name: 'Sem conferir', url: 'x.com', password: 'vazada-senha-123!X' }))).item;
    expect(unchecked).toMatchObject({ status: 'strong', breach: { count: null, checkedAt: null } });
    down = false;
    await pool.query('UPDATE app_settings SET vault_breach_check = false');
    expect((await create(login({ name: 'Desligado', url: 'y.com', password: 'vazada-senha-123!X' }))).item.breach.count).toBeNull();
  });

  it('hora de trocar: troca recorrente vencida, e trocar a senha recomeça o prazo', async () => {
    const item = (await create(login({ rotationMonths: 3 }))).item;
    expect(item.rotationDueAt).toBe('2027-03-17T12:00:00.000Z');
    clock = new Date('2027-03-17T12:00:00Z');
    expect((await items.get(item.id)).status).toBe('rotate');
    await keys.unlock('s1', VAULT_PASSWORD, ORIGIN);
    const changed = (await items.update('s1', item.id, { expectedVersion: 1, password: 'Nova!senha#forte9Q' }, ORIGIN)).item;
    expect(changed).toMatchObject({ status: 'strong', rotationDueAt: '2027-06-17T12:00:00.000Z' });
  });

  it('guarda até 10 senhas anteriores e revela a anterior', async () => {
    let item = (await create(login())).item;
    for (let i = 1; i <= 12; i += 1) {
      clock = new Date(clock.getTime() + 60_000);
      item = (await items.update('s1', item.id, { expectedVersion: item.version, password: `${STRONG}-${i}` }, ORIGIN)).item;
    }
    expect(item.previousPasswords).toHaveLength(10);
    expect(await items.reveal('s1', item.id, { target: 'password', versionId: item.previousPasswords[0]!.id, purpose: 'copy' }, ORIGIN)).toBe(`${STRONG}-11`);
    expect(await items.reveal('s1', item.id, { target: 'password', versionId: item.previousPasswords[9]!.id, purpose: 'copy' }, ORIGIN)).toBe(`${STRONG}-2`);
    const other = (await create(login({ name: 'Outro', url: 'o.com', password: 'Outra!Senha#Forte7' }))).item;
    expect(await codeOf(items.reveal('s1', other.id, { target: 'password', versionId: item.previousPasswords[0]!.id, purpose: 'show' }, ORIGIN))).toBe('VAULT_ITEM_NOT_FOUND');
  });

  it('edição com versão antiga é conflito; campos mantêm o valor secreto sem reenviar', async () => {
    const { item } = await create(login({ fields: [{ label: 'Token', secret: true, value: 'abc-123' }] }));
    const edited = (await items.update('s1', item.id, { expectedVersion: 1, fields: [{ id: item.fields[0]!.id, label: 'Token do app', secret: true }, { label: 'Agência', secret: false, value: '0001' }] }, ORIGIN)).item;
    expect(edited.fields.map((field) => [field.label, field.value])).toEqual([['Token do app', null], ['Agência', '0001']]);
    expect(await items.reveal('s1', item.id, { target: 'field', fieldId: item.fields[0]!.id, purpose: 'show' }, ORIGIN)).toBe('abc-123');
    expect(await codeOf(items.update('s1', item.id, { expectedVersion: 1, name: 'Velho' }, ORIGIN))).toBe('VAULT_CONFLICT');
    expect(await codeOf(items.update('s1', item.id, { expectedVersion: 2, fields: [{ label: 'Novo', secret: true }] }, ORIGIN))).toBe('VALIDATION_FAILED');
    expect(await codeOf(items.delete('s1', item.id, 1, ORIGIN))).toBe('VAULT_CONFLICT');
    await items.delete('s1', item.id, 2, ORIGIN);
    expect(await codeOf(items.get(item.id))).toBe('VAULT_ITEM_NOT_FOUND');
  });

  it('duplicata é aviso: mesmo endereço e usuário (sem diferenciar caixa), sem impedir salvar', async () => {
    const first = (await create(login())).item;
    const second = await create(login({ name: 'Amazon 2', url: 'https://www.amazon.com.br/login', username: 'Marco@Exemplo.com', password: 'Outra!Senha#Forte7' }));
    expect(second.warnings.duplicates).toEqual([{ id: first.id, name: 'Amazon' }]);
    expect((await items.check('s1', { kind: 'login', url: 'amazon.com.br', username: 'marco@exemplo.com' })).warnings.duplicates).toHaveLength(2);
    expect((await items.check('s1', { kind: 'login', url: 'amazon.com.br', username: 'outro@exemplo.com' })).warnings.duplicates).toHaveLength(0);
  });

  it('Idempotency-Key devolve o mesmo item, inclusive em criações simultâneas', async () => {
    const key = '6f1c2a54-7a3e-4c55-9a9e-0b7e2f6d8c11';
    const results = await Promise.all([create(login(), key), create(login(), key)]);
    expect(results[0].item.id).toBe(results[1].item.id);
    expect((await pool.query('SELECT count(*)::int AS n FROM vault_items')).rows[0]).toEqual({ n: 1 });
  });

  it('recusa o item 2.001', async () => {
    await pool.query(
      `INSERT INTO vault_items (kind, name, secret_sealed, created_by) SELECT 'note', 'n' || g, 'x', 'owner' FROM generate_series(1, 2000) g`,
    );
    expect(await codeOf(create(login()))).toBe('VAULT_LIMIT_REACHED');
  });

  it('filtros por tipo e situação se combinam, com contagem e busca sem acento', async () => {
    await create(login({ name: 'Crédito Banco', url: 'banco.com' }));
    await create(login({ name: 'Loja', url: 'loja.com', password: 'senha123' }));
    await create({ kind: 'password', name: 'Wi-Fi', password: 'senha123' });
    await create({ kind: 'note', name: 'Nota', note: 'texto' });
    const all = await items.list();
    expect(all.counts).toMatchObject({ total: 4, kind: { login: 2, password: 1, note: 1, pin: 0 } });
    const weakLogins = await items.list({ kind: 'login', status: 'reused' });
    expect(weakLogins.items.map((item) => item.name)).toEqual(['Loja']);
    expect(weakLogins.counts.kind).toMatchObject({ login: 1, password: 1 });
    expect(weakLogins.counts.status).toMatchObject({ reused: 1, strong: 1 });
    expect((await items.list({ q: 'credito' })).items.map((item) => item.name)).toEqual(['Crédito Banco']);
  });

  it('exportar (V19): cofre destrancado e a senha de novo; senha errada conta no bloqueio; o arquivo leva os segredos e a auditoria só a contagem', async () => {
    await create(login({ label: 'Pessoal', fields: [{ label: 'Pergunta', secret: true, value: 'segredo-do-campo' }, { label: 'Loja', secret: false, value: 'Brasil' }] }));
    await create({ kind: 'pin', name: 'Cartão', password: '4321' });
    await create({ kind: 'note', name: 'Códigos', note: 'nota-secreta' });

    // Senha errada: nada sai, e a tentativa conta no bloqueio global.
    expect(await codeOf(items.exportKaspersky('s1', 'senha errada', ORIGIN))).toBe('VAULT_UNLOCK_FAILED');
    expect((await pool.query<{ failed_attempts: number }>('SELECT failed_attempts FROM vault_keys')).rows[0]!.failed_attempts).toBe(1);
    // Outra sessão, com o cofre trancado nela, não exporta mesmo com a senha certa.
    expect(await codeOf(items.exportKaspersky('s2', VAULT_PASSWORD, ORIGIN))).toBe('VAULT_LOCKED');

    const { text, counts } = await items.exportKaspersky('s1', VAULT_PASSWORD, ORIGIN);
    expect(counts).toEqual({ login: 1, password: 0, pin: 1, note: 1 });
    expect(text).toContain('Website name: Amazon\r\nWebsite URL: amazon.com.br\r\nLogin name: Pessoal\r\nLogin: marco@exemplo.com\r\nPassword: ' + STRONG + '\r\nComment: Pergunta: segredo-do-campo\r\nLoja: Brasil');
    expect(text).toContain('Application: Cartão\r\nLogin name: \r\nLogin: \r\nPassword: 4321\r\nComment: Tipo: PIN');
    expect(text).toContain('Name: Códigos\r\nText: nota-secreta');
    expect((await pool.query<{ failed_attempts: number }>('SELECT failed_attempts FROM vault_keys')).rows[0]!.failed_attempts).toBe(0);

    const audit = (await pool.query<{ action: string; details: Record<string, unknown> }>("SELECT action, details FROM audit_log WHERE action LIKE 'vault.export%' ORDER BY id")).rows;
    expect(audit).toEqual([
      { action: 'vault.export_confirmed', details: {} },
      { action: 'vault.exported', details: { format: 'kaspersky_txt', total: 3, login: 1, password: 0, pin: 1, note: 1 } },
    ]);
    const everything = JSON.stringify((await pool.query('SELECT * FROM audit_log')).rows);
    for (const secret of [STRONG, '4321', 'nota-secreta', 'segredo-do-campo', 'marco@exemplo.com', 'Amazon']) expect(everything).not.toContain(secret);
  });

  it('importar (V20): prévia sem gravar, duplicatas de fora por padrão, ida e volta da exportação, idempotência, vazamento item a item e auditoria só com a contagem', async () => {
    await create(login({ name: 'Amazon', url: 'amazon.com.br', username: 'marco@exemplo.com' }));
    const file = formatKasperskyTxt([
      { kind: 'login', name: 'Amazon de novo', url: 'https://www.amazon.com.br/', label: null, username: 'marco@exemplo.com', password: 'Outra#Senha-91', note: null, fields: [] },
      { kind: 'login', name: 'Loja', url: 'https://loja.exemplo.com', label: null, username: 'cliente', password: 'vazada-senha-123!X', note: null, fields: [{ label: 'Pergunta', value: 'azul' }] },
      { kind: 'login', name: 'Loja repetida', url: 'loja.exemplo.com', label: null, username: 'cliente', password: 'Rep3tida!Loja', note: null, fields: [] },
      { kind: 'login', name: 'Endereço ruim', url: 'ftp://arquivos.exemplo.com', label: null, username: 'u', password: 'Ftp#Senha-2024', note: null, fields: [] },
      { kind: 'pin', name: 'Cartão', url: null, label: null, username: null, password: '4321', note: null, fields: [] },
      { kind: 'note', name: 'Códigos', url: null, label: null, username: null, password: null, note: 'abc-123', fields: [] },
    ]) + 'Websites\r\n\r\nWebsite name: Sem senha\r\nWebsite URL: https://x.exemplo.com\r\nLogin name: \r\nLogin: u\r\nPassword: \r\nComment: \r\n\r\n---\r\n\r\n';

    const preview = await items.previewImport('s1', file);
    expect(preview).toEqual({
      total: 6,
      counts: { websites: 1, applications: 1, password: 0, pin: 1, note: 1 },
      duplicates: [
        { index: 0, name: 'Amazon de novo', host: 'amazon.com.br', username: 'ma•••@exemplo.com', of: 'vault' },
        { index: 2, name: 'Loja repetida', host: 'loja.exemplo.com', username: 'cl•••e', of: 'file' },
      ],
      skipped: { noPassword: 1, empty: 0, tooLong: 0 },
      room: 1999,
    });
    expect((await items.list()).counts.total).toBe(1);
    // Trancado nesta sessão: nada de prévia nem importação.
    expect(await codeOf(items.previewImport('s2', file))).toBe('VAULT_LOCKED');
    expect(await codeOf(items.importKaspersky('s2', { text: file, includeDuplicates: [] }, ORIGIN))).toBe('VAULT_LOCKED');
    expect(await codeOf(items.previewImport('s1', 'nome,usuario,senha'))).toBe('VALIDATION_FAILED');

    const key = '7d0f3c1e-5a2b-4c8d-9e6f-1a2b3c4d5e6f';
    const result = await items.importKaspersky('s1', { text: file, includeDuplicates: [2] }, ORIGIN, key);
    expect(result).toEqual({ created: 5, counts: { websites: 2, applications: 1, password: 0, pin: 1, note: 1 } });
    const all = (await items.list()).items;
    expect(all.map((item) => item.name).sort()).toEqual(['Amazon', 'Cartão', 'Códigos', 'Endereço ruim', 'Loja', 'Loja repetida']);
    const loja = all.find((item) => item.name === 'Loja')!;
    expect(loja).toMatchObject({ kind: 'login', host: 'loja.exemplo.com', status: 'leaked', fields: [{ label: 'Pergunta', secret: true, value: null }] });
    expect(await items.reveal('s1', loja.id, { target: 'password', purpose: 'show' }, ORIGIN)).toBe('vazada-senha-123!X');
    // Endereço que o cofre não aceita: login sem endereço, com o texto original num campo não secreto.
    expect(all.find((item) => item.name === 'Endereço ruim')).toMatchObject({ url: null, fields: [{ label: 'Endereço', secret: false, value: 'ftp://arquivos.exemplo.com' }] });

    // A mesma chave de novo (rede caiu, clique duplo) não duplica nada.
    expect(await items.importKaspersky('s1', { text: file, includeDuplicates: [2] }, ORIGIN, key)).toMatchObject({ created: 5 });
    expect((await items.list()).counts.total).toBe(6);

    const audit = (await pool.query<{ details: Record<string, unknown> }>("SELECT details FROM audit_log WHERE action = 'vault.imported'")).rows;
    expect(audit).toEqual([{ details: { format: 'kaspersky_txt', created: 5, websites: 2, applications: 1, password: 0, pin: 1, note: 1 } }]);
    const everything = JSON.stringify((await pool.query('SELECT * FROM audit_log')).rows);
    for (const secret of ['vazada-senha-123!X', 'Rep3tida!Loja', '4321', 'abc-123', 'cliente', 'loja.exemplo.com', 'Pergunta']) expect(everything).not.toContain(secret);
  });

  it('importar sem vaga recusa a importação inteira, sem gravar nada', async () => {
    await pool.query(`INSERT INTO vault_items (kind, name, secret_sealed, created_by) SELECT 'note', 'n' || g, 'x', 'owner' FROM generate_series(1, 1999) g`);
    const file = formatKasperskyTxt([
      { kind: 'note', name: 'A', url: null, label: null, username: null, password: null, note: 'a', fields: [] },
      { kind: 'note', name: 'B', url: null, label: null, username: null, password: null, note: 'b', fields: [] },
    ]);
    expect((await items.previewImport('s1', file)).room).toBe(1);
    expect(await codeOf(items.importKaspersky('s1', { text: file, includeDuplicates: [] }, ORIGIN))).toBe('VAULT_LIMIT_REACHED');
    expect((await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM vault_items')).rows[0]!.n).toBe(1999);
  });
});

