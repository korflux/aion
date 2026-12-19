// Itens do cofre (plano do cofre, passo 2): criar, editar, excluir, listar com filtros, revelar, aceitar, marcar vazamento como ciente e conferir antes de salvar.
//
// Responsabilidades e decisões:
// - Criar, mudar segredo (usuário, senha, nota, campos) e excluir exigem o cofre destrancado NESTA sessão (`VaultService.requireDek`); revelar também.
//   Nome, rótulo, endereço, troca recorrente, regra do site, aceite e "ciente" mudam com o cofre trancado: não tocam em segredo.
// - Cifra: senha, nota e valores secretos dos campos vão juntos em `secret_sealed`, pela DEK com o id do item na finalidade (um segredo não abre em outro
//   item). Senha anterior: pela DEK com o id da versão. Usuário completo: pela chave mestra do ambiente, com o id do item; o mascarado fica em claro.
// - Impressões: `password_fingerprint` = HMAC da senha com subchave da DEK (reutilização sem guardar a senha); `username_key` = HMAC do usuário normalizado
//   com subchave da chave mestra (duplicata sem abrir o usuário).
// - Selo: `vaultItemStatus` (shared) é a fonte única; aqui só se montam as entradas dela (grupo de reutilização pela impressão, aceite válido, prazo).
// - Força: medida só ao salvar a senha (login e senha; PIN e nota não têm nota de força), com nome, host e usuário como dicionário extra.
// - Vazamento: conferido ao salvar ou trocar a senha de login e senha, com o ajuste ligado, ANTES da transação (rede fora da trava); falha = não conferido.
// - Aceite automático (V8): senha fraca ou razoável que segue a regra do site no tamanho máximo dela.
// - Limite de 2.000 itens e `Idempotency-Key` decididos sob a trava da linha de `vault_keys` (`FOR UPDATE`), que serializa as criações.
// - Auditoria `vault.item_*` e `vault.revealed` só com id, tipo e o que mudou; nunca nome, endereço, usuário ou valor.
// - Exportar (passo 10, V19): só com o cofre destrancado nesta sessão e a senha do cofre digitada de novo (`confirmPassword`, que conta no bloqueio global);
//   abre todos os itens na memória, monta o `.txt` do Kaspersky (`kaspersky.ts`) e audita `vault.exported` só com a contagem por tipo.
// - Importar (passo 11, V20): com o cofre destrancado nesta sessão, lê o `.txt` (`parseKasperskyTxt`); a prévia mostra o que entra e as duplicatas (mesmo
//   host e usuário, no cofre ou repetidas no arquivo), e a importação relê o mesmo texto e grava numa transação só, pelo mesmo `prepare` e `insertPrepared`
//   da criação: a regra do item é uma. Tudo ou nada: falta de vaga no limite recusa a importação inteira. Vazamento conferido item a item antes da
//   transação, até `BREACH_CONCURRENCY` ao mesmo tempo; falha deixa o item "não conferido". `Idempotency-Key` vira uma chave por item (`create_key`), e a
//   repetição não duplica. Auditoria: um `vault.imported` com a contagem por tipo, sem nome, endereço nem usuário.
//
// ponytail: lista, filtro e contagem em memória sobre todos os itens; paginar no banco acima de 2.000 itens.
// ponytail: senhas parecidas (Netflix2025 e Netflix2026) não contam como reutilizadas; comparar por semelhança se o dono pedir.
import { createHash, randomUUID } from 'node:crypto';
import {
  VAULT_IMPORT_LIMITS,
  VAULT_LIMITS,
  VAULT_STATUSES,
  VAULT_ITEM_KINDS,
  vaultItemStatus,
  vaultSiteRuleSchema,
  type FieldError,
  type VaultCheckResult,
  type VaultField,
  type VaultFieldInput,
  type VaultGenerate,
  type VaultImportPreview,
  type VaultImportResult,
  type VaultItem,
  type VaultItemCreate,
  type VaultItemKind,
  type VaultItemStatus,
  type VaultItemUpdate,
  type VaultItemWriteResult,
  type VaultList,
  type VaultReveal,
  type VaultSiteRule,
  type VaultWarnings,
} from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { deriveKey, hmacHex } from '../crypto/keys';
import { openSecret, sealSecret } from '../crypto/secret-box';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import type { BreachChecker } from './breaches';
import { formatKasperskyTxt, parseKasperskyTxt, type KasperskyEntry } from './kaspersky';
import { fitsSiteRuleAtMax, generatePassword } from './generator';
import type { VaultService } from './service';
import { measurePassword } from './strength';

export interface VaultItemServiceOptions {
  pool: Pool;
  keys: Pick<VaultService, 'requireDek' | 'readSettings' | 'confirmPassword'>;
  masterKey: Buffer;
  breaches: BreachChecker;
  now?: () => Date;
}

interface ItemRow {
  id: string;
  kind: VaultItemKind;
  name: string;
  url: string | null;
  host: string | null;
  label: string | null;
  username_masked: string | null;
  username_sealed: string | null;
  username_key: string | null;
  fields: StoredField[];
  secret_sealed: string;
  password_fingerprint: string | null;
  strength: number | null;
  breach_count: number | null;
  breach_checked_at: Date | null;
  breach_ack_at: Date | null;
  accepted_fingerprint: string | null;
  accepted_group_size: number | null;
  accepted_auto: boolean;
  rotation_months: 3 | 6 | 12 | null;
  password_changed_at: Date | null;
  site_rule: unknown;
  created_by: 'owner' | 'bot';
  created_by_bot_id: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  group_size: number;
  group_key: string | null;
}

