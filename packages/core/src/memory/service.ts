// Serviço dos textos versionados do agente: a memória global, a memória de cada bot (F11, T8; MEM-01 e MEM-02) e a Alma de cada agente (SOUL-01, migration
// 0056). FONTE ÚNICA das regras de leitura, gravação, versões, restauração, desfazer pelo cartão e retenção. A API (telas), as ferramentas internas do bot
// (`edit_memory` e a da Alma), o contexto do modelo e o job diário de retenção usam este arquivo; nenhum outro código escreve em `bot_memories`,
// `global_memory`, `bot_souls` ou `memory_versions`.
//
// Regras:
// - Uma memória é UM texto de até 8.000 caracteres e a Alma, de até 10.000 (pontos de código, como o contador da tela). Cada gravação
//   que muda o texto cria uma versão IMUTÁVEL (número crescente por memória). Restaurar e desfazer criam uma versão nova: o
//   histórico nunca é reescrito.
// - Gravar do dono exige a versão esperada. Divergiu = MEMORY_CONFLICT, e nada é alterado (a tela guarda o texto digitado). Texto
//   igual ao atual não cria versão nem conflita: repetir um salvamento é inofensivo.
// - Memória e Alma do mesmo bot são documentos separados (`memory_versions.document`): cada um tem a própria numeração de versões, os próprios códigos de
//   erro (MEMORY_* e SOUL_*) e a própria ação de auditoria (`memory.*` e `soul.*`).
// - A linha do texto (`FOR UPDATE`) serializa gravações do mesmo texto: a versão nova é sempre a atual + 1, e o índice único
//   de (memória, versão) é a segunda defesa.
// - O bot só chega aqui por `editAsBot(botId, ...)` com o id do PRÓPRIO bot (vem do contexto da execução, nunca de argumento do
//   modelo); a memória global não tem caminho de escrita para o bot.
// - A Alma aprende sozinha: com `app_settings.soul_autolearn` ligado, a edição do agente é aplicada e vira cartão `soul_updated` com Desfazer; desligado, o
//   cartão nasce como proposta e a Alma só muda quando o dono a aplica.
// - Retenção (MEM-01): versões com mais de 90 dias saem, mas as 50 mais recentes de cada texto ficam sempre.
import {
  MEMORY_MAX_CHARS,
  SOUL_MAX_CHARS,
  MEMORY_MIN_VERSIONS,
  MEMORY_RETENTION_DAYS,
  countChars,
  countDiff,
  diffLines,
  previewDiff,
  type DiffLine,
  type MemoryAuthor,
  type MemoryCard,
  type MemoryVersionDetail,
  type MemoryVersionList,
  type MemoryView,
  type SoulCard,
} from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { recordConversationEvent } from '../conversation/events';
import { withTransaction, type Pool, type PoolClient, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { readSoulAutolearn } from '../settings/service';

/** Qual texto: a memória global (dono único), a memória de um bot ou a Alma de um agente. */
export type MemoryTarget = { scope: 'global' } | { scope: 'bot'; botId: string } | { scope: 'soul'; botId: string };

/** O que muda de um texto para o outro: limite, códigos de erro, prefixo da auditoria e o tipo do cartão do agente. */
interface DocumentSpec {
  limit: typeof MEMORY_MAX_CHARS | typeof SOUL_MAX_CHARS;
  tooLarge: 'MEMORY_TOO_LARGE' | 'SOUL_TOO_LARGE';
  conflict: 'MEMORY_CONFLICT' | 'SOUL_CONFLICT';
  versionNotFound: 'MEMORY_VERSION_NOT_FOUND' | 'SOUL_VERSION_NOT_FOUND';
  audit: 'memory' | 'soul';
  card: 'memory_updated' | 'soul_updated';
}

const MEMORY_SPEC: DocumentSpec = {
  limit: MEMORY_MAX_CHARS,
  tooLarge: 'MEMORY_TOO_LARGE',
  conflict: 'MEMORY_CONFLICT',
  versionNotFound: 'MEMORY_VERSION_NOT_FOUND',
  audit: 'memory',
  card: 'memory_updated',
};
const SOUL_SPEC: DocumentSpec = {
  limit: SOUL_MAX_CHARS,
  tooLarge: 'SOUL_TOO_LARGE',
  conflict: 'SOUL_CONFLICT',
  versionNotFound: 'SOUL_VERSION_NOT_FOUND',
  audit: 'soul',
  card: 'soul_updated',
};
const specOf = (target: MemoryTarget): DocumentSpec => (target.scope === 'soul' ? SOUL_SPEC : MEMORY_SPEC);

export interface MemoryServiceOptions {
  pool: Pool;
  /** Relógio injetável: os testes fixam o tempo (datas das versões e retenção). */
  now?: () => Date;
}

/** Quantas versões o histórico devolve (as mais recentes). ponytail: sem paginação, paginar se o histórico passar de algumas centenas. */
export const MEMORY_HISTORY_LIMIT = 200;

/** Linha da memória atual como o serviço a lê. */
interface MemoryRow {
  content: string;
  version: number;
  updated_at: Date | null;
  updated_by: MemoryAuthor | null;
}

const toView = (target: MemoryTarget, row: MemoryRow): MemoryView => ({
  content: row.content,
  version: row.version,
  limit: specOf(target).limit,
  updatedAt: row.updated_at?.toISOString() ?? null,
  updatedBy: row.updated_by,
});

/** O texto da memória depois de acrescentar `content` ao fim, em nova linha (sem linha em branco a mais quando já termina em quebra). */
const appended = (memory: string, content: string): string => `${memory}${memory === '' || memory.endsWith('\n') ? '' : '\n'}${content}`;

/** Texto novo de uma edição do bot: `append` junta ao fim em nova linha, `replace` troca tudo. */
export type BotMemoryEdit = { operation: 'append' | 'replace'; content: string };

/** Onde a edição do bot aconteceu: a conversa recebe o cartão, e a execução fica registrada na auditoria. */
export interface BotEditContext {
  conversationId: string;
  runId: string;
}

export type BotEditResult =
  | { status: 'updated'; version: number; size: number }
  | { status: 'unchanged'; version: number; size: number }
  /** Alma com o aprendizado automático desligado: a mudança virou proposta no cartão e o texto não mudou. */
  | { status: 'proposed'; version: number; size: number }
  /** O `append` repetia o da própria execução, já aplicado na versão atual (queda do worker ou nova tentativa): nada foi gravado. */
  | { status: 'repeated'; version: number; size: number }
  /** A edição deixaria o texto com `size` caracteres, acima do limite; nada foi alterado. */
  | { status: 'too_large'; size: number };

/** Condição SQL (e parâmetros) que escolhe as versões de um texto em `memory_versions`. */
function versionsOf(target: MemoryTarget): { where: string; params: unknown[] } {
  if (target.scope === 'global') return { where: 'bot_id IS NULL', params: [] };
  return { where: `bot_id = $1 AND document = '${target.scope === 'soul' ? 'soul' : 'memory'}'`, params: [target.botId] };
}

/**
 * Os textos que entram no turno de sistema a cada trecho da execução (a Alma e a memória do bot e a memória global), lidos do estado atual.
 */
export async function loadContextMemories(db: Queryable, botId: string): Promise<{ bot: string; soul: string; global: string }> {
  const [bot, soul, global] = await Promise.all([
    db.query<{ content: string }>('SELECT content FROM bot_memories WHERE bot_id = $1', [botId]),
    db.query<{ content: string }>('SELECT content FROM bot_souls WHERE bot_id = $1', [botId]),
    db.query<{ content: string }>('SELECT content FROM global_memory WHERE id = 1'),
  ]);
  return { bot: bot.rows[0]?.content ?? '', soul: soul.rows[0]?.content ?? '', global: global.rows[0]?.content ?? '' };
}

export class MemoryService {
  private readonly pool: Pool;
  private readonly now: () => Date;

  constructor({ pool, now = () => new Date() }: MemoryServiceOptions) {
    this.pool = pool;
    this.now = now;
  }

  // ---------------------------------------------------------------------------------------------
  // Leitura
  // ---------------------------------------------------------------------------------------------

  /** Lê a linha atual do texto. Bot inexistente é BOT_NOT_FOUND; `lock` segura a linha até o fim da transação. */
  private async load(db: Queryable, target: MemoryTarget, lock = false): Promise<MemoryRow> {
    const suffix = lock ? ' FOR UPDATE' : '';
    const columns = 'SELECT content, version, updated_at, updated_by';
    const found =
      target.scope === 'global'
        ? await db.query<MemoryRow>(`${columns} FROM global_memory WHERE id = 1${suffix}`)
        : await db.query<MemoryRow>(`${columns} FROM ${target.scope === 'soul' ? 'bot_souls' : 'bot_memories'} WHERE bot_id = $1${suffix}`, [target.botId]);
    const row = found.rows[0];
    if (!row) throw new DomainError('BOT_NOT_FOUND');
    return row;
  }

  /** A memória atual, com a versão que a tela deve devolver ao salvar. */
  async read(target: MemoryTarget): Promise<MemoryView> {
    return toView(target, await this.load(this.pool, target));
  }

  /** Histórico: as versões mais recentes primeiro, com autor, data e tamanho da mudança. */
  async listVersions(target: MemoryTarget): Promise<MemoryVersionList> {
    await this.load(this.pool, target);
    const { where, params } = versionsOf(target);
    const found = await this.pool.query<{ version: number; author: MemoryAuthor; created_at: Date; added: number; removed: number; restored_from: number | null }>(
      `SELECT version, author, created_at, added, removed, restored_from FROM memory_versions
       WHERE ${where} ORDER BY version DESC LIMIT ${MEMORY_HISTORY_LIMIT}`,
      params,
    );
    return {
      versions: found.rows.map((row) => ({
        version: row.version,
        author: row.author,
        createdAt: row.created_at.toISOString(),
        added: row.added,
        removed: row.removed,
        restoredFrom: row.restored_from,
      })),
    };
  }

  /**
   * Uma versão com o texto dela e o diff em relação à anterior (a versão 1, em relação ao vazio). Se a anterior já saiu pela
   * retenção não há base de comparação: o texto vem inteiro como "sem mudança" e o resumo (+/−) segue o gravado na época.
   */
  async getVersion(target: MemoryTarget, version: number): Promise<MemoryVersionDetail> {
    await this.load(this.pool, target);
    const { where, params } = versionsOf(target);
    const found = await this.pool.query<{ content: string; author: MemoryAuthor; created_at: Date; added: number; removed: number; restored_from: number | null }>(
      `SELECT content, author, created_at, added, removed, restored_from FROM memory_versions WHERE ${where} AND version = $${params.length + 1}`,
      [...params, version],
    );
    const row = found.rows[0];
    if (!row) throw new DomainError(specOf(target).versionNotFound);
    let before: string | null = '';
    if (version > 1) {
      const previous = await this.pool.query<{ content: string }>(
        `SELECT content FROM memory_versions WHERE ${where} AND version = $${params.length + 1}`,
        [...params, version - 1],
      );
      before = previous.rows[0]?.content ?? null;
    }
    const diff: DiffLine[] =
      before === null ? (row.content === '' ? [] : row.content.split('\n').map((text) => ({ kind: 'same' as const, text }))) : diffLines(before, row.content);
    return {
      version,
      author: row.author,
      createdAt: row.created_at.toISOString(),
      added: row.added,
      removed: row.removed,
      restoredFrom: row.restored_from,
      content: row.content,
      diff,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Gravação
  // ---------------------------------------------------------------------------------------------

  /**
   * Núcleo da gravação, já dentro da transação e com a linha travada: cria a versão `atual + 1` e atualiza a memória. Quem chama
   * já decidiu que o texto muda e cabe no limite. Devolve a versão nova e o diff contra o texto anterior.
   */
  private async commit(
    tx: PoolClient,
    target: MemoryTarget,
    current: MemoryRow,
    content: string,
    author: MemoryAuthor,
    restoredFrom: number | null,
    at: Date,
  ): Promise<{ version: number; diff: DiffLine[] }> {
    const version = current.version + 1;
    const diff = diffLines(current.content, content);
    const { added, removed } = countDiff(diff);
    await tx.query(
      `INSERT INTO memory_versions (bot_id, document, version, content, author, restored_from, added, removed, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [target.scope === 'global' ? null : target.botId, target.scope === 'soul' ? 'soul' : 'memory', version, content, author, restoredFrom, added, removed, at],
    );
    if (target.scope === 'global') {
      await tx.query('UPDATE global_memory SET content = $1, version = $2, updated_at = $3, updated_by = $4 WHERE id = 1', [content, version, at, author]);
    } else {
      const table = target.scope === 'soul' ? 'bot_souls' : 'bot_memories';
      await tx.query(`UPDATE ${table} SET content = $2, version = $3, updated_at = $4, updated_by = $5 WHERE bot_id = $1`, [target.botId, content, version, at, author]);
    }
    return { version, diff };
  }

  /** Auditoria de uma alteração do texto (quem, o quê, quando; nunca o texto). `action` é o sufixo: `memory.save`, `soul.save` e assim por diante. */
  private audit(tx: PoolClient, action: 'save' | 'restore' | 'bot_edit' | 'bot_propose' | 'undo' | 'apply' | 'dismiss', actor: 'owner' | 'system', target: MemoryTarget, version: number, at: Date, origin?: RequestOrigin) {
    return recordAudit(
      tx,
      {
        action: `${specOf(target).audit}.${action}`,
        outcome: 'success',
        actor,
        ...(origin ? { ip: origin.ip, userAgent: origin.userAgent } : {}),
        target: target.scope === 'global' ? 'global' : target.botId,
        details: { scope: target.scope, version },
      },
      at,
    );
  }

  /**
   * Salva o texto digitado pelo dono. `*_TOO_LARGE` acima do limite do texto; `*_CONFLICT` se a versão mudou desde que a tela o carregou. Texto igual ao
   * atual devolve o texto como está, sem versão nova.
   */
  async save(target: MemoryTarget, content: string, expectedVersion: number, origin: RequestOrigin): Promise<MemoryView> {
    const spec = specOf(target);
    if (countChars(content) > spec.limit) throw new DomainError(spec.tooLarge);
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      const current = await this.load(tx, target, true);
      if (content === current.content) return toView(target, current);
      if (current.version !== expectedVersion) throw new DomainError(spec.conflict);
      const { version } = await this.commit(tx, target, current, content, 'owner', null, at);
      await this.audit(tx, 'save', 'owner', target, version, at, origin);
      return toView(target, { content, version, updated_at: at, updated_by: 'owner' });
    });
  }

  /** Texto da versão `version` (0 é o texto vazio de antes da primeira gravação), ou `*_VERSION_NOT_FOUND`. */
  private async contentOfVersion(tx: Queryable, target: MemoryTarget, version: number): Promise<string> {
    if (version === 0) return '';
    const { where, params } = versionsOf(target);
    const found = await tx.query<{ content: string }>(`SELECT content FROM memory_versions WHERE ${where} AND version = $${params.length + 1}`, [...params, version]);
    const row = found.rows[0];
    if (!row) throw new DomainError(specOf(target).versionNotFound);
    return row.content;
  }

  /**
   * Restaura uma versão antiga COMO VERSÃO NOVA (autor: dono). Mesma regra de conflito do salvamento. Restaurar o texto que já é o
   * atual não cria versão.
   */
  async restore(target: MemoryTarget, version: number, expectedVersion: number, origin: RequestOrigin): Promise<MemoryView> {
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      const current = await this.load(tx, target, true);
      if (current.version !== expectedVersion) throw new DomainError(specOf(target).conflict);
      const content = await this.contentOfVersion(tx, target, version);
      if (content === current.content) return toView(target, current);
      const saved = await this.commit(tx, target, current, content, 'owner', version, at);
      await this.audit(tx, 'restore', 'owner', target, saved.version, at, origin);
      return toView(target, { content, version: saved.version, updated_at: at, updated_by: 'owner' });
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Ferramentas do bot e cartões
  // ---------------------------------------------------------------------------------------------

  /**
   * Edição feita pelo bot na PRÓPRIA memória (ferramenta `edit_memory`). Grava a versão (autor: bot) e o cartão "Memória atualizada" na conversa, na mesma
   * transação. Um `append` que repete o último da mesma execução não grava nada (`repeated`, ver `isRepeatedEdit`). O bot não informa versão esperada: a
   * edição vale sobre o texto atual, e cada uma é versionada e desfazível pelo dono. ponytail: um `replace` sobre um texto que o dono acabou de mudar o
   * sobrescreve (fica no histórico e o dono desfaz pelo cartão), vale também para a Alma; travar por versão se isso incomodar no uso real.
   */
  async editAsBot(botId: string, edit: BotMemoryEdit, context: BotEditContext): Promise<BotEditResult> {
    return this.botEdit({ scope: 'bot', botId }, edit, context);
  }

  /**
   * Edição feita pelo agente na PRÓPRIA Alma. Mesmo contrato da memória; com o aprendizado automático desligado (`app_settings.soul_autolearn`), a mudança
   * vira proposta no cartão (`proposed`) e a Alma não muda até o dono aplicar. A chave é lida dentro da transação, então vale a partir da próxima edição.
   */
  async editSoulAsBot(botId: string, edit: BotMemoryEdit, context: BotEditContext): Promise<BotEditResult> {
    return this.botEdit({ scope: 'soul', botId }, edit, context);
  }

  private async botEdit(target: { scope: 'bot' | 'soul'; botId: string }, edit: BotMemoryEdit, context: BotEditContext): Promise<BotEditResult> {
    const spec = specOf(target);
    const at = this.now();
    return withTransaction(this.pool, async (tx): Promise<BotEditResult> => {
      const current = await this.load(tx, target, true);
      const propose = target.scope === 'soul' && !(await readSoulAutolearn(tx));
      const next = edit.operation === 'append' ? appended(current.content, edit.content) : edit.content;
      if (await this.isRepeatedEdit(tx, target, current, edit, next, propose, context.runId)) {
        return { status: 'repeated', version: current.version, size: countChars(current.content) };
      }
      const size = countChars(next);
      if (size > spec.limit) return { status: 'too_large', size };
      if (next === current.content) return { status: 'unchanged', version: current.version, size };

      const diff = propose ? diffLines(current.content, next) : (await this.commit(tx, target, current, next, 'bot', null, at)).diff;
      const version = propose ? current.version : current.version + 1;
      const { added, removed } = countDiff(diff);
      const common = { previousVersion: current.version, added, removed, size, preview: previewDiff(diff) };
      const card: MemoryCard | SoulCard =
        target.scope === 'bot'
          ? { type: 'memory_updated', version, status: 'applied', limit: MEMORY_MAX_CHARS, ...common }
          : propose
            ? { type: 'soul_updated', version: null, status: 'proposed', limit: SOUL_MAX_CHARS, ...common, proposal: next }
            : { type: 'soul_updated', version, status: 'applied', limit: SOUL_MAX_CHARS, ...common };
      // `content` vazio de propósito: o cartão é do dono; não entra na busca do histórico nem no contexto do modelo.
      const message = await tx.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, run_id, role, kind, status, content, data, created_at)
         VALUES ($1, $2, 'system', 'card', 'done', '', $3, $4) RETURNING id::text AS id`,
        [context.conversationId, context.runId, JSON.stringify(card), at],
      );
      await recordConversationEvent(tx, context.conversationId, 'message', (message.rows[0] as { id: string }).id, at);
      await this.audit(tx, propose ? 'bot_propose' : 'bot_edit', 'system', target, version, at);
      return { status: propose ? 'proposed' : 'updated', version, size };
    });
  }

  /**
   * A edição repete o que esta mesma execução acabou de gravar ou propor? (phase 15, A19.) Roda dentro da transação, com a linha do texto travada
   * (`FOR UPDATE`), então duas chamadas simultâneas se enfileiram e a segunda enxerga o efeito da primeira; sem coluna nem índice novos, porque o cartão da
   * edição já guarda a execução, a versão e (na proposta) o texto.
   * - Aplicada: sim quando a versão atual é do bot, o cartão dela é da execução (`messages.run_id`) e o texto atual é exatamente a versão anterior mais este
   *   trecho (`append`): a execução recomeçou depois de uma queda, ou o modelo tentou de novo. Qualquer outra coisa (o dono editou depois, outro trecho no
   *   meio, outra execução, o `replace`) é uma edição nova; o `replace` repetido cai em `unchanged`.
   * - Proposta (Alma sem aprendizado automático): sim quando a execução já tem uma proposta ainda pendente com exatamente o mesmo texto proposto.
   */
  private async isRepeatedEdit(
    tx: PoolClient,
    target: { scope: 'bot' | 'soul'; botId: string },
    current: MemoryRow,
    edit: BotMemoryEdit,
    next: string,
    propose: boolean,
    runId: string,
  ): Promise<boolean> {
    if (propose) {
      const pending = await tx.query(
        "SELECT 1 FROM messages WHERE run_id = $1 AND kind = 'card' AND data->>'type' = 'soul_updated' AND data->>'status' = 'proposed' AND data->>'proposal' = $2 LIMIT 1",
        [runId, next],
      );
      return (pending.rowCount ?? 0) > 0;
    }
    if (edit.operation !== 'append' || current.updated_by !== 'bot' || current.version < 1) return false;
    const card = await tx.query(
      "SELECT 1 FROM messages WHERE run_id = $1 AND kind = 'card' AND data->>'type' = $2 AND (data->>'version')::int = $3 LIMIT 1",
      [runId, specOf(target).card, current.version],
    );
    if (card.rowCount === 0) return false;
    return appended(await this.contentOfVersion(tx, target, current.version - 1), edit.content) === current.content;
  }

  /**
   * Trava e devolve o cartão `type` da conversa do bot `botId` (IDOR: cartão de outro bot é NOT_FOUND), dentro da transação.
   */
  private async lockCard<T extends MemoryCard | SoulCard>(tx: PoolClient, botId: string, cardId: string, type: T['type']): Promise<{ conversation_id: string; data: T }> {
    const found = await tx.query<{ conversation_id: string; data: T }>(
      `SELECT m.conversation_id, m.data FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = $1 AND c.bot_id = $2 AND m.kind = 'card' AND m.data->>'type' = $3 FOR UPDATE OF m`,
      [cardId, botId, type],
    );
    const card = found.rows[0];
    if (!card) throw new DomainError('NOT_FOUND');
    return card;
  }

  /** Grava a mudança do `data` do cartão e avisa a conversa (o SSE leva o estado novo à tela). */
  private async updateCard(tx: PoolClient, conversationId: string, cardId: string, patch: Record<string, unknown>, drop: readonly string[], at: Date) {
    await tx.query('UPDATE messages SET data = (data - $3::text[]) || $2::jsonb WHERE id = $1', [cardId, JSON.stringify(patch), [...drop]]);
    await recordConversationEvent(tx, conversationId, 'message', cardId, at);
  }

  /**
   * Desfazer pelo cartão: restaura o texto de antes da edição do bot como versão nova (autor: dono) e marca o cartão como desfeito. O cartão tem de ser da
   * conversa deste bot (IDOR) e o texto ainda tem de estar na versão que o bot gravou: se mudou depois, desfazer apagaria o que veio depois, então é
   * `*_CONFLICT` (o histórico permite restaurar). A web compara a versão do cartão com a atual e mostra "Já mudou depois" no lugar do Desfazer
   * (`agent-card-context.tsx`); o conflito aqui é a garantia quando a tela ainda não sabe da mudança.
   */
  private async undo(target: { scope: 'bot' | 'soul'; botId: string }, cardId: string, origin: RequestOrigin): Promise<MemoryView> {
    const spec = specOf(target);
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      const card = await this.lockCard<MemoryCard | SoulCard>(tx, target.botId, cardId, spec.card);
      const current = await this.load(tx, target, true);
      if (card.data.status === 'undone') return toView(target, current);
      if (card.data.status !== 'applied' || current.version !== card.data.version) throw new DomainError(spec.conflict);

      const content = await this.contentOfVersion(tx, target, card.data.previousVersion);
      const saved = await this.commit(tx, target, current, content, 'owner', card.data.previousVersion === 0 ? null : card.data.previousVersion, at);
      await this.updateCard(tx, card.conversation_id, cardId, { status: 'undone' }, [], at);
      await this.audit(tx, 'undo', 'owner', target, saved.version, at, origin);
      return toView(target, { content, version: saved.version, updated_at: at, updated_by: 'owner' });
    });
  }

  /** Desfazer pelo cartão "Memória atualizada" (ver `undo`). */
  async undoCard(botId: string, cardId: string, origin: RequestOrigin): Promise<MemoryView> {
    return this.undo({ scope: 'bot', botId }, cardId, origin);
  }

  /** Desfazer pelo cartão "Alma atualizada" (ver `undo`). */
  async undoSoulCard(botId: string, cardId: string, origin: RequestOrigin): Promise<MemoryView> {
    return this.undo({ scope: 'soul', botId }, cardId, origin);
  }

  /**
   * O dono aplica a proposta do cartão "Alma atualizada": grava o texto proposto como versão nova (autor: bot, que o escreveu; a auditoria registra o dono)
   * e o cartão passa a `applied`, com Desfazer. Só vale enquanto a Alma está na versão sobre a qual a proposta foi feita (SOUL_CONFLICT, que também cobre a
   * proposta já descartada). Aplicar de novo é inofensivo.
   */
  async applySoulProposal(botId: string, cardId: string, origin: RequestOrigin): Promise<MemoryView> {
    const target: MemoryTarget = { scope: 'soul', botId };
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      const card = await this.lockCard<SoulCard>(tx, botId, cardId, 'soul_updated');
      const current = await this.load(tx, target, true);
      if (card.data.status === 'applied' && card.data.version === current.version) return toView(target, current);
      if (card.data.status !== 'proposed' || card.data.proposal === undefined || current.version !== card.data.previousVersion) throw new DomainError('SOUL_CONFLICT');
      const content = card.data.proposal;
      if (countChars(content) > SOUL_MAX_CHARS) throw new DomainError('SOUL_TOO_LARGE');
      const { version, diff } = await this.commit(tx, target, current, content, 'bot', null, at);
      const { added, removed } = countDiff(diff);
      await this.updateCard(tx, card.conversation_id, cardId, { status: 'applied', version, added, removed, size: countChars(content), preview: previewDiff(diff) }, ['proposal'], at);
      await this.audit(tx, 'apply', 'owner', target, version, at, origin);
      return toView(target, { content, version, updated_at: at, updated_by: 'bot' });
    });
  }

  /** O dono descarta a proposta do cartão "Alma atualizada": o cartão passa a `dismissed` e a Alma não muda. Repetir é inofensivo; cartão aplicado é SOUL_CONFLICT. */
  async dismissSoulProposal(botId: string, cardId: string, origin: RequestOrigin): Promise<MemoryView> {
    const target: MemoryTarget = { scope: 'soul', botId };
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      const card = await this.lockCard<SoulCard>(tx, botId, cardId, 'soul_updated');
      const current = await this.load(tx, target, true);
      if (card.data.status === 'dismissed') return toView(target, current);
      if (card.data.status !== 'proposed') throw new DomainError('SOUL_CONFLICT');
      await this.updateCard(tx, card.conversation_id, cardId, { status: 'dismissed' }, ['proposal'], at);
      await this.audit(tx, 'dismiss', 'owner', target, current.version, at, origin);
      return toView(target, current);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Retenção
  // ---------------------------------------------------------------------------------------------

  /**
   * Job diário (MEM-01): apaga as versões com mais de 90 dias, MANTENDO as 50 mais recentes de cada texto (memória global, memória e Alma de cada bot; a
   * atual é sempre a mais recente, então nunca sai). Devolve quantas apagou. Idempotente.
   */
  async purgeExpiredVersions(): Promise<number> {
    const cutoff = new Date(this.now().getTime() - MEMORY_RETENTION_DAYS * 86_400_000);
    const removed = await this.pool.query(
      `DELETE FROM memory_versions WHERE id IN (
         SELECT id FROM (
           SELECT id, created_at, row_number() OVER (PARTITION BY bot_id, document ORDER BY version DESC) AS recency FROM memory_versions
         ) ranked
         WHERE recency > $1 AND created_at < $2)`,
      [MEMORY_MIN_VERSIONS, cutoff],
    );
    return removed.rowCount ?? 0;
  }
}
