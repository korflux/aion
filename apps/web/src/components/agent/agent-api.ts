// Chamadas da web à API do perfil do agente (plano "agentes com perfil", passos 4 e 5). Único lugar que conhece estes caminhos: a Biblioteca do agente, o histórico
// das aprovações dele, o recorte das atividades por agente e a chave do aprendizado automático da Alma (A2). A Alma e a memória usam `memory-api.ts`, e responder
// uma aprovação usa `approvals-api.ts`, que já são a fonte desses caminhos.
import type { ActivitiesPage, ApprovalHistoryPage, FollowUpList, LibraryPage, SoulAutolearn } from '@aion/shared';
import { apiFetch } from '@/lib/api-client';

/** Atividades de um agente: as pendências e as execuções (a primeira página). `since` recorta as duas a partir do instante (o feed "Hoje", A8). */
export const fetchAgentActivities = (botId: string, since?: string): Promise<ActivitiesPage> => {
  const query = new URLSearchParams({ botId });
  if (since !== undefined) query.set('since', since);
  return apiFetch<ActivitiesPage>(`/api/activities?${query.toString()}`);
};

/** Aprovações já resolvidas do agente, da mais recente para a mais antiga (A7). */
export const fetchApprovalHistory = (botId: string, cursor: string | null): Promise<ApprovalHistoryPage> => {
  const query = new URLSearchParams({ botId });
  if (cursor !== null) query.set('cursor', cursor);
  return apiFetch<ApprovalHistoryPage>(`/api/approvals?${query.toString()}`);
};

/** A primeira página da Biblioteca do agente: docs, tabelas e arquivos, do mais recente para o mais antigo. */
export const fetchLibrary = (botId: string): Promise<LibraryPage> => apiFetch<LibraryPage>(`/api/bots/${botId}/library`);

/** O que o agente está acompanhando: os pendentes, do mais próximo ao mais distante. */
export const fetchFollowUps = (botId: string): Promise<FollowUpList> => apiFetch<FollowUpList>(`/api/bots/${botId}/follow-ups`);

/** Cancela um acompanhamento (repetir não falha) e devolve os que restam. */
export const cancelFollowUp = (botId: string, followUpId: string, csrfToken: string): Promise<FollowUpList> =>
  apiFetch<FollowUpList>(`/api/bots/${botId}/follow-ups/${followUpId}/cancel`, { method: 'POST', csrfToken });

/** A chave "A Alma aprende sozinha" (A2): ligada, a Alma muda sozinha com Desfazer; desligada, o agente só propõe. */
export const fetchSoulAutolearn = (): Promise<SoulAutolearn> => apiFetch<SoulAutolearn>('/api/settings/soul-autolearn');

/** Liga ou desliga o aprendizado automático da Alma (vale para todos os agentes; auditado no servidor). */
export const saveSoulAutolearn = (enabled: boolean, csrfToken: string): Promise<SoulAutolearn> =>
  apiFetch<SoulAutolearn>('/api/settings/soul-autolearn', { method: 'PUT', body: { enabled }, csrfToken });
