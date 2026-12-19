// Chamadas da web à API do cofre (`/api/vault`, plano do cofre): único lugar que conhece essas rotas. Toda chamada que altera estado leva o CSRF da sessão.
// A senha do cofre, a chave de recuperação e os segredos dos itens só passam pelo corpo destas chamadas e pelo estado do componente que as fez: nunca vão para a
// URL, o armazenamento do navegador ou o log.
import type {
  VaultAccess,
  VaultAccessDecision,
  VaultAccessRequestCard,
  VaultCheckResult,
  VaultDraft,
  VaultGenerate,
  VaultImportPreview,
  VaultImportResult,
  VaultItem,
  VaultItemCreate,
  VaultItemKind,
  VaultItemStatus,
  VaultItemUpdate,
  VaultItemWriteResult,
  VaultList,
  VaultRecoveryKeyResult,
  VaultReveal,
  VaultSettings,
  VaultStatus,
  VaultStrengthResult,
} from '@aion/shared';
import { apiFetch } from '@/lib/api-client';

export const fetchVaultStatus = (): Promise<VaultStatus> => apiFetch('/api/vault');
export const setupVault = (password: string, csrfToken: string): Promise<VaultRecoveryKeyResult> =>
  apiFetch('/api/vault/setup', { method: 'POST', body: { password }, csrfToken });
export const unlockVault = (password: string, csrfToken: string): Promise<VaultStatus> =>
  apiFetch('/api/vault/unlock', { method: 'POST', body: { password }, csrfToken });
export const lockVault = (csrfToken: string): Promise<VaultStatus> => apiFetch('/api/vault/lock', { method: 'POST', csrfToken });
export const recoverVault = (recoveryKey: string, newPassword: string, csrfToken: string): Promise<VaultRecoveryKeyResult> =>
  apiFetch('/api/vault/recover', { method: 'POST', body: { recoveryKey, newPassword }, csrfToken });
export const changeVaultPassword = (currentPassword: string, newPassword: string, csrfToken: string): Promise<VaultStatus> =>
  apiFetch('/api/vault/password', { method: 'PUT', body: { currentPassword, newPassword }, csrfToken });
export const newVaultRecoveryKey = (password: string, csrfToken: string): Promise<VaultRecoveryKeyResult> =>
  apiFetch('/api/vault/recovery-key', { method: 'PUT', body: { password }, csrfToken });
export const saveVaultSettings = (settings: VaultSettings, csrfToken: string): Promise<VaultStatus> =>
  apiFetch('/api/vault/settings', { method: 'PUT', body: settings, csrfToken });
export const measureVaultPassword = (password: string, csrfToken: string): Promise<VaultStrengthResult> =>
  apiFetch('/api/vault/strength', { method: 'POST', body: { password }, csrfToken });

export function fetchVaultItems(filter: { kind?: VaultItemKind; status?: VaultItemStatus; q?: string }): Promise<VaultList> {
  const params = new URLSearchParams();
  if (filter.kind) params.set('kind', filter.kind);
  if (filter.status) params.set('status', filter.status);
  if (filter.q?.trim()) params.set('q', filter.q.trim());
  const query = params.toString();
  return apiFetch(`/api/vault/items${query ? `?${query}` : ''}`);
}
export const fetchVaultItem = (id: string): Promise<VaultItem> => apiFetch(`/api/vault/items/${id}`);
/** `createKey` é a `Idempotency-Key`: o mesmo formulário reenviado (rede caiu, clique duplo) não cria dois itens. */
export const createVaultItem = (input: VaultItemCreate, createKey: string, csrfToken: string): Promise<VaultItemWriteResult> =>
  apiFetch('/api/vault/items', { method: 'POST', body: input, csrfToken, headers: { 'idempotency-key': createKey } });
export const updateVaultItem = (id: string, input: VaultItemUpdate, csrfToken: string): Promise<VaultItemWriteResult> =>
  apiFetch(`/api/vault/items/${id}`, { method: 'PATCH', body: input, csrfToken });
export const deleteVaultItem = (id: string, expectedVersion: number, csrfToken: string): Promise<undefined> =>
  apiFetch(`/api/vault/items/${id}`, { method: 'DELETE', body: { expectedVersion }, csrfToken });
export const revealVaultValue = (id: string, input: VaultReveal, csrfToken: string): Promise<{ value: string }> =>
  apiFetch(`/api/vault/items/${id}/reveal`, { method: 'POST', body: input, csrfToken });
export const acceptVaultItem = (id: string, accept: boolean, group: boolean, csrfToken: string): Promise<VaultItem> =>
  apiFetch(`/api/vault/items/${id}/accept`, { method: 'POST', body: { accept, group }, csrfToken });
export const acknowledgeVaultBreach = (id: string, csrfToken: string): Promise<VaultItem> =>
  apiFetch(`/api/vault/items/${id}/ack-breach`, { method: 'POST', csrfToken });
export const checkVaultItem = (
  input: { kind: VaultItemKind; itemId?: string; name?: string; url?: string; username?: string; password?: string },
  csrfToken: string,
): Promise<VaultCheckResult> => apiFetch('/api/vault/items/check', { method: 'POST', body: input, csrfToken });
export const generateVaultPassword = (options: Partial<VaultGenerate> & Pick<VaultGenerate, 'mode' | 'length'>, csrfToken: string): Promise<{ password: string; strength: number }> =>
  apiFetch('/api/vault/generate', { method: 'POST', body: options, csrfToken });
export const fetchVaultAccess = (): Promise<VaultAccess> => apiFetch('/api/vault/access');
/** O cofre inteiro em `.txt` do Kaspersky (passo 10), com a senha do cofre de novo; o texto só vive na memória da página até virar o download. */
export const exportVault = (password: string, csrfToken: string): Promise<string> => apiFetch('/api/vault/export', { method: 'POST', body: { password }, csrfToken, responseType: 'text' });
/** Prévia da importação do `.txt` do Kaspersky (passo 11): nada é gravado. */
export const previewVaultImport = (text: string, csrfToken: string): Promise<VaultImportPreview> => apiFetch('/api/vault/import/preview', { method: 'POST', body: { text }, csrfToken });
/** Importa o mesmo texto da prévia, com as duplicatas ligadas; `importKey` é a `Idempotency-Key` da prévia inteira (a repetição não duplica). */
export const importVault = (text: string, includeDuplicates: number[], importKey: string, csrfToken: string): Promise<VaultImportResult> =>
  apiFetch('/api/vault/import', { method: 'POST', body: { text, includeDuplicates }, csrfToken, headers: { 'idempotency-key': importKey }, timeoutMs: 120_000 });
export const saveVaultAccess = (botId: string, allowed: boolean, csrfToken: string): Promise<VaultAccess> =>
  apiFetch('/api/vault/access', { method: 'PUT', body: { botId, allowed }, csrfToken });
export const fetchVaultDraft = (id: string): Promise<VaultDraft> => apiFetch(`/api/vault/drafts/${id}`);
export const discardVaultDraft = (id: string, csrfToken: string): Promise<undefined> => apiFetch(`/api/vault/drafts/${id}`, { method: 'DELETE', csrfToken });
/** Resposta do dono ao cartão de pedido de acesso do agente (passo 9): o id é o da mensagem do cartão; o agente é o da conversa, decidido no servidor. */
export const decideVaultAccessRequest = (messageId: string, decision: VaultAccessDecision['decision'], csrfToken: string): Promise<{ state: VaultAccessRequestCard['state'] }> =>
  apiFetch(`/api/vault/access-requests/${messageId}`, { method: 'POST', body: { decision }, csrfToken });
