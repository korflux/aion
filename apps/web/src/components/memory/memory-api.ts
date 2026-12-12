// Chamadas da web à API da memória (F11, T8). Único lugar que conhece esses caminhos. A memória global, a de um agente e a Alma dele (SOUL-01) têm o mesmo
// formato de rotas (muda só o prefixo), então as funções recebem o escopo. Toda alteração leva o token CSRF da sessão.
import { MEMORY_MAX_CHARS, MEMORY_WARN_CHARS, SOUL_MAX_CHARS, SOUL_WARN_CHARS, type MemoryVersionDetail, type MemoryVersionList, type MemoryView } from '@aion/shared';
import { apiFetch } from '@/lib/api-client';

/** Qual texto versionado a tela está mostrando: as Regras Globais, a memória de um agente ou a Alma dele. */
export type MemoryScope = { kind: 'global' } | { kind: 'bot'; botId: string } | { kind: 'soul'; botId: string };


/** O que muda entre a memória (e as Regras globais) e a Alma na tela de edição e no histórico: limites, o código do conflito e os textos. */
export interface DocumentRules {
  max: number;
  warn: number;
  conflictCode: 'MEMORY_CONFLICT' | 'SOUL_CONFLICT';
  /** Com artigo, para frases: "A memória", "A Alma". */
  noun: string;
}

export const documentRules = (scope: MemoryScope): DocumentRules =>
  scope.kind === 'soul'
    ? { max: SOUL_MAX_CHARS, warn: SOUL_WARN_CHARS, conflictCode: 'SOUL_CONFLICT', noun: 'A Alma' }
    : { max: MEMORY_MAX_CHARS, warn: MEMORY_WARN_CHARS, conflictCode: 'MEMORY_CONFLICT', noun: 'A memória' };

const baseOf = (scope: MemoryScope): string =>
  scope.kind === 'global' ? '/api/memory/global' : `/api/bots/${scope.botId}/${scope.kind === 'soul' ? 'soul' : 'memory'}`;

export const fetchMemory = (scope: MemoryScope): Promise<MemoryView> => apiFetch<MemoryView>(baseOf(scope));

/** Salva o texto sobre a versão que a tela carregou; `MEMORY_CONFLICT` se a memória mudou desde então. */
export const saveMemory = (scope: MemoryScope, content: string, expectedVersion: number, csrfToken: string): Promise<MemoryView> =>
  apiFetch<MemoryView>(baseOf(scope), { method: 'PUT', body: { content, expectedVersion }, csrfToken });

export const fetchMemoryVersions = (scope: MemoryScope): Promise<MemoryVersionList> => apiFetch<MemoryVersionList>(`${baseOf(scope)}/versions`);

export const fetchMemoryVersion = (scope: MemoryScope, version: number): Promise<MemoryVersionDetail> =>
  apiFetch<MemoryVersionDetail>(`${baseOf(scope)}/versions/${version}`);

/** Restaura uma versão antiga como versão nova. */
export const restoreMemoryVersion = (scope: MemoryScope, version: number, expectedVersion: number, csrfToken: string): Promise<MemoryView> =>
  apiFetch<MemoryView>(`${baseOf(scope)}/restore`, { method: 'POST', body: { version, expectedVersion }, csrfToken });

/** Desfazer pelo cartão "Memória atualizada" da conversa do bot. */
export const undoMemoryCard = (botId: string, cardId: string, csrfToken: string): Promise<MemoryView> =>
  apiFetch<MemoryView>(`/api/bots/${botId}/memory/undo`, { method: 'POST', body: { cardId }, csrfToken });

/** Desfazer pelo cartão "Alma atualizada" da conversa do agente. */
export const undoSoulCard = (botId: string, cardId: string, csrfToken: string): Promise<MemoryView> =>
  apiFetch<MemoryView>(`/api/bots/${botId}/soul/undo`, { method: 'POST', body: { cardId }, csrfToken });

/** Aplica a mudança proposta pelo cartão (aprendizado automático desligado). */
export const applySoulProposal = (botId: string, cardId: string, csrfToken: string): Promise<MemoryView> =>
  apiFetch<MemoryView>(`/api/bots/${botId}/soul/apply`, { method: 'POST', body: { cardId }, csrfToken });

/** Descarta a mudança proposta pelo cartão; a Alma não muda. */
export const dismissSoulProposal = (botId: string, cardId: string, csrfToken: string): Promise<MemoryView> =>
  apiFetch<MemoryView>(`/api/bots/${botId}/soul/dismiss`, { method: 'POST', body: { cardId }, csrfToken });