/** Campo gravado em claro: o valor só existe aqui quando NÃO é secreto. */
interface StoredField {
  id: string;
  label: string;
  secret: boolean;
  value: string | null;
}

/** O que vai cifrado pela DEK no item. */
interface Secrets {
  password?: string;
  note?: string;
  fields: Record<string, string>;
}

/** Item novo validado e cifrável, antes da transação (`prepare`); a criação e a importação o gravam por `insertPrepared`. */
interface PreparedItem {
  id: string;
  input: VaultItemCreate;
  url: { url: string; host: string } | null;
  username: string | null;
  secrets: Secrets;
  fields: StoredField[];
  siteRule: VaultSiteRule | null;
  measured: number | null;
  fingerprint: string | null;
}

/**
 * Consultas ao Have I Been Pwned ao mesmo tempo na importação (só o prefixo do hash sai, como em toda conferência). Medido em 2026-12-19: 2.000 logins com a
 * consulta simulada em 80 ms levaram 25 s com 8 ao mesmo tempo, quase tudo de rede.
 * ponytail: a importação roda dentro da requisição (até ~1 min com 2.000 senhas e a rede lenta); passar para um job do worker se o limite de itens subir.
 */
const BREACH_CONCURRENCY = 16;
const IMPORT_COUNT_KEYS = ['websites', 'applications', 'password', 'pin', 'note'] as const;
type ImportCounts = Record<(typeof IMPORT_COUNT_KEYS)[number], number>;

const ITEM_COLUMNS = `i.*, count(*) OVER (PARTITION BY coalesce(i.password_fingerprint, i.id::text))::int AS group_size,
  CASE WHEN i.password_fingerprint IS NULL THEN NULL ELSE min(i.id::text) OVER (PARTITION BY i.password_fingerprint) END AS group_key`;

const invalid = (field: string, reason: string) => new DomainError('VALIDATION_FAILED', { fields: [{ field, reason } satisfies FieldError] });

