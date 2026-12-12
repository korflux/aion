// Biblioteca do agente (A12) e itens sem agente (A14): docs, tabelas e arquivos numa lista só, paginada no servidor, mais recentes primeiro. Só metadados:
// o conteúdo abre pelas rotas de cada tipo (`/docs/:id`, `/tables/:id`, `/bots/:id/attachments/:id/content`).
import { z } from 'zod';

export const LIBRARY_PAGE_SIZE = 30;
export const LIBRARY_QUERY_MAX = 120;
export const LIBRARY_ITEM_TYPES = ['doc', 'table', 'file'] as const;
export const libraryItemTypeSchema = z.enum(LIBRARY_ITEM_TYPES);
export type LibraryItemType = z.infer<typeof libraryItemTypeSchema>;

/**
 * Cursor opaco da página seguinte: o instante (em milissegundos) do último item, o tipo e o id dele, na mesma ordem da lista. Validado pelo formato, nunca
 * escolhe um recurso: só desloca a página.
 */
export const libraryCursorSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z~(doc|table|file)~[0-9a-f-]{1,36}$/);

/** Consulta da Biblioteca: tipo (sem ele, os três), busca no título (sem diferenciar maiúsculas) e cursor. */
export const libraryQuerySchema = z.strictObject({
  type: libraryItemTypeSchema.optional(),
  q: z.string().trim().min(1).max(LIBRARY_QUERY_MAX).optional(),
  cursor: libraryCursorSchema.optional(),
});
export type LibraryQuery = z.infer<typeof libraryQuerySchema>;

/** Itens sem agente (A14): só docs e tabelas; arquivo sempre pertence à conversa de um agente. */
export const orphanQuerySchema = libraryQuerySchema.extend({ type: z.enum(['doc', 'table']).optional() });
export type OrphanQuery = z.infer<typeof orphanQuerySchema>;

export const libraryItemSchema = z.object({
  type: libraryItemTypeSchema,
  /** UUID do doc ou da tabela; id do anexo (inteiro grande em texto) no arquivo. */
  id: z.string(),
  title: z.string(),
  updatedAt: z.iso.datetime(),
  /** Só no arquivo: o tipo do anexo e o tamanho original em bytes. */
  file: z.object({ kind: z.enum(['image', 'document', 'spreadsheet', 'generated']), format: z.string().nullable(), bytes: z.number().int().nonnegative() }).optional(),
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

export const libraryPageSchema = z.object({ items: z.array(libraryItemSchema), nextCursor: libraryCursorSchema.nullable() });
export type LibraryPage = z.infer<typeof libraryPageSchema>;
