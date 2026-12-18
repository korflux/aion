// O cofre visto pelo agente (plano do cofre, passo 4): acesso por agente (V12), busca, conferência de duplicata e rascunho. Nada aqui abre segredo.
//
// Responsabilidades e decisões:
// - Acesso: `vault_bot_access` tem uma linha por agente liberado. Agente novo nasce sem acesso e excluir o agente apaga a linha. O dono liga e desliga em
//   Ajustes → Cofre (`setAccess`, auditado com o id do agente). Cada chamada de ferramenta confere o acesso de novo no banco (`requireAccess`), para a revogação
//   valer no meio da execução. Sem acesso, a resposta é a mesma de um item inexistente (`VAULT_ITEM_NOT_FOUND`), que não revela se o cofre tem o item.
// - Busca e conferência usam só o que já fica em claro no item (nome, tipo, endereço, rótulo, usuário mascarado, campos não secretos e selo) e a impressão do
//   usuário (HMAC da chave mestra). Não precisam do cofre destrancado e nunca recebem a DEK, que só existe na memória da API.
// - Rascunho (`vault_drafts`): o agente prepara tipo, nome, endereço, rótulo, usuário e a regra do gerador; a senha é sempre o dono quem gera ou digita no
//   formulário. O usuário vai cifrado pela chave mestra, como no item. Vence em 24 horas; os vencidos saem a cada rascunho novo e a leitura os ignora. O dono o usa
//   ao criar o item com `draftId` (apagado na mesma transação, em `items.ts`) ou o descarta pelo cartão (`discardDraft`, auditado com o id do rascunho e do agente).
//
// ponytail: sem limite de rascunhos vivos por agente; o freio é o limite de etapas da execução. Acrescentar um teto se um agente passar a criar rascunhos em laço.
import { VAULT_DRAFT_HOURS, vaultSiteRuleSchema, type VaultAccess, type VaultAccessUpdate, type VaultDraft, type VaultItem, type VaultItemKind, type VaultSiteRule } from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { openSecret, sealSecret } from '../crypto/secret-box';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { parseItemUrl, type VaultItemService } from './items';

/** Quantos itens a busca do agente devolve no máximo. */
export const VAULT_FIND_LIMIT = 10;

/** O item como o agente o vê: nunca senha, nota, valor de campo secreto nem o usuário completo. */
export interface VaultAgentItem {
  id: string;
  kind: VaultItemKind;
  name: string;
  url: string | null;
  label: string | null;
  usernameMasked: string | null;
  /** Só os campos com "Secreto" desligado, com o valor; os secretos aparecem só pelo rótulo. */
  fields: { label: string; value: string | null; secret: boolean }[];
  status: VaultItem['status'];
}

export interface VaultDraftInput {
  kind: VaultItemKind;
  name: string;
  url?: string | null;
  label?: string | null;
  username?: string | null;
  siteRule?: VaultSiteRule | null;
}

export interface VaultAgentServiceOptions {
  pool: Pool;
  items: Pick<VaultItemService, 'list' | 'get' | 'duplicatesFor'>;
  masterKey: Buffer;
  now?: () => Date;
}

interface DraftRow {
  id: string;
  kind: VaultItemKind;
  name: string;
  url: string | null;
  label: string | null;
  username_sealed: string | null;
  site_rule: unknown;
  bot_id: string;
  bot_name: string;
  created_at: Date;
  expires_at: Date;
}

export class VaultAgentService {
  private readonly pool: Pool;
  private readonly items: VaultAgentServiceOptions['items'];
  private readonly masterKey: Buffer;
  private readonly now: () => Date;

  constructor(options: VaultAgentServiceOptions) {
    this.pool = options.pool;
    this.items = options.items;
    this.masterKey = options.masterKey;
    this.now = options.now ?? (() => new Date());
  }

  // ---- Acesso ----

  async hasAccess(botId: string, db: Queryable = this.pool): Promise<boolean> {
    const found = await db.query('SELECT 1 FROM vault_bot_access a JOIN bots b ON b.id = a.bot_id WHERE a.bot_id = $1 AND b.archived_at IS NULL', [botId]);
    return (found.rowCount ?? 0) > 0;
  }

  /** Recusa o agente sem acesso com a mesma resposta de um item inexistente. */
  async requireAccess(botId: string): Promise<void> {
    if (!(await this.hasAccess(botId))) throw new DomainError('VAULT_ITEM_NOT_FOUND');
  }

  async listAccess(): Promise<VaultAccess> {
    const rows = await this.pool.query<{ id: string; name: string; color: string; allowed: boolean }>(
      `SELECT b.id::text, b.name, b.color, (a.bot_id IS NOT NULL) AS allowed
         FROM bots b LEFT JOIN vault_bot_access a ON a.bot_id = b.id
        WHERE b.archived_at IS NULL ORDER BY lower(b.name), b.id`,
    );
    return { bots: rows.rows };
  }