/** Tira acentos e caixa, para a busca achar "Credito" em "Crédito". */
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Endereço aceito só em http ou https (o "Abrir site" da tela nunca vira `javascript:`); sem esquema, vale https. Devolve o host sem `www.`. */
export function parseItemUrl(url: string): { url: string; host: string } {
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
  } catch {
    throw invalid('url', 'Endereço inválido.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw invalid('url', 'Use um endereço http ou https.');
  if (parsed.username || parsed.password) throw invalid('url', 'O endereço não pode levar usuário nem senha.');
  return { url, host: parsed.hostname.toLowerCase().replace(/^www\./, '') };
}

/** Usuário mascarado, o único que o agente e a lista veem: `ma•••@exemplo.com`, `12•••4`. */
export function maskUsername(username: string): string {
  const chars = [...username];
  const at = username.lastIndexOf('@');
  if (at > 0) return `${[...username.slice(0, at)].slice(0, 2).join('')}•••${username.slice(at)}`;
  if (chars.length <= 3) return `${chars[0] ?? ''}•••`;
  return `${chars.slice(0, 2).join('')}•••${chars.at(-1)}`;
}

export class VaultItemService {
  private readonly pool: Pool;
  private readonly keys: VaultItemServiceOptions['keys'];
  private readonly masterKey: Buffer;
  private readonly breaches: BreachChecker;
  private readonly now: () => Date;

  constructor(options: VaultItemServiceOptions) {
    this.pool = options.pool;
    this.keys = options.keys;
    this.masterKey = options.masterKey;
    this.breaches = options.breaches;
    this.now = options.now ?? (() => new Date());
  }

  // ---- Leitura ----

  async list(filter: { kind?: VaultItemKind; status?: VaultItemStatus; q?: string } = {}): Promise<VaultList> {
    const rows = (await this.pool.query<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM vault_items i ORDER BY lower(i.name), i.id`)).rows;
    const versions = await this.versionsByItem(this.pool);
    const all = rows.map((row) => this.toItem(row, versions.get(row.id) ?? []));
    const query = filter.q ? fold(filter.q) : '';
    const matches = (item: VaultItem) => !query || [item.name, item.host, item.label, item.usernameMasked].some((text) => text !== null && fold(text).includes(query));
    const searched = all.filter(matches);
    const kind = Object.fromEntries(VAULT_ITEM_KINDS.map((k) => [k, 0])) as Record<VaultItemKind, number>;
    const status = Object.fromEntries(VAULT_STATUSES.map((s) => [s, 0])) as Record<VaultItemStatus, number>;
    // Os dois filtros se combinam (V9): a contagem de cada tipo respeita a situação escolhida, e a de cada situação respeita o tipo escolhido.
    for (const item of searched) {
      if (!filter.status || item.status === filter.status) kind[item.kind] += 1;
      if ((!filter.kind || item.kind === filter.kind) && item.status) status[item.status] += 1;
    }
    const items = searched.filter((item) => (!filter.kind || item.kind === filter.kind) && (!filter.status || item.status === filter.status));
    // No filtro Reutilizada os itens vêm agrupados pela senha (V9).
    if (filter.status === 'reused') items.sort((a, b) => (a.reuse!.groupKey < b.reuse!.groupKey ? -1 : a.reuse!.groupKey > b.reuse!.groupKey ? 1 : 0));
    return { items, counts: { total: all.length, kind, status } };
  }

  async get(itemId: string): Promise<VaultItem> {
    return this.read(this.pool, itemId);
  }

  // ---- Escrita ----

  async create(sessionId: string, input: VaultItemCreate, origin: RequestOrigin, createKey?: string): Promise<VaultItemWriteResult> {
    const dek = await this.keys.requireDek(sessionId);
    const prepared = this.prepare(dek, input);
    const breach = await this.checkBreach(input.kind, prepared.secrets.password);
    const at = this.now();

    const createdId = await withTransaction(this.pool, async (tx) => {
      await this.lockVault(tx);
      if (createKey) {
        const existing = await tx.query<{ id: string }>('SELECT id FROM vault_items WHERE create_key = $1', [createKey]);
        if (existing.rows[0]) return existing.rows[0].id;
      }
      const total = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM vault_items')).rows[0]!.n;
      if (total >= VAULT_LIMITS.items) throw new DomainError('VAULT_LIMIT_REACHED');
      // Item salvo a partir do rascunho do agente: fica registrado como preparado por ele, e o rascunho sai na mesma transação. Rascunho vencido ou já usado não
      // impede o dono de salvar o que digitou: o item só fica como dele.
      const draft = input.draftId
        ? (await tx.query<{ bot_id: string }>('DELETE FROM vault_drafts WHERE id = $1 AND expires_at > $2 RETURNING bot_id::text', [input.draftId, at])).rows[0]
        : undefined;
      await this.insertPrepared(tx, dek, prepared, { breach, at, createKey: createKey ?? null, draftBotId: draft?.bot_id ?? null });
      await recordAudit(tx, { action: 'vault.item_created', outcome: 'success', actor: 'owner', ...origin, target: prepared.id, details: { kind: input.kind, ...(draft ? { fromDraftOf: draft.bot_id } : {}) } }, at);
      return prepared.id;
    });
    const item = await this.read(this.pool, createdId);
    return { item, warnings: await this.warnings(item, createdId) };
  }

  async update(sessionId: string, itemId: string, input: VaultItemUpdate, origin: RequestOrigin): Promise<VaultItemWriteResult> {
    const touchesSecret = input.username !== undefined || input.password !== undefined || input.note !== undefined || input.fields !== undefined;
    const dek = touchesSecret ? await this.keys.requireDek(sessionId) : null;
    const current = await this.read(this.pool, itemId);
    // Conferência de vazamento fora da transação: a rede não segura a trava do item.
    const newPassword = input.password !== undefined ? input.password : undefined;
    const breach = newPassword ? await this.checkBreach(current.kind, newPassword) : null;
    const at = this.now();

    await withTransaction(this.pool, async (tx) => {
      const row = (await tx.query<ItemRow>(`SELECT i.*, 1 AS group_size, NULL AS group_key FROM vault_items i WHERE id = $1 FOR UPDATE`, [itemId])).rows[0];
      if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
      if (row.version !== input.expectedVersion) throw new DomainError('VAULT_CONFLICT');
      const sets: string[] = [];
      const values: unknown[] = [];
      const set = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (input.name !== undefined) set('name', input.name);
      if (input.label !== undefined) set('label', input.label);
      if (input.url !== undefined) {
        if (input.url !== null && row.kind !== 'login') throw invalid('url', 'Só o login tem endereço.');
        const url = input.url ? parseItemUrl(input.url) : null;
        set('url', url?.url ?? null);
        set('host', url?.host ?? null);
      }
      if (input.rotationMonths !== undefined) set('rotation_months', input.rotationMonths);
      if (input.siteRule !== undefined) set('site_rule', input.siteRule ? JSON.stringify(vaultSiteRuleSchema.parse(input.siteRule)) : null);
      let passwordChanged = false;
      if (dek) {
        if (input.username !== undefined) {
          if (input.username && row.kind !== 'login') throw invalid('username', 'Só o login tem usuário.');
          const username = input.username?.trim() || null;
          set('username_masked', username ? maskUsername(username) : null);
          set('username_sealed', username ? this.sealUsername(itemId, username) : null);
          set('username_key', username ? this.usernameKey(username) : null);
        }
        const secrets = this.openSecrets(dek, itemId, row.secret_sealed);
        if (input.note !== undefined) {
          if (row.kind !== 'note') throw invalid('note', 'Só a nota segura tem texto.');
          if (!input.note.trim()) throw invalid('note', 'Escreva a nota.');
          secrets.note = input.note;
        }
        if (input.password !== undefined && input.password !== secrets.password) {
          if (row.kind === 'note') throw invalid('password', 'A nota segura não tem senha.');
          if (!input.password) throw invalid('password', 'Informe a senha.');
          if (row.kind === 'pin' && !/^\d{3,12}$/.test(input.password)) throw invalid('password', 'O PIN tem de 3 a 12 números.');
          await this.keepPrevious(tx, dek, itemId, secrets.password!, at);
          secrets.password = input.password;
          passwordChanged = true;
          const fingerprint = this.fingerprint(dek, input.password);
          const siteRule = input.siteRule !== undefined ? input.siteRule : (row.site_rule as VaultSiteRule | null);
          const strength = this.measure(row.kind, input.password, [input.name ?? row.name, row.host ?? '', input.username ?? '']);
          const autoAccept = strength !== null && strength <= 2 && siteRule !== null && fitsSiteRuleAtMax(input.password, siteRule);
          set('password_fingerprint', fingerprint);
          set('strength', strength);
          set('breach_count', breach);
          set('breach_checked_at', breach === null ? null : at);
          set('breach_ack_at', null);
          set('accepted_fingerprint', autoAccept ? fingerprint : null);
          set('accepted_group_size', autoAccept ? (await this.groupSize(tx, fingerprint, itemId)) + 1 : null);
          set('accepted_auto', autoAccept);
          set('password_changed_at', at);
        }
        let fields = row.fields;
        if (input.fields !== undefined) {
          const previous = { ...secrets.fields };
          secrets.fields = {};
          fields = this.buildFields(input.fields, row.fields, previous, secrets);
          set('fields', JSON.stringify(fields));
        }
        set('secret_sealed', this.sealSecrets(dek, itemId, secrets));
      }
      if (sets.length === 0) return;
      set('version', row.version + 1);
      set('updated_at', at);
      values.push(itemId);
      await tx.query(`UPDATE vault_items SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
      await recordAudit(tx, { action: 'vault.item_updated', outcome: 'success', actor: 'owner', ...origin, target: itemId, details: { kind: row.kind, passwordChanged } }, at);
    });
    const item = await this.read(this.pool, itemId);
    return { item, warnings: await this.warnings(item, itemId) };
  }

  async delete(sessionId: string, itemId: string, expectedVersion: number, origin: RequestOrigin): Promise<void> {
    await this.keys.requireDek(sessionId);
    await withTransaction(this.pool, async (tx) => {
      const row = (await tx.query<{ kind: string; version: number }>('SELECT kind, version FROM vault_items WHERE id = $1 FOR UPDATE', [itemId])).rows[0];
      if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
      if (row.version !== expectedVersion) throw new DomainError('VAULT_CONFLICT');
      await tx.query('DELETE FROM vault_items WHERE id = $1', [itemId]);
      await recordAudit(tx, { action: 'vault.item_deleted', outcome: 'success', actor: 'owner', ...origin, target: itemId, details: { kind: row.kind } }, this.now());
    });
  }

  /** Revela ou copia um valor (cofre destrancado). Auditado com o alvo e a finalidade, nunca o valor. */
  async reveal(sessionId: string, itemId: string, input: VaultReveal, origin: RequestOrigin): Promise<string> {
    const dek = await this.keys.requireDek(sessionId);
    const row = (await this.pool.query<ItemRow>('SELECT * FROM vault_items WHERE id = $1', [itemId])).rows[0];
    if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
    let value: string | undefined;
    if (input.target === 'password' && input.versionId) {
      const version = (await this.pool.query<{ secret_sealed: string }>('SELECT secret_sealed FROM vault_item_versions WHERE id = $1 AND item_id = $2', [input.versionId, itemId])).rows[0];
      if (!version) throw new DomainError('VAULT_ITEM_NOT_FOUND');
      value = openSecret(dek, `vault-version:${input.versionId}`, version.secret_sealed);
    } else if (input.target === 'username') {
      value = row.username_sealed ? openSecret(this.masterKey, `vault-username:${itemId}`, row.username_sealed) : undefined;
    } else {
      const secrets = this.openSecrets(dek, itemId, row.secret_sealed);
      if (input.target === 'password') value = secrets.password;
      else if (input.target === 'note') value = secrets.note;
      else value = input.fieldId ? secrets.fields[input.fieldId] : undefined;
    }
    if (value === undefined) throw new DomainError('VAULT_ITEM_NOT_FOUND');
    await recordAudit(
      this.pool,
      { action: 'vault.revealed', outcome: 'success', actor: 'owner', ...origin, target: itemId, details: { target: input.target, purpose: input.purpose, previous: input.versionId !== undefined } },
      this.now(),
    );
    return value;
  }

  /**
   * Exporta o cofre inteiro em `.txt` do Kaspersky (ver o cabeçalho). A senha errada é recusada antes de abrir qualquer item. O texto sai só na resposta: não é
   * gravado, logado nem auditado.
   */
  async exportKaspersky(sessionId: string, password: string, origin: RequestOrigin): Promise<{ text: string; counts: Record<VaultItemKind, number> }> {
    await this.keys.confirmPassword(sessionId, password, 'vault.export_confirmed', origin);
    const dek = await this.keys.requireDek(sessionId);
    const rows = (await this.pool.query<ItemRow>('SELECT * FROM vault_items ORDER BY lower(name), id')).rows;
    const counts = Object.fromEntries(VAULT_ITEM_KINDS.map((kind) => [kind, 0])) as Record<VaultItemKind, number>;
    const entries = rows.map((row): KasperskyEntry => {
      counts[row.kind] += 1;
      const secrets = this.openSecrets(dek, row.id, row.secret_sealed);
      return {
        kind: row.kind,
        name: row.name,
        url: row.url,
        label: row.label,
        username: row.username_sealed ? openSecret(this.masterKey, `vault-username:${row.id}`, row.username_sealed) : null,
        password: secrets.password ?? null,
        note: secrets.note ?? null,
        fields: row.fields.map((field) => ({ label: field.label, value: (field.secret ? secrets.fields[field.id] : field.value) ?? '' })),
      };
    });
    const text = formatKasperskyTxt(entries);
    await recordAudit(this.pool, { action: 'vault.exported', outcome: 'success', actor: 'owner', ...origin, details: { format: 'kaspersky_txt', total: rows.length, ...counts } }, this.now());
    return { text, counts };
  }

  /** Prévia da importação (V20): o que entra, as duplicatas e o que ficou de fora; nada é gravado. */
  async previewImport(sessionId: string, text: string): Promise<VaultImportPreview> {
    await this.keys.requireDek(sessionId);
    const plan = await this.planImport(text);
    const duplicates = plan.entries.flatMap((entry) => {
      const of = plan.duplicateOf.get(entry.index);
      return of ? [{ index: entry.index, name: entry.name, host: entry.host, username: entry.username ? maskUsername(entry.username) : null, of }] : [];
    });
    return {
      total: plan.entries.length,
      counts: importCounts(plan.entries.filter((entry) => !plan.duplicateOf.has(entry.index))),
      duplicates,
      skipped: plan.skipped,
      room: Math.max(0, VAULT_LIMITS.items - plan.stored),
    };
  }

  /** Importa (V20): relê o texto, grava numa transação só o que não é duplicata mais as duplicatas ligadas pelo dono. */
  async importKaspersky(sessionId: string, input: { text: string; includeDuplicates: number[] }, origin: RequestOrigin, importKey?: string): Promise<VaultImportResult> {
    const dek = await this.keys.requireDek(sessionId);
    // A repetição da mesma importação (mesma chave) reconhece os itens que ela já gravou: eles não contam como duplicata nem são gravados de novo.
    const keyOf = (index: number) => (importKey ? importItemKey(importKey, index) : null);
    const ownKeys = importKey ? await this.presentKeys(this.pool, Array.from({ length: VAULT_IMPORT_LIMITS.items }, (_, index) => keyOf(index)!)) : new Set<string>();
    const plan = await this.planImport(input.text, ownKeys);
    const include = new Set(input.includeDuplicates);
    const chosen = plan.entries.filter((entry) => !plan.duplicateOf.has(entry.index) || include.has(entry.index));
    const missing = chosen.filter((entry) => !ownKeys.has(keyOf(entry.index) ?? ''));
    const prepared = missing.map((entry) => ({ entry, key: keyOf(entry.index), item: this.prepare(dek, entry.create) }));
    const breaches = await this.checkBreaches(prepared.map(({ item }) => item));
    const at = this.now();

    await withTransaction(this.pool, async (tx) => {
      await this.lockVault(tx);
      // Sob a trava: outra tentativa simultânea com a mesma chave pode ter gravado parte deles desde a leitura acima.
      const present = await this.presentKeys(tx, prepared.flatMap(({ key }) => (key ? [key] : [])));
      const pending = prepared.map((item, position) => ({ ...item, breach: breaches[position]! })).filter(({ key }) => !key || !present.has(key));
      const total = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM vault_items')).rows[0]!.n;
      if (total + pending.length > VAULT_LIMITS.items) throw new DomainError('VAULT_LIMIT_REACHED');
      for (const { item, key, breach } of pending) await this.insertPrepared(tx, dek, item, { breach, at, createKey: key, draftBotId: null });
      if (pending.length > 0) {
        const counts = importCounts(pending.map(({ entry }) => entry));
        await recordAudit(tx, { action: 'vault.imported', outcome: 'success', actor: 'owner', ...origin, details: { format: 'kaspersky_txt', created: pending.length, ...counts } }, at);
      }
    });
    return { created: chosen.length, counts: importCounts(chosen) };
  }

  /** "Aceitar como está" (V8) no item ou no grupo de reutilização inteiro; vale para a senha atual e cai quando ela muda. */
  async accept(itemId: string, input: { accept: boolean; group: boolean }, origin: RequestOrigin): Promise<VaultItem> {
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      const row = (await tx.query<{ password_fingerprint: string | null }>('SELECT password_fingerprint FROM vault_items WHERE id = $1 FOR UPDATE', [itemId])).rows[0];
      if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
      if (!row.password_fingerprint) throw invalid('accept', 'A nota segura não tem selo para aceitar.');
      const size = await this.groupSize(tx, row.password_fingerprint);
      await tx.query(
        `UPDATE vault_items SET accepted_fingerprint = CASE WHEN $2 THEN password_fingerprint ELSE NULL END, accepted_group_size = CASE WHEN $2 THEN $3::int ELSE NULL END,
           accepted_auto = false, version = version + 1, updated_at = $5
         WHERE ($6 AND password_fingerprint = $1) OR (NOT $6 AND id = $4)`,
        [row.password_fingerprint, input.accept, size, itemId, at, input.group],
      );
      await recordAudit(tx, { action: 'vault.item_accepted', outcome: 'success', actor: 'owner', ...origin, target: itemId, details: { accept: input.accept, group: input.group } }, at);
    });
    return this.get(itemId);
  }

  /** "Estou ciente" do vazamento (V6): registra, mas o selo Vazada continua até a senha mudar. */
  async acknowledgeBreach(itemId: string, origin: RequestOrigin): Promise<VaultItem> {
    const at = this.now();
    const updated = await this.pool.query('UPDATE vault_items SET breach_ack_at = $2, version = version + 1, updated_at = $2 WHERE id = $1 AND breach_count > 0', [itemId, at]);
    if (updated.rowCount === 0) {
      await this.get(itemId);
      throw invalid('breach', 'Esta senha não apareceu em vazamentos.');
    }
    await recordAudit(this.pool, { action: 'vault.breach_acknowledged', outcome: 'success', actor: 'owner', ...origin, target: itemId }, at);
    return this.get(itemId);
  }

  /** Conferência antes de salvar: duplicata de login, reutilização (só com o cofre destrancado, porque a impressão sai da DEK) e força. Não grava nada. */
  async check(sessionId: string, input: { kind: VaultItemKind; itemId?: string; name?: string; url?: string; username?: string; password?: string }): Promise<VaultCheckResult> {
    const host = input.url ? parseItemUrl(input.url).host : null;
    const duplicates = input.kind === 'login' && host && input.username?.trim() ? await this.findDuplicates(host, this.usernameKey(input.username.trim()), input.itemId) : [];
    let reusedWith = 0;
    if (input.password) {
      const dek = await this.keys.requireDek(sessionId);
      reusedWith = await this.groupSize(this.pool, this.fingerprint(dek, input.password), input.itemId);
    }
    const strength = input.password ? this.measure(input.kind, input.password, [input.name ?? '', host ?? '', input.username ?? '']) : null;
    return { warnings: { duplicates, reusedWith }, strength };
  }

  /**
   * Logins com o mesmo site e o mesmo usuário (até 5), pela impressão do usuário: não abre nenhum usuário gravado e não precisa do cofre destrancado. É o que o
   * agente usa (`vault_check`) e o que o formulário mostra ao salvar.
   */
  async duplicatesFor(url: string, username: string, exceptId?: string): Promise<{ id: string; name: string }[]> {
    const trimmed = username.trim();
    if (!trimmed) return [];
    return this.findDuplicates(parseItemUrl(url).host, this.usernameKey(trimmed), exceptId);
  }

  generate(options: VaultGenerate): { password: string; strength: number } {
    const password = generatePassword(options);
    return { password, strength: measurePassword(password).score };
  }

  // ---- Internos ----

  private async read(db: Queryable, itemId: string): Promise<VaultItem> {
    // A janela do grupo precisa ver todos os itens; o filtro pelo id vem depois, na consulta de fora.
    const row = (await db.query<ItemRow>(`SELECT * FROM (SELECT ${ITEM_COLUMNS} FROM vault_items i) item WHERE id = $1`, [itemId])).rows[0];
    if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
    const versions = await this.versionsByItem(db, itemId);
    return this.toItem(row, versions.get(itemId) ?? []);
  }

  private async versionsByItem(db: Queryable, itemId?: string): Promise<Map<string, { id: string; replacedAt: string }[]>> {
    const rows = (
      await db.query<{ id: string; item_id: string; replaced_at: Date }>(
        `SELECT id, item_id, replaced_at FROM vault_item_versions ${itemId ? 'WHERE item_id = $1' : ''} ORDER BY replaced_at DESC, id`,
        itemId ? [itemId] : [],
      )
    ).rows;
    const map = new Map<string, { id: string; replacedAt: string }[]>();
    for (const row of rows) map.set(row.item_id, [...(map.get(row.item_id) ?? []), { id: row.id, replacedAt: row.replaced_at.toISOString() }]);
    return map;
  }

  private toItem(row: ItemRow, previous: { id: string; replacedAt: string }[]): VaultItem {
    const accepted = row.accepted_fingerprint !== null && row.accepted_fingerprint === row.password_fingerprint;
    const rotationDueAt = row.rotation_months && row.password_changed_at ? addMonths(row.password_changed_at, row.rotation_months) : null;
    const groupSize = row.password_fingerprint ? row.group_size : 1;
    const status = vaultItemStatus({
      kind: row.kind,
      strength: row.strength,
      breached: (row.breach_count ?? 0) > 0,
      groupSize,
      accepted,
      acceptedGroupSize: accepted ? row.accepted_group_size : null,
      rotationDue: rotationDueAt !== null && rotationDueAt.getTime() <= this.now().getTime(),
    });
    const siteRule = vaultSiteRuleSchema.safeParse(row.site_rule);
    const secrets = row.kind === 'note' ? { hasPassword: false, hasNote: true } : { hasPassword: true, hasNote: false };
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      url: row.url,
      host: row.host,
      label: row.label,
      usernameMasked: row.username_masked,
      ...secrets,
      fields: row.fields.map((field): VaultField => ({ id: field.id, label: field.label, secret: field.secret, value: field.secret ? null : field.value })),
      status,
      strength: row.strength,
      breach: { count: row.breach_count, checkedAt: row.breach_checked_at?.toISOString() ?? null, ackAt: row.breach_ack_at?.toISOString() ?? null },
      accepted: { active: accepted, auto: accepted && row.accepted_auto },
      reuse: groupSize > 1 && row.group_key ? { groupKey: row.group_key, size: groupSize } : null,
      rotationMonths: row.rotation_months,
      rotationDueAt: rotationDueAt?.toISOString() ?? null,
      passwordChangedAt: row.password_changed_at?.toISOString() ?? null,
      siteRule: siteRule.success ? siteRule.data : null,
      createdBy: { kind: row.created_by, botId: row.created_by_bot_id },
      previousPasswords: previous,
      version: row.version,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * Monta os campos extras: o valor do campo secreto vai para `secrets.fields` (cifrado), o do não secreto fica em claro. Campo existente sem `value` mantém
   * o valor gravado (a tela não reenvia o que não mostrou); campo novo precisa de valor.
   */
  private buildFields(input: VaultFieldInput[], stored: StoredField[], storedSecrets: Record<string, string>, secrets: Secrets): StoredField[] {
    const byId = new Map(stored.map((field) => [field.id, field]));
    return input.map((field, index) => {
      const existing = field.id ? byId.get(field.id) : undefined;
      if (field.id && !existing) throw invalid(`fields.${index}.id`, 'Campo não encontrado.');
      const value = field.value ?? (existing ? (existing.secret ? storedSecrets[existing.id] : existing.value) : undefined);
      if (value === undefined || value === null) throw invalid(`fields.${index}.value`, 'Informe o valor do campo.');
      const id = existing?.id ?? randomUUID();
      if (field.secret) secrets.fields[id] = value;
      return { id, label: field.label, secret: field.secret, value: field.secret ? null : value };
    });
  }

  private measure(kind: VaultItemKind, password: string | undefined, inputs: string[]): number | null {
    if (password === undefined || kind === 'pin' || kind === 'note') return null;
    return measurePassword(password, inputs.filter((text) => text.length > 0)).score;
  }

  /** Valida o item novo e monta o que vai cifrado, fora da transação; a regra única da criação, usada também pela importação. */
  private prepare(dek: Buffer, input: VaultItemCreate): PreparedItem {
    const url = input.url ? parseItemUrl(input.url) : null;
    if (url && input.kind !== 'login') throw invalid('url', 'Só o login tem endereço.');
    if (input.username && input.kind !== 'login') throw invalid('username', 'Só o login tem usuário.');
    const username = input.username?.trim() || null;
    const secrets: Secrets = { fields: {} };
    if (input.kind === 'note') {
      if (input.password) throw invalid('password', 'A nota segura não tem senha.');
      if (!input.note?.trim()) throw invalid('note', 'Escreva a nota.');
      secrets.note = input.note;
    } else {
      if (input.note) throw invalid('note', 'Só a nota segura tem texto.');
      if (!input.password) throw invalid('password', 'Informe a senha.');
      if (input.kind === 'pin' && !/^\d{3,12}$/.test(input.password)) throw invalid('password', 'O PIN tem de 3 a 12 números.');
      secrets.password = input.password;
    }
    const fields = this.buildFields(input.fields ?? [], [], {}, secrets);
    const siteRule = input.siteRule ? vaultSiteRuleSchema.parse(input.siteRule) : null;
    const measured = this.measure(input.kind, secrets.password, [input.name, url?.host ?? '', username ?? '']);
    const fingerprint = secrets.password === undefined ? null : this.fingerprint(dek, secrets.password);
    return { id: randomUUID(), input, url, username, secrets, fields, siteRule, measured, fingerprint };
  }

  /** Grava o item preparado; chamada sob a trava do cofre (`lockVault`), depois de conferido o limite e a chave de idempotência. */
  private async insertPrepared(tx: Queryable, dek: Buffer, item: PreparedItem, meta: { breach: number | null; at: Date; createKey: string | null; draftBotId: string | null }): Promise<void> {
    const { id, input, url, username, secrets, fields, siteRule, measured, fingerprint } = item;
    const groupSize = fingerprint ? (await this.groupSize(tx, fingerprint)) + 1 : 1;
    const autoAccept = measured !== null && measured <= 2 && siteRule !== null && fitsSiteRuleAtMax(secrets.password!, siteRule);
    await tx.query(
      `INSERT INTO vault_items (id, kind, name, url, host, label, username_masked, username_sealed, username_key, fields, secret_sealed, password_fingerprint, strength,
         breach_count, breach_checked_at, accepted_fingerprint, accepted_group_size, accepted_auto, rotation_months, password_changed_at, site_rule, created_by, create_key,
         created_at, updated_at, created_by_bot_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $24, $22, $23, $23, $25)`,
      [
        id, input.kind, input.name, url?.url ?? null, url?.host ?? null, input.label ?? null,
        username ? maskUsername(username) : null, username ? this.sealUsername(id, username) : null, username ? this.usernameKey(username) : null,
        JSON.stringify(fields), this.sealSecrets(dek, id, secrets), fingerprint, measured,
        meta.breach, meta.breach === null ? null : meta.at, autoAccept ? fingerprint : null, autoAccept ? groupSize : null, autoAccept,
        input.rotationMonths ?? null, secrets.password === undefined ? null : meta.at, siteRule ? JSON.stringify(siteRule) : null, meta.createKey, meta.at,
        meta.draftBotId ? 'bot' : 'owner', meta.draftBotId,
      ],
    );
  }

  /**
   * Lê o arquivo e decide o que é duplicata: login com o mesmo host e o mesmo usuário (pela `username_key`) já no cofre, ou repetido antes no próprio
   * arquivo; os itens gravados por esta mesma importação (`ownKeys`, numa repetição) não contam. Endereço que o cofre não aceita vira login sem endereço, com o texto original num campo "Endereço" não secreto.
   */
  private async presentKeys(db: Queryable, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = (await db.query<{ create_key: string }>('SELECT create_key::text FROM vault_items WHERE create_key = ANY($1::uuid[])', [keys])).rows;
    return new Set(rows.map((row) => row.create_key));
  }

  private async planImport(text: string, ownKeys: ReadonlySet<string> = new Set()) {
    if (Buffer.byteLength(text, 'utf8') > VAULT_IMPORT_LIMITS.bytes) throw invalid('text', 'O arquivo passa de 2 MB.');
    const parsed = parseKasperskyTxt(text);
    if (!parsed) throw invalid('text', 'Este arquivo não parece um .txt exportado do Kaspersky Password Manager.');
    if (parsed.entries.length > VAULT_IMPORT_LIMITS.items) throw invalid('text', 'O arquivo tem mais de 2.000 itens.');
    const rows = (await this.pool.query<{ host: string | null; username_key: string | null; create_key: string | null }>('SELECT host, username_key, create_key::text FROM vault_items')).rows;
    const stored = rows.length;
    const inVault = new Set(rows.flatMap((row) => (row.host && row.username_key && !(row.create_key && ownKeys.has(row.create_key)) ? [`${row.host}\n${row.username_key}`] : [])));
    const inFile = new Set<string>();
    const duplicateOf = new Map<number, 'vault' | 'file'>();
    const entries = parsed.entries.map((entry) => {
      let url: string | null = entry.url;
      let host: string | null = null;
      const fields = entry.fields.map((field) => ({ label: field.label, secret: true, value: field.value }));
      if (url) {
        try {
          host = parseItemUrl(url).host;
        } catch {
          if (fields.length < VAULT_LIMITS.fields && url.length <= VAULT_LIMITS.fieldValueChars) fields.push({ label: 'Endereço', secret: false, value: url });
          url = null;
        }
      }
      const username = entry.username;
      if (host && username) {
        const key = `${host}\n${this.usernameKey(username)}`;
        if (inVault.has(key)) duplicateOf.set(entry.index, 'vault');
        else if (inFile.has(key)) duplicateOf.set(entry.index, 'file');
        inFile.add(key);
      }
      const create: VaultItemCreate = {
        kind: entry.kind,
        name: entry.name,
        ...(url ? { url } : {}),
        ...(entry.label ? { label: entry.label } : {}),
        ...(username ? { username } : {}),
        ...(entry.password !== null ? { password: entry.password } : {}),
        ...(entry.note !== null ? { note: entry.note } : {}),
        ...(fields.length > 0 ? { fields } : {}),
      };
      return { index: entry.index, name: entry.name, host, username, section: url ? ('websites' as const) : ('applications' as const), kind: entry.kind, create };
    });
    return { entries, duplicateOf, skipped: parsed.skipped, stored };
  }

  /** Conferência de vazamento de cada item, até `BREACH_CONCURRENCY` ao mesmo tempo; com o ajuste desligado, nenhuma. */
  private async checkBreaches(items: PreparedItem[]): Promise<(number | null)[]> {
    const results: (number | null)[] = items.map(() => null);
    if (!(await this.keys.readSettings()).breachCheck) return results;
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const position = next++;
        const { input, secrets } = items[position]!;
        if (secrets.password !== undefined && (input.kind === 'login' || input.kind === 'password')) results[position] = await this.breaches.count(secrets.password);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BREACH_CONCURRENCY, items.length) }, worker));
    return results;
  }

  private async checkBreach(kind: VaultItemKind, password: string | undefined): Promise<number | null> {
    if (password === undefined || (kind !== 'login' && kind !== 'password')) return null;
    if (!(await this.keys.readSettings()).breachCheck) return null;
    return this.breaches.count(password);
  }

  private async warnings(item: VaultItem, itemId: string): Promise<VaultWarnings> {
    const row = (await this.pool.query<{ username_key: string | null }>('SELECT username_key FROM vault_items WHERE id = $1', [itemId])).rows[0];
    const duplicates = item.kind === 'login' && item.host && row?.username_key ? await this.findDuplicates(item.host, row.username_key, itemId) : [];
    return { duplicates, reusedWith: item.reuse ? item.reuse.size - 1 : 0 };
  }

  private async findDuplicates(host: string, usernameKey: string, exceptId?: string): Promise<{ id: string; name: string }[]> {
    return (
      await this.pool.query<{ id: string; name: string }>(
        "SELECT id, name FROM vault_items WHERE kind = 'login' AND host = $1 AND username_key = $2 AND ($3::uuid IS NULL OR id <> $3) ORDER BY created_at LIMIT 5",
        [host, usernameKey, exceptId ?? null],
      )
    ).rows;
  }

  private async groupSize(db: Queryable, fingerprint: string, exceptId?: string): Promise<number> {
    return (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM vault_items WHERE password_fingerprint = $1 AND ($2::uuid IS NULL OR id <> $2)', [fingerprint, exceptId ?? null])).rows[0]!.n;
  }

  /** Guarda a senha que sai e apaga as que passam de 10. */
  private async keepPrevious(tx: Queryable, dek: Buffer, itemId: string, password: string, at: Date): Promise<void> {
    const versionId = randomUUID();
    await tx.query('INSERT INTO vault_item_versions (id, item_id, secret_sealed, replaced_at) VALUES ($1, $2, $3, $4)', [versionId, itemId, sealSecret(dek, `vault-version:${versionId}`, password), at]);
    await tx.query(
      `DELETE FROM vault_item_versions WHERE item_id = $1 AND id NOT IN (SELECT id FROM vault_item_versions WHERE item_id = $1 ORDER BY replaced_at DESC, id LIMIT $2)`,
      [itemId, VAULT_LIMITS.previousPasswords],
    );
  }

  /** Trava a linha do cofre: serializa as criações (limite e `Idempotency-Key`) e confirma que o cofre existe. */
  private async lockVault(tx: Queryable): Promise<void> {
    const found = await tx.query('SELECT 1 FROM vault_keys WHERE id = 1 FOR UPDATE');
    if (found.rowCount === 0) throw new DomainError('VAULT_NOT_SET_UP');
  }

  private fingerprint(dek: Buffer, password: string): string {
    return hmacHex(deriveKey(dek, 'vault-fingerprint'), password);
  }

  private usernameKey(username: string): string {
    return hmacHex(deriveKey(this.masterKey, 'vault-username-key'), username.trim().normalize('NFC').toLowerCase());
  }

  private sealUsername(itemId: string, username: string): string {
    return sealSecret(this.masterKey, `vault-username:${itemId}`, username);
  }

  private sealSecrets(dek: Buffer, itemId: string, secrets: Secrets): string {
    return sealSecret(dek, `vault-item:${itemId}`, JSON.stringify(secrets));
  }

  private openSecrets(dek: Buffer, itemId: string, sealed: string): Secrets {
    return JSON.parse(openSecret(dek, `vault-item:${itemId}`, sealed)) as Secrets;
  }
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  const day = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + months, 1);
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, last));
  return next;
}

/** Contagem da importação por grupo da prévia: login com endereço é de site; login sem endereço, de aplicativo. */
function importCounts(entries: readonly { kind: VaultItemKind; section: 'websites' | 'applications' }[]): ImportCounts {
  const counts = Object.fromEntries(IMPORT_COUNT_KEYS.map((key) => [key, 0])) as ImportCounts;
  for (const entry of entries) counts[entry.kind === 'login' ? entry.section : entry.kind] += 1;
  return counts;
}

/** Chave de idempotência de cada item da importação, derivada da `Idempotency-Key` e da posição no arquivo, no formato uuid de `create_key`. */
function importItemKey(importKey: string, index: number): string {
  const hex = createHash('sha256').update(`vault-import:${importKey}:${index}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
