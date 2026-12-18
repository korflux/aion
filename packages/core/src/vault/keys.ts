// Chaves do cofre (plano do cofre, "Criptografia"): derivação da chave da senha (KEK), embrulho da chave do cofre (DEK) e o formato da chave de recuperação.
//
// - KEK = Argon2id(senha do cofre, sal) com 64 MiB e 3 passes, acima do login (19 MiB, 2 passes), porque a senha do cofre protege dados que um banco vazado
//   permite atacar offline. Os parâmetros ficam gravados com o cofre (`KdfParams`), para subir depois sem perder nada: quem deriva lê os gravados.
// - DEK = 32 bytes aleatórios, gerados uma vez. Fica no banco só embrulhada por `sealSecret` (AES-256-GCM com a finalidade na AAD): uma cópia pela KEK e
//   outra pela chave de recuperação. Trocar a senha só reembrulha a DEK; os itens não mudam.
// - Chave de recuperação = 30 bytes aleatórios (240 bits) mostrados em 8 grupos de 6 caracteres do base32 de Crockford. Tem entropia alta, então embrulha a
//   DEK direto, sem Argon2id.
//
// Nenhum valor secreto sai daqui em mensagem de erro: abrir com a chave errada lança o `Error` genérico do `secret-box`, que o serviço traduz.
import { argon2, randomBytes } from 'node:crypto';
import { openSecret, sealSecret } from '../crypto/secret-box';

export interface KdfParams {
  algorithm: 'argon2id';
  /** KiB, como o `memory` do Argon2 do Node. */
  memory: number;
  passes: number;
  parallelism: number;
  /** Sal em base64url. */
  salt: string;
}

/** Parâmetros de quem cria ou troca a senha agora; os cofres existentes seguem com os gravados. */
export const VAULT_KDF = { algorithm: 'argon2id', memory: 65_536, passes: 3, parallelism: 1 } as const;
export const DEK_BYTES = 32;
const RECOVERY_BYTES = 30;
const SALT_BYTES = 16;
const PASSWORD_PURPOSE = 'vault-dek:password';
const RECOVERY_PURPOSE = 'vault-dek:recovery';

export function newKdfParams(): KdfParams {
  return { ...VAULT_KDF, salt: randomBytes(SALT_BYTES).toString('base64url') };
}

/** Confere o formato gravado antes de usar: parâmetro fora do esperado não chega ao Argon2 (que alocaria a memória pedida). */
export function parseKdfParams(raw: unknown): KdfParams {
  const value = raw as Partial<KdfParams> | null;
  const ok =
    value !== null &&
    typeof value === 'object' &&
    value.algorithm === 'argon2id' &&
    Number.isInteger(value.memory) && value.memory! >= 19_456 && value.memory! <= 1_048_576 &&
    Number.isInteger(value.passes) && value.passes! >= 2 && value.passes! <= 10 &&
    Number.isInteger(value.parallelism) && value.parallelism! >= 1 && value.parallelism! <= 4 &&
    typeof value.salt === 'string' && Buffer.from(value.salt, 'base64url').length === SALT_BYTES;
  if (!ok) throw new Error('vault: parâmetros de derivação inválidos');
  return value as KdfParams;
}

/** Deriva a KEK. Quem chama serializa as derivações: cada uma aloca `memory` KiB. */
export function deriveKek(password: string, params: KdfParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: Buffer.from(password.normalize('NFC'), 'utf8'),
        nonce: Buffer.from(params.salt, 'base64url'),
        memory: params.memory,
        passes: params.passes,
        parallelism: params.parallelism,
        tagLength: 32,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export const newDek = (): Buffer => randomBytes(DEK_BYTES);

export const wrapWithPassword = (kek: Buffer, dek: Buffer): string => sealSecret(kek, PASSWORD_PURPOSE, dek.toString('base64url'));
export const wrapWithRecovery = (recovery: Buffer, dek: Buffer): string => sealSecret(recovery, RECOVERY_PURPOSE, dek.toString('base64url'));

/** Abre a DEK; `null` quando a chave não confere (senha ou chave de recuperação erradas). */
export function unwrap(key: Buffer, wrapped: string, by: 'password' | 'recovery'): Buffer | null {
  try {
    const dek = Buffer.from(openSecret(key, by === 'password' ? PASSWORD_PURPOSE : RECOVERY_PURPOSE, wrapped), 'base64url');
    return dek.length === DEK_BYTES ? dek : null;
  } catch {
    return null;
  }
}

// ---- Chave de recuperação (base32 de Crockford) ----
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GROUP = 6;

export function newRecoveryKey(): { bytes: Buffer; text: string } {
  const bytes = randomBytes(RECOVERY_BYTES);
  return { bytes, text: formatRecoveryKey(bytes) };
}

export function formatRecoveryKey(bytes: Buffer): string {
  let bits = 0;
  let buffer = 0;
  let out = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  return out.match(new RegExp(`.{1,${GROUP}}`, 'g'))!.join('-');
}

/**
 * Lê a chave como o dono a digitou: ignora espaços e hífens, aceita minúsculas e as trocas do Crockford (O vira 0; I e L viram 1). `null` quando o tamanho
 * ou um caractere não confere, sem dizer qual.
 */
export function parseRecoveryKey(input: string): Buffer | null {
  const text = input.replace(/[\s-]/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  if (text.length !== (RECOVERY_BYTES * 8) / 5) return null;
  let bits = 0;
  let buffer = 0;
  const out: number[] = [];
  for (const char of text) {
    const value = CROCKFORD.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
    buffer &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}
