// Chave do cofre (plano do cofre, passo 1): criar, destrancar, trancar, trocar a senha, recuperar, gerar outra chave de recuperação, ajustes e o bloqueio.
//
// Responsabilidades:
// - A DEK aberta vive SÓ na memória deste processo, por sessão do Aion (`unlocked`), até `lockMinutes` sem uso. Trancar, vencer o prazo, sair da conta
//   (`forgetSession`) ou reiniciar a API a apagam. Trocar a senha ou recuperar trancam todas as sessões; a que fez a troca segue destrancada.
// - `requireDek(sessionId)` é a porta dos passos seguintes (itens, revelar): devolve a DEK e renova o prazo, ou lança `VAULT_LOCKED` (423).
// - Bloqueio GLOBAL no banco (`vault_keys.failed_attempts` e `blocked_until`), para não zerar abrindo outra sessão nem reiniciando a API. Cada tentativa com
//   senha ou chave de recuperação é RESERVADA antes da derivação, por um `UPDATE` atômico que só passa com o cofre fora do bloqueio: pedidos simultâneos
//   contam todos, e a quinta reserva já grava o bloqueio. O acerto zera a contagem e tira o bloqueio; a falha deixa a reserva contada.
// - Uma derivação Argon2id por vez neste processo (`derivations`): cada uma aloca 64 MiB.
//
// Auditoria `vault.*` sem senha, chave, DEK nem nome de item; só o resultado e, na falha, quantas tentativas faltam.
import {
  VAULT_BLOCK_MINUTES,
  VAULT_MAX_FAILED_ATTEMPTS,
  VAULT_PASSWORD_MIN_CHARS,
  vaultSettingsSchema,
  type VaultRecoveryKeyResult,
  type VaultSettings,
  type VaultStatus,
} from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { withTransaction, type Pool } from '../db/pool';
import { DomainError } from '../errors';
import {
  deriveKek,
  newDek,
  newKdfParams,
  newRecoveryKey,
  parseKdfParams,
  parseRecoveryKey,
  unwrap,
  wrapWithPassword,
  wrapWithRecovery,
  type KdfParams,
} from './keys';
import { measurePassword } from './strength';

export interface VaultServiceOptions {
  pool: Pool;
  now?: () => Date;
}

interface KeyRow {
  kdf: unknown;
  dek_by_password: string;
  dek_by_recovery: string;
  blocked_until: Date | null;
  recovery_created_at: Date;
}

interface Unlocked {
  dek: Buffer;
  expiresAt: number;
}

const DEFAULT_SETTINGS: VaultSettings = { lockMinutes: 5, hideSeconds: 60, clipboardSeconds: 30, breachCheck: true };

export class VaultService {
  private readonly pool: Pool;
  private readonly now: () => Date;
  private readonly unlocked = new Map<string, Unlocked>();
  private derivations: Promise<unknown> = Promise.resolve();

  constructor(options: VaultServiceOptions) {
    this.pool = options.pool;
    this.now = options.now ?? (() => new Date());
  }

  // ---- Leitura ----

  async status(sessionId: string): Promise<VaultStatus> {
    const [key, settings] = await Promise.all([this.readKey(), this.readSettings()]);
    const now = this.now().getTime();
    const session = this.activeSession(sessionId);
    const blockedUntil = key?.blocked_until && key.blocked_until.getTime() > now ? key.blocked_until.toISOString() : null;
    return {
      setUp: key !== null,
      unlockedUntil: key !== null && session ? new Date(session.expiresAt).toISOString() : null,
      blockedUntil,
      recoveryCreatedAt: key ? key.recovery_created_at.toISOString() : null,
      settings,
    };
  }

  /** A DEK desta sessão, renovando o prazo; `VAULT_LOCKED` se o cofre está trancado aqui. */
  async requireDek(sessionId: string): Promise<Buffer> {
    const session = this.activeSession(sessionId);
    if (!session) throw new DomainError('VAULT_LOCKED');
    session.expiresAt = this.now().getTime() + (await this.lockMs());
    return session.dek;
  }

  // ---- Criar, destrancar, trancar ----

