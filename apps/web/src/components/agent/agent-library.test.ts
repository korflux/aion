// Prova das funções puras da Biblioteca do agente: o endereço da consulta (só os campos presentes, busca aparada e limitada, que o servidor recusaria vazia) e
// o destino de cada tipo de item.
import { LIBRARY_QUERY_MAX, type LibraryItem } from '@aion/shared';
import { describe, expect, it } from 'vitest';
import { libraryItemHref, libraryUrl } from './agent-library';

const BOT = '7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e01';

describe('libraryUrl', () => {
  it('sem filtro, sem busca e sem cursor não leva consulta', () => {
    expect(libraryUrl(BOT, 'all', '   ', null)).toBe(`/api/bots/${BOT}/library`);
  });

  it('leva tipo, busca aparada e cursor quando presentes', () => {
    const url = new URL(libraryUrl(BOT, 'table', '  plano  ', '2026-12-09T10:00:00.000Z~doc~abc'), 'http://x');
    expect(url.pathname).toBe(`/api/bots/${BOT}/library`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ type: 'table', q: 'plano', cursor: '2026-12-09T10:00:00.000Z~doc~abc' });
  });

  it('corta a busca no limite do servidor', () => {
    const url = new URL(libraryUrl(BOT, 'all', 'a'.repeat(LIBRARY_QUERY_MAX + 10), null), 'http://x');
    expect(url.searchParams.get('q')).toHaveLength(LIBRARY_QUERY_MAX);
  });
});

describe('libraryItemHref', () => {
  const item = (type: LibraryItem['type'], id: string): LibraryItem => ({ type, id, title: 'x', updatedAt: '2026-12-09T10:00:00.000Z' });
  it('doc e tabela abrem a página própria; arquivo abre a lista de arquivos do agente', () => {
    expect(libraryItemHref(BOT, item('doc', 'd1'))).toBe('/docs/d1');
    expect(libraryItemHref(BOT, item('table', 't1'))).toBe('/tabelas/t1');
    expect(libraryItemHref(BOT, item('file', '42'))).toBe(`/bots/${BOT}/arquivos`);
  });
});
