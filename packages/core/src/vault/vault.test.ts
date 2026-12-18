// Prova da chave do cofre (plano do cofre, passo 1) no banco de teste real, com o relógio controlado: prazo de destrancar renovado pelo uso, bloqueio global
// que resiste a outra sessão, a outra instância (reinício da API) e a tentativas simultâneas, troca de senha e recuperação sem trocar a chave do cofre,
// formato da chave de recuperação e o medidor de força. As provas da borda HTTP (sessão, CSRF, limites, auditoria e logs sem segredo) ficam em
// `apps/api/src/vault.routes.test.ts`.
import { inject } from 'vitest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, type Pool } from '../db/pool';
import { DomainError } from '../errors';
import { createMigratedTestDatabase } from '../testing/migrate';
import { deriveKek, formatRecoveryKey, newKdfParams, parseRecoveryKey } from './keys';
import { VaultService } from './service';
import { measurePassword } from './strength';

const ORIGIN = { ip: '203.0.113.90', userAgent: 'vault-test' };
const PASSWORD = 'correto cavalo bateria grampo 42';
const NEW_PASSWORD = 'outra frase longa de cofre 7781';

let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
let pool: Pool;
let clock = new Date('2026-12-17T12:00:00Z');
const now = () => clock;
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));

beforeAll(async () => {
  database = await createMigratedTestDatabase(inject('adminDatabaseUrl'));
  pool = createPool(database.url, { applicationName: 'vault-test' });
});
afterAll(async () => {
  await pool?.end();
  await database?.drop();
});

const reset = async () => {
  await pool.query('DELETE FROM vault_keys');
  await pool.query("DELETE FROM audit_log WHERE action LIKE 'vault.%'");
  await pool.query('UPDATE app_settings SET vault_lock_minutes = 5');
};
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
};

describe('chave de recuperação e medidor', () => {
  it('formata em 8 grupos de 6 e lê como o dono digita, recusando tamanho ou caractere errado', () => {
    const bytes = Buffer.from(Array.from({ length: 30 }, (_, i) => (i * 37 + 11) & 255));
    const text = formatRecoveryKey(bytes);
    expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{6}-){7}[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(parseRecoveryKey(text)).toEqual(bytes);
    expect(parseRecoveryKey(` ${text.toLowerCase().replace(/-/g, ' ')} `)).toEqual(bytes);
    expect(parseRecoveryKey(text.replace(/0/g, 'O').replace(/1/g, 'l'))).toEqual(bytes);
    expect(parseRecoveryKey(text.slice(0, -1))).toBeNull();
    expect(parseRecoveryKey(`${text.slice(0, -1)}U`)).toBeNull();
  });

  it('dá Fraca, Razoável e Forte pela nota, e pesa as entradas extras', () => {
    expect(measurePassword('123456').label).toBe('weak');
    expect(measurePassword('senha123').label).toBe('weak');
    expect(measurePassword(PASSWORD).label).toBe('strong');
    expect(measurePassword('k7Q!x2Mz9Wr#').label).toBe('strong');
    expect(measurePassword('amazonmarco2026', ['amazon', 'marco']).score).toBeLessThan(measurePassword('amazonmarco2026').score);
  });

  // Medido em 2026-12-17 nesta máquina: 171 ms. O teto folgado só pega uma regressão grosseira (parâmetro errado), não mede desempenho.
  it('deriva com 64 MiB e 3 passes num tempo aceitável', async () => {
    const started = performance.now();
    await deriveKek(PASSWORD, newKdfParams());
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(5_000);
  });
});