  async setup(sessionId: string, password: string, origin: RequestOrigin): Promise<VaultRecoveryKeyResult> {
    this.assertStrong(password);
    if (await this.readKey()) throw new DomainError('VAULT_ALREADY_SET_UP');
    const dek = newDek();
    const kdf = newKdfParams();
    const recovery = newRecoveryKey();
    const kek = await this.derive(password, kdf);
    const at = this.now();
    // A linha única decide a criação simultânea: a segunda não insere e recebe o erro, sem tocar no cofre da primeira.
    const created = await withTransaction(this.pool, async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO vault_keys (id, kdf, dek_by_password, dek_by_recovery, created_at, password_changed_at, recovery_created_at)
         VALUES (1, $1, $2, $3, $4, $4, $4) ON CONFLICT (id) DO NOTHING`,
        [JSON.stringify(kdf), wrapWithPassword(kek, dek), wrapWithRecovery(recovery.bytes, dek), at],
      );
      if (inserted.rowCount === 1) await recordAudit(tx, { action: 'vault.setup', outcome: 'success', actor: 'owner', ...origin }, at);
      return inserted.rowCount === 1;
    });
    if (!created) throw new DomainError('VAULT_ALREADY_SET_UP');
    await this.open(sessionId, dek);
    return { recoveryKey: recovery.text, status: await this.status(sessionId) };
  }

  async unlock(sessionId: string, password: string, origin: RequestOrigin): Promise<VaultStatus> {
    const dek = await this.attempt('vault.unlock', origin, async (key) => unwrap(await this.derive(password, parseKdfParams(key.kdf)), key.dek_by_password, 'password'));
    if (!dek) throw new DomainError('VAULT_UNLOCK_FAILED');
    await this.open(sessionId, dek);
    return this.status(sessionId);
  }

  async lock(sessionId: string, origin: RequestOrigin): Promise<VaultStatus> {
    const had = this.forgetSession(sessionId);
    if (had) await recordAudit(this.pool, { action: 'vault.locked', outcome: 'success', actor: 'owner', ...origin }, this.now());
    return this.status(sessionId);
  }

  /** Apaga a DEK desta sessão da memória (trancar, sair da conta, revogar a sessão). Devolve se havia uma aberta. */
  forgetSession(sessionId: string): boolean {
    const session = this.unlocked.get(sessionId);
    if (!session) return false;
    session.dek.fill(0);
    this.unlocked.delete(sessionId);
    return true;
  }

  // ---- Senha e recuperação ----

  async changePassword(sessionId: string, currentPassword: string, newPassword: string, origin: RequestOrigin): Promise<VaultStatus> {
    this.assertStrong(newPassword);
    let read: KeyRow | undefined;
    const dek = await this.attempt('vault.password_change', origin, async (key) => {
      read = key;
      return unwrap(await this.derive(currentPassword, parseKdfParams(key.kdf)), key.dek_by_password, 'password');
    });
    if (!dek) throw new DomainError('VAULT_UNLOCK_FAILED');
    const kdf = newKdfParams();
    const kek = await this.derive(newPassword, kdf);
    await this.rewrap(read!, { kdf, byPassword: wrapWithPassword(kek, dek) }, 'vault.password_changed', origin);
    this.lockAll();
    await this.open(sessionId, dek);
    return this.status(sessionId);
  }

  /**
   * Confere de novo a senha do cofre, com ele já destrancado nesta sessão (exportação, V19). Conta no bloqueio global como qualquer tentativa: errar cinco
   * vezes bloqueia o cofre. Não muda a chave nem a sessão; a DEK aberta para conferir é apagada na hora.
   */
  async confirmPassword(sessionId: string, password: string, action: string, origin: RequestOrigin): Promise<void> {
    await this.requireDek(sessionId);
    const dek = await this.attempt(action, origin, async (key) => unwrap(await this.derive(password, parseKdfParams(key.kdf)), key.dek_by_password, 'password'));
    if (!dek) throw new DomainError('VAULT_UNLOCK_FAILED');
    dek.fill(0);
  }

  async newRecoveryKey(sessionId: string, password: string, origin: RequestOrigin): Promise<VaultRecoveryKeyResult> {
    let read: KeyRow | undefined;
    const dek = await this.attempt('vault.recovery_key', origin, async (key) => {
      read = key;
      return unwrap(await this.derive(password, parseKdfParams(key.kdf)), key.dek_by_password, 'password');
    });
    if (!dek) throw new DomainError('VAULT_UNLOCK_FAILED');
    const recovery = newRecoveryKey();
    await this.rewrap(read!, { byRecovery: wrapWithRecovery(recovery.bytes, dek) }, 'vault.recovery_key_created', origin);
    dek.fill(0);
    return { recoveryKey: recovery.text, status: await this.status(sessionId) };
  }

  /** "Esqueci a senha": a chave de recuperação abre a DEK e obriga a criar outra senha e outra chave de recuperação. */
  async recover(sessionId: string, recoveryKey: string, newPassword: string, origin: RequestOrigin): Promise<VaultRecoveryKeyResult> {
    this.assertStrong(newPassword);
    let read: KeyRow | undefined;
    const dek = await this.attempt('vault.recover', origin, async (key) => {
      read = key;
      const bytes = parseRecoveryKey(recoveryKey);
      return bytes ? unwrap(bytes, key.dek_by_recovery, 'recovery') : null;
    });
    if (!dek) throw new DomainError('VAULT_RECOVERY_FAILED');
    const kdf = newKdfParams();
    const kek = await this.derive(newPassword, kdf);
    const recovery = newRecoveryKey();
    await this.rewrap(read!, { kdf, byPassword: wrapWithPassword(kek, dek), byRecovery: wrapWithRecovery(recovery.bytes, dek) }, 'vault.recovered', origin);
    this.lockAll();
    await this.open(sessionId, dek);
    return { recoveryKey: recovery.text, status: await this.status(sessionId) };
  }

  // ---- Ajustes ----

  async updateSettings(sessionId: string, input: VaultSettings, origin: RequestOrigin): Promise<VaultStatus> {
    const settings = vaultSettingsSchema.parse(input);
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        'UPDATE app_settings SET vault_lock_minutes = $1, vault_hide_seconds = $2, vault_clipboard_seconds = $3, vault_breach_check = $4, updated_at = $5',
        [settings.lockMinutes, settings.hideSeconds, settings.clipboardSeconds, settings.breachCheck, at],
      );
      await recordAudit(tx, { action: 'vault.settings_changed', outcome: 'success', actor: 'owner', ...origin, details: { ...settings } }, at);
    });
    // O prazo novo vale já para as sessões abertas, contado a partir de agora.
    const expiresAt = at.getTime() + settings.lockMinutes * 60_000;
    for (const session of this.unlocked.values()) session.expiresAt = Math.min(session.expiresAt, expiresAt);
    return this.status(sessionId);
  }

  async readSettings(): Promise<VaultSettings> {
    const row = (
      await this.pool.query<{ vault_lock_minutes: number; vault_hide_seconds: number; vault_clipboard_seconds: number | null; vault_breach_check: boolean }>(
        'SELECT vault_lock_minutes, vault_hide_seconds, vault_clipboard_seconds, vault_breach_check FROM app_settings',
      )
    ).rows[0];
    if (!row) return DEFAULT_SETTINGS;
    const parsed = vaultSettingsSchema.safeParse({
      lockMinutes: row.vault_lock_minutes,
      hideSeconds: row.vault_hide_seconds,
      clipboardSeconds: row.vault_clipboard_seconds,
      breachCheck: row.vault_breach_check,
    });
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  }

  /** Nota da senha do cofre para o medidor da tela, pela mesma regra que recusa a fraca (`assertStrong`). Não grava nem audita. */
  strength(password: string): { score: number; acceptable: boolean } {
    const measured = measurePassword(password);
    return { score: measured.score, acceptable: [...password].length >= VAULT_PASSWORD_MIN_CHARS && measured.label === 'strong' };
  }

  // ---- Internos ----

  private assertStrong(password: string): void {
    if (!this.strength(password).acceptable) throw new DomainError('VAULT_PASSWORD_WEAK');
  }

  private async readKey(): Promise<KeyRow | null> {
    const found = await this.pool.query<KeyRow>('SELECT kdf, dek_by_password, dek_by_recovery, blocked_until, recovery_created_at FROM vault_keys WHERE id = 1');
    return found.rows[0] ?? null;
  }

  /**
   * Uma tentativa com senha ou chave de recuperação. Reserva a tentativa no banco ANTES de derivar (só passa fora do bloqueio; a quinta seguida já grava o
   * bloqueio), roda `check` e, no acerto, zera a contagem. Devolve a DEK aberta, ou `null` na falha (a reserva fica contada e auditada).
   */
  private async attempt(action: string, origin: RequestOrigin, check: (key: KeyRow) => Promise<Buffer | null>): Promise<Buffer | null> {
    const at = this.now();
    const key = await this.readKey();
    if (!key) throw new DomainError('VAULT_NOT_SET_UP');
    const reserved = await this.pool.query<{ failed_attempts: number; blocked_until: Date | null }>(
      `UPDATE vault_keys SET
         failed_attempts = CASE WHEN blocked_until IS NOT NULL THEN 1 ELSE failed_attempts + 1 END,
         blocked_until = CASE WHEN (CASE WHEN blocked_until IS NOT NULL THEN 1 ELSE failed_attempts + 1 END) >= $2
                              THEN $1::timestamptz + make_interval(mins => $3) ELSE NULL END
       WHERE id = 1 AND (blocked_until IS NULL OR blocked_until <= $1)
       RETURNING failed_attempts, blocked_until`,
      [at, VAULT_MAX_FAILED_ATTEMPTS, VAULT_BLOCK_MINUTES],
    );
    if (reserved.rowCount === 0) throw this.blockedError();
    const dek = await check(key);
    if (dek) {
      await this.pool.query('UPDATE vault_keys SET failed_attempts = 0, blocked_until = NULL WHERE id = 1');
      await recordAudit(this.pool, { action, outcome: 'success', actor: 'owner', ...origin }, this.now());
      return dek;
    }
    const failed = reserved.rows[0]!;
    await recordAudit(
      this.pool,
      { action: 'vault.unlock_failed', outcome: 'failure', actor: 'owner', ...origin, details: { via: action, remaining: Math.max(0, VAULT_MAX_FAILED_ATTEMPTS - failed.failed_attempts), blocked: failed.blocked_until !== null } },
      this.now(),
    );
    if (failed.blocked_until) throw this.blockedError(failed.blocked_until);
    return null;
  }

  private blockedError(until?: Date): DomainError {
    const seconds = until ? Math.max(1, Math.ceil((until.getTime() - this.now().getTime()) / 1000)) : VAULT_BLOCK_MINUTES * 60;
    return new DomainError('VAULT_BLOCKED', { retryAfterSeconds: seconds });
  }

  /** Grava a DEK reembrulhada só se nada mudou desde a leitura (outro aparelho trocando a senha ao mesmo tempo recebe `VAULT_CHANGED`). */
  private async rewrap(read: KeyRow, next: { kdf?: KdfParams; byPassword?: string; byRecovery?: string }, action: string, origin: RequestOrigin): Promise<void> {
    const at = this.now();
    const changed = await withTransaction(this.pool, async (tx) => {
      const updated = await tx.query(
        `UPDATE vault_keys SET
           kdf = COALESCE($1::jsonb, kdf),
           dek_by_password = COALESCE($2, dek_by_password),
           dek_by_recovery = COALESCE($3, dek_by_recovery),
           password_changed_at = CASE WHEN $2::text IS NULL THEN password_changed_at ELSE $6 END,
           recovery_created_at = CASE WHEN $3::text IS NULL THEN recovery_created_at ELSE $6 END
         WHERE id = 1 AND dek_by_password = $4 AND dek_by_recovery = $5`,
        [next.kdf ? JSON.stringify(next.kdf) : null, next.byPassword ?? null, next.byRecovery ?? null, read.dek_by_password, read.dek_by_recovery, at],
      );
      if (updated.rowCount === 1) await recordAudit(tx, { action, outcome: 'success', actor: 'owner', ...origin }, at);
      return updated.rowCount === 1;
    });
    if (!changed) throw new DomainError('VAULT_CHANGED');
  }

  private async open(sessionId: string, dek: Buffer): Promise<void> {
    this.forgetSession(sessionId);
    this.unlocked.set(sessionId, { dek, expiresAt: this.now().getTime() + (await this.lockMs()) });
  }

  private lockAll(): void {
    for (const sessionId of [...this.unlocked.keys()]) this.forgetSession(sessionId);
  }

  private activeSession(sessionId: string): Unlocked | undefined {
    const now = this.now().getTime();
    for (const [id, session] of this.unlocked) if (session.expiresAt <= now) this.forgetSession(id);
    return this.unlocked.get(sessionId);
  }

  private async lockMs(): Promise<number> {
    return (await this.readSettings()).lockMinutes * 60_000;
  }

  /** Serializa as derivações deste processo (cada uma aloca a memória do Argon2id). */
  private derive(password: string, params: KdfParams): Promise<Buffer> {
    const run = this.derivations.then(() => deriveKek(password, params));
    this.derivations = run.catch(() => undefined);
    return run;
  }
}
