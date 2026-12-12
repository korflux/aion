// Biblioteca do agente (A12) e itens sem agente (A14): uma consulta só (`UNION ALL`) junta docs, tabelas e arquivos, ordena do mais recente ao mais antigo e
// pagina no servidor por chave (`updated_at` em milissegundos, tipo, id), então a página seguinte nunca repete nem pula um item.
//
// O que entra:
// - Doc e tabela do agente: os que têm linha de acesso dele (`doc_bot_access`, `table_bot_access`); um item ligado a dois agentes aparece nos dois.
// - Arquivo do agente: anexo não removido da conversa dele que já saiu do estado pendente do composer (ligado a mensagem, execução ou complemento) ou que foi
//   guardado direto na Biblioteca (`kept_at`). O pendente do composer não é da Biblioteca: vence em 24 horas se não for enviado.
// - Sem agente: docs e tabelas sem nenhuma linha de acesso.
// Só metadados; o conteúdo de cada item abre pelas rotas do tipo, com a autorização delas.
import { LIBRARY_PAGE_SIZE, type LibraryItem, type LibraryItemType, type LibraryPage, type LibraryQuery, type OrphanQuery } from '@aion/shared';
import type { Pool } from '../db/pool';
import { DomainError } from '../errors';

interface Row {
  type: LibraryItemType;
  id: string;
  title: string;
  at: Date;
  kind: NonNullable<LibraryItem['file']>['kind'] | null;
  format: string | null;
  bytes: number | null;
}

const DOCS = (scope: string) => `SELECT 'doc'::text AS type, d.id::text AS id, d.title, date_trunc('milliseconds', d.updated_at) AS at, NULL::text AS kind, NULL::text AS format, NULL::int AS bytes
  FROM docs d WHERE ${scope}`;
const TABLES = (scope: string) => `SELECT 'table'::text, t.id::text, t.name, date_trunc('milliseconds', t.updated_at), NULL::text, NULL::text, NULL::int
  FROM data_tables t WHERE ${scope}`;
const FILES = `SELECT 'file'::text, a.id::text, a.name, date_trunc('milliseconds', a.created_at), a.kind, a.format, a.original_bytes
  FROM attachments a JOIN conversations c ON c.id = a.conversation_id
  WHERE c.bot_id = $1 AND a.removed_at IS NULL AND NOT (a.run_id IS NULL AND a.message_id IS NULL AND a.complement_id IS NULL AND a.kept_at IS NULL)`;

/** Separa o cursor validado na borda (`libraryCursorSchema`) nos três campos da chave. */
function cursorParts(cursor: string | undefined): [Date | null, string | null, string | null] {
  if (cursor === undefined) return [null, null, null];
  const [at, type, id] = cursor.split('~') as [string, string, string];
  return [new Date(at), type, id];
}

export class LibraryService {
  constructor(private readonly pool: Pool) {}

  /** A Biblioteca de um agente (ativo ou arquivado). Lança BOT_NOT_FOUND. */
  async list(botId: string, query: LibraryQuery): Promise<LibraryPage> {
    const bot = await this.pool.query('SELECT 1 FROM bots WHERE id = $1', [botId]);
    if (!bot.rowCount) throw new DomainError('BOT_NOT_FOUND');
    const parts = [
      DOCS('EXISTS (SELECT 1 FROM doc_bot_access x WHERE x.doc_id = d.id AND x.bot_id = $1)'),
      TABLES('EXISTS (SELECT 1 FROM table_bot_access x WHERE x.table_id = t.id AND x.bot_id = $1)'),
      FILES,
    ];
    return this.page(parts, botId, query);
  }

  /** Docs e tabelas sem agente nenhum (A14). */
  async orphans(query: OrphanQuery): Promise<LibraryPage> {
    const parts = [
      DOCS('$1::uuid IS NULL AND NOT EXISTS (SELECT 1 FROM doc_bot_access x WHERE x.doc_id = d.id)'),
      TABLES('$1::uuid IS NULL AND NOT EXISTS (SELECT 1 FROM table_bot_access x WHERE x.table_id = t.id)'),
    ];
    return this.page(parts, null, query);
  }

  private async page(parts: readonly string[], botId: string | null, query: LibraryQuery): Promise<LibraryPage> {
    const [at, type, id] = cursorParts(query.cursor);
    // A busca é por trecho do título, sem curingas (`strpos` não interpreta `%` nem `_` do que o dono digitou), sem diferenciar maiúsculas nem acentos
    // ("relatorio" acha "Relatório", como a antiga área Artefatos), pela `unaccent` instalada na migration 0016.
    const found = await this.pool.query<Row>(
      `SELECT * FROM (${parts.join('\nUNION ALL\n')}) items(type, id, title, at, kind, format, bytes)
       WHERE ($2::text IS NULL OR type = $2) AND ($3::text IS NULL OR strpos(lower(unaccent(title)), lower(unaccent($3))) > 0)
         AND ($4::timestamptz IS NULL OR (at, type, id) < ($4::timestamptz, $5::text, $6::text))
       ORDER BY at DESC, type DESC, id DESC
       LIMIT $7`,
      [botId, query.type ?? null, query.q ?? null, at, type, id, LIBRARY_PAGE_SIZE + 1],
    );
    const page = found.rows.slice(0, LIBRARY_PAGE_SIZE);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        type: row.type,
        id: row.id,
        title: row.title,
        updatedAt: row.at.toISOString(),
        ...(row.type === 'file' && row.kind !== null ? { file: { kind: row.kind, format: row.format, bytes: row.bytes ?? 0 } } : {}),
      })),
      nextCursor: found.rows.length > LIBRARY_PAGE_SIZE && last ? `${last.at.toISOString()}~${last.type}~${last.id}` : null,
    };
  }
}