describe('VaultService', () => {
  it('cria, recusa a senha fraca e a segunda criação, inclusive simultânea', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    expect(await codeOf(vault.unlock('s1', PASSWORD, ORIGIN))).toBe('VAULT_NOT_SET_UP');
    expect(await codeOf(vault.setup('s1', 'curta1!', ORIGIN))).toBe('VAULT_PASSWORD_WEAK');
    expect(await codeOf(vault.setup('s1', 'senhasenha123', ORIGIN))).toBe('VAULT_PASSWORD_WEAK');
    expect((await pool.query('SELECT count(*)::int AS n FROM vault_keys')).rows[0]).toEqual({ n: 0 });

    const results = await Promise.allSettled([vault.setup('s1', PASSWORD, ORIGIN), vault.setup('s2', NEW_PASSWORD, ORIGIN)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect((refused.reason as DomainError).code).toBe('VAULT_ALREADY_SET_UP');
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'vault.setup'")).rows[0]).toEqual({ n: 1 });
  });

  it('destranca por sessão, renova pelo uso, vence no prazo e tranca', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    const created = await vault.setup('s1', PASSWORD, ORIGIN);
    expect(created.status.unlockedUntil).toBe(new Date(clock.getTime() + 5 * 60_000).toISOString());
    const dek = Buffer.from(await vault.requireDek('s1'));
    expect(await codeOf(vault.requireDek('s2'))).toBe('VAULT_LOCKED');

    advance(4 * 60_000);
    await vault.requireDek('s1');
    advance(4 * 60_000);
    expect(Buffer.from(await vault.requireDek('s1'))).toEqual(dek);
    advance(5 * 60_000);
    expect(await codeOf(vault.requireDek('s1'))).toBe('VAULT_LOCKED');

    await vault.unlock('s1', PASSWORD, ORIGIN);
    expect(Buffer.from(await vault.requireDek('s1'))).toEqual(dek);
    expect((await vault.lock('s1', ORIGIN)).unlockedUntil).toBeNull();
    expect(await codeOf(vault.requireDek('s1'))).toBe('VAULT_LOCKED');
    await vault.unlock('s1', PASSWORD, ORIGIN);
    expect(vault.forgetSession('s1')).toBe(true);
    expect(await codeOf(vault.requireDek('s1'))).toBe('VAULT_LOCKED');
  });

  it('bloqueia o cofre inteiro na quinta falha seguida, para outra sessão e outra instância, e recomeça a contagem depois de 15 minutos', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    await vault.setup('s1', PASSWORD, ORIGIN);
    for (let i = 0; i < 4; i += 1) expect(await codeOf(vault.unlock('s2', 'errada errada errada', ORIGIN))).toBe('VAULT_UNLOCK_FAILED');
    expect(await codeOf(vault.unlock('s3', 'errada errada errada', ORIGIN))).toBe('VAULT_BLOCKED');

    const restarted = new VaultService({ pool, now });
    expect(await codeOf(restarted.unlock('s4', PASSWORD, ORIGIN))).toBe('VAULT_BLOCKED');
    expect(await codeOf(restarted.recover('s4', 'X'.repeat(48), NEW_PASSWORD, ORIGIN))).toBe('VAULT_BLOCKED');
    expect((await restarted.status('s4')).blockedUntil).toBe(new Date(clock.getTime() + 15 * 60_000).toISOString());

    advance(15 * 60_000);
    expect(await codeOf(restarted.unlock('s4', 'errada errada errada', ORIGIN))).toBe('VAULT_UNLOCK_FAILED');
    expect((await pool.query('SELECT failed_attempts, blocked_until FROM vault_keys')).rows[0]).toEqual({ failed_attempts: 1, blocked_until: null });
    await restarted.unlock('s4', PASSWORD, ORIGIN);
    expect((await pool.query('SELECT failed_attempts FROM vault_keys')).rows[0]).toEqual({ failed_attempts: 0 });
  });

  it('conta todas as tentativas simultâneas: nenhuma passa da quinta', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    await vault.setup('s1', PASSWORD, ORIGIN);
    const codes = await Promise.all(Array.from({ length: 8 }, (_, i) => codeOf(new VaultService({ pool, now }).unlock(`p${i}`, 'errada errada errada', ORIGIN))));
    expect(codes.filter((code) => code === 'VAULT_UNLOCK_FAILED')).toHaveLength(4);
    expect(codes.filter((code) => code === 'VAULT_BLOCKED')).toHaveLength(4);
    expect((await pool.query('SELECT failed_attempts FROM vault_keys')).rows[0]).toEqual({ failed_attempts: 5 });
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'vault.unlock_failed'")).rows[0]).toEqual({ n: 5 });
  });

  it('troca a senha sem trocar a chave do cofre e tranca as outras sessões', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    await vault.setup('s1', PASSWORD, ORIGIN);
    const dek = Buffer.from(await vault.requireDek('s1'));
    await vault.unlock('s2', PASSWORD, ORIGIN);

    expect(await codeOf(vault.changePassword('s1', 'errada errada errada', NEW_PASSWORD, ORIGIN))).toBe('VAULT_UNLOCK_FAILED');
    expect(await codeOf(vault.changePassword('s1', PASSWORD, 'fraca', ORIGIN))).toBe('VAULT_PASSWORD_WEAK');
    await vault.changePassword('s1', PASSWORD, NEW_PASSWORD, ORIGIN);
    expect(Buffer.from(await vault.requireDek('s1'))).toEqual(dek);
    expect(await codeOf(vault.requireDek('s2'))).toBe('VAULT_LOCKED');
    expect(await codeOf(vault.unlock('s2', PASSWORD, ORIGIN))).toBe('VAULT_UNLOCK_FAILED');
    await vault.unlock('s2', NEW_PASSWORD, ORIGIN);
    expect(Buffer.from(await vault.requireDek('s2'))).toEqual(dek);
  });

  it('recupera com a chave, cria outra chave e outra senha, e a chave antiga deixa de valer', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    const { recoveryKey } = await vault.setup('s1', PASSWORD, ORIGIN);
    const dek = Buffer.from(await vault.requireDek('s1'));
    vault.forgetSession('s1');

    expect(await codeOf(vault.recover('s2', formatRecoveryKey(Buffer.alloc(30, 7)), NEW_PASSWORD, ORIGIN))).toBe('VAULT_RECOVERY_FAILED');
    expect(await codeOf(vault.recover('s2', recoveryKey, 'fraca', ORIGIN))).toBe('VAULT_PASSWORD_WEAK');
    const recovered = await vault.recover('s2', recoveryKey.toLowerCase(), NEW_PASSWORD, ORIGIN);
    expect(recovered.recoveryKey).not.toBe(recoveryKey);
    expect(Buffer.from(await vault.requireDek('s2'))).toEqual(dek);
    expect(await codeOf(vault.recover('s3', recoveryKey, NEW_PASSWORD, ORIGIN))).toBe('VAULT_RECOVERY_FAILED');
    expect(await codeOf(vault.unlock('s3', PASSWORD, ORIGIN))).toBe('VAULT_UNLOCK_FAILED');
    await vault.unlock('s3', NEW_PASSWORD, ORIGIN);

    const rotated = await vault.newRecoveryKey('s3', NEW_PASSWORD, ORIGIN);
    expect(await codeOf(vault.recover('s4', recovered.recoveryKey, PASSWORD, ORIGIN))).toBe('VAULT_RECOVERY_FAILED');
    await vault.recover('s4', rotated.recoveryKey, PASSWORD, ORIGIN);
    expect(Buffer.from(await vault.requireDek('s4'))).toEqual(dek);
  });

  it('ajustes: o prazo novo vale já para as sessões abertas', async () => {
    await reset();
    const vault = new VaultService({ pool, now });
    await vault.setup('s1', PASSWORD, ORIGIN);
    const status = await vault.updateSettings('s1', { lockMinutes: 1, hideSeconds: 30, clipboardSeconds: null, breachCheck: false }, ORIGIN);
    expect(status.settings).toEqual({ lockMinutes: 1, hideSeconds: 30, clipboardSeconds: null, breachCheck: false });
    expect(status.unlockedUntil).toBe(new Date(clock.getTime() + 60_000).toISOString());
    advance(61_000);
    expect(await codeOf(vault.requireDek('s1'))).toBe('VAULT_LOCKED');
  });

  it('a auditoria não leva senha nem chave de recuperação', async () => {
    const rows = (await pool.query<{ row: string }>("SELECT row_to_json(audit_log)::text AS row FROM audit_log WHERE action LIKE 'vault.%'")).rows.map((r) => r.row).join('\n');
    const key = (await pool.query<{ dek_by_recovery: string }>('SELECT dek_by_recovery FROM vault_keys')).rows[0]!.dek_by_recovery;
    expect(rows.length).toBeGreaterThan(0);
    for (const secret of [PASSWORD, NEW_PASSWORD, key]) expect(rows).not.toContain(secret);
  });
});