  /** Liga ou desliga o acesso de um agente ativo. Repetir o mesmo estado não grava nem audita de novo. */
  async setAccess(input: VaultAccessUpdate, origin: RequestOrigin): Promise<VaultAccess> {
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      const bot = await tx.query('SELECT 1 FROM bots WHERE id = $1 AND archived_at IS NULL FOR SHARE', [input.botId]);
      if (bot.rowCount === 0) throw new DomainError('BOT_NOT_FOUND');
      const changed = input.allowed
        ? await tx.query('INSERT INTO vault_bot_access (bot_id, granted_at) VALUES ($1, $2) ON CONFLICT (bot_id) DO NOTHING', [input.botId, at])
        : await tx.query('DELETE FROM vault_bot_access WHERE bot_id = $1', [input.botId]);
      if ((changed.rowCount ?? 0) > 0) {
        await recordAudit(tx, { action: 'vault.access_changed', outcome: 'success', actor: 'owner', ...origin, target: input.botId, details: { allowed: input.allowed } }, at);
      }
    });
    return this.listAccess();
  }

  // ---- Ferramentas ----

  /** Busca por nome, endereço, rótulo ou usuário mascarado (sem acento e sem caixa), com filtro de tipo opcional. */
  async find(botId: string, filter: { query?: string; kind?: VaultItemKind }): Promise<{ total: number; items: VaultAgentItem[] }> {
    await this.requireAccess(botId);
    const list = await this.items.list({ ...(filter.query ? { q: filter.query } : {}), ...(filter.kind ? { kind: filter.kind } : {}) });
    return { total: list.items.length, items: list.items.slice(0, VAULT_FIND_LIMIT).map(toAgentItem) };
  }

  /** O item que o agente vai mostrar ao dono num cartão. */
  async offer(botId: string, itemId: string): Promise<VaultAgentItem> {
    await this.requireAccess(botId);
    return toAgentItem(await this.items.get(itemId));
  }

  /**
   * Antes de preparar um login: logins com o mesmo site e usuário e, para um item que já existe, em quantos outros itens a senha dele se repete. A conferência
   * por usuário não abre nenhum usuário gravado.
   */
  async check(botId: string, input: { itemId?: string; url?: string; username?: string }): Promise<{ duplicates: { id: string; name: string }[]; reusedWith: number }> {
    await this.requireAccess(botId);
    const duplicates = input.url && input.username ? await this.items.duplicatesFor(input.url, input.username, input.itemId) : [];
    const reusedWith = input.itemId ? Math.max(0, ((await this.items.get(input.itemId)).reuse?.size ?? 1) - 1) : 0;
    return { duplicates, reusedWith };
  }

  /** Grava o rascunho e devolve o id dele; os vencidos saem na mesma transação. */
  async prepare(botId: string, input: VaultDraftInput): Promise<{ draftId: string; expiresAt: Date }> {
    await this.requireAccess(botId);
    if (input.kind !== 'login' && (input.url || input.username)) throw new DomainError('VALIDATION_FAILED', { fields: [{ field: input.url ? 'url' : 'username', reason: 'Só o login tem endereço e usuário.' }] });
    const url = input.url ? parseItemUrl(input.url).url : null;
    const siteRule = input.siteRule ? vaultSiteRuleSchema.parse(input.siteRule) : null;
    const at = this.now();
    const expiresAt = new Date(at.getTime() + VAULT_DRAFT_HOURS * 3_600_000);
    const draftId = await withTransaction(this.pool, async (tx) => {
      await tx.query('DELETE FROM vault_drafts WHERE expires_at <= $1', [at]);
      const id = (await tx.query<{ id: string }>('SELECT gen_random_uuid()::text AS id')).rows[0]!.id;
      const username = input.username?.trim() || null;
      await tx.query(
        `INSERT INTO vault_drafts (id, bot_id, kind, name, url, label, username_sealed, site_rule, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, botId, input.kind, input.name, url, input.label ?? null, username ? sealSecret(this.masterKey, `vault-draft-username:${id}`, username) : null, siteRule ? JSON.stringify(siteRule) : null, at, expiresAt],
      );
      return id;
    });
    return { draftId, expiresAt };
  }

  // ---- Dono ----

  /** O rascunho para o formulário do dono; vencido ou já usado responde como inexistente. */
  async draft(draftId: string): Promise<VaultDraft> {
    const row = (
      await this.pool.query<DraftRow>(
        `SELECT d.id::text, d.kind, d.name, d.url, d.label, d.username_sealed, d.site_rule, d.bot_id::text, b.name AS bot_name, d.created_at, d.expires_at
           FROM vault_drafts d JOIN bots b ON b.id = d.bot_id WHERE d.id = $1 AND d.expires_at > $2`,
        [draftId, this.now()],
      )
    ).rows[0];
    if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
    const siteRule = vaultSiteRuleSchema.safeParse(row.site_rule);
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      url: row.url,
      label: row.label,
      username: row.username_sealed ? openSecret(this.masterKey, `vault-draft-username:${row.id}`, row.username_sealed) : null,
      siteRule: siteRule.success ? siteRule.data : null,
      bot: { id: row.bot_id, name: row.bot_name },
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
    };
  }

  /** "Descartar" do cartão: apaga o rascunho. Vencido, já usado ou inexistente responde `VAULT_ITEM_NOT_FOUND`, como a leitura. */
  async discardDraft(draftId: string, origin: RequestOrigin): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      const at = this.now();
      const row = (await tx.query<{ bot_id: string }>('DELETE FROM vault_drafts WHERE id = $1 AND expires_at > $2 RETURNING bot_id::text', [draftId, at])).rows[0];
      if (!row) throw new DomainError('VAULT_ITEM_NOT_FOUND');
      await recordAudit(tx, { action: 'vault.draft_discarded', outcome: 'success', actor: 'owner', ...origin, target: draftId, details: { botId: row.bot_id } }, at);
    });
  }
}

function toAgentItem(item: VaultItem): VaultAgentItem {
  return {
    id: item.id,
    kind: item.kind,
    name: item.name,
    url: item.url,
    label: item.label,
    usernameMasked: item.usernameMasked,
    fields: item.fields.map((field) => ({ label: field.label, value: field.secret ? null : field.value, secret: field.secret })),
    status: item.status,
  };
}
