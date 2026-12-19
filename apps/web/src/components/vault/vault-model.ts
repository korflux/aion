// Regras puras da tela do cofre (plano do cofre, passo 3): o que o parâmetro `item` da URL abre, os nomes dos tipos e dos selos e as datas curtas. Sem React,
// para o teste conferir cada caso; os componentes de `components/vault/` só leem daqui. O selo em si é decidido no servidor (`vaultItemStatus` em
// `@aion/shared`); aqui fica só como ele aparece.
import { VAULT_ITEM_KINDS, type VaultItemKind, type VaultItemStatus } from '@aion/shared';
import type { BadgeTone } from '@/components/settings/status-badge';

/** Endereço da página do cofre (V16 do plano do cofre: destino próprio no trilho e na barra, fora de Ajustes). */
export const VAULT_PATH = '/cofre';
/** Parâmetro que abre um item ou uma tela do cofre (`/cofre?item=<id>`, `novo-<tipo>`, `rascunho-<id>`, `ajustes`). O endereço só leva ids: nome, usuário e senha
 * nunca entram nele. */
export const VAULT_ITEM_PARAM = 'item';

/** O que `/cofre?item=<valor>` abre: a lista (sem valor), um item pelo id, o formulário de um tipo novo ou os ajustes. Valor desconhecido cai na lista. */
export type VaultRoute = { screen: 'list' } | { screen: 'item'; id: string } | { screen: 'new'; kind: VaultItemKind } | { screen: 'draft'; id: string } | { screen: 'settings' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O sufixo de `novo-<tipo>` na URL, em português, para cada tipo. */
const NEW_SLUGS: Record<VaultItemKind, string> = { login: 'login', password: 'senha', pin: 'pin', note: 'nota' };

export function vaultRouteOf(value: string | null): VaultRoute {
  if (!value) return { screen: 'list' };
  if (value === 'ajustes') return { screen: 'settings' };
  if (UUID.test(value)) return { screen: 'item', id: value.toLowerCase() };
  // Rascunho preparado por um agente (passo 5): `rascunho-<id>`, aberto pelo cartão da conversa.
  if (value.startsWith('rascunho-') && UUID.test(value.slice('rascunho-'.length))) return { screen: 'draft', id: value.slice('rascunho-'.length).toLowerCase() };
  const kind = VAULT_ITEM_KINDS.find((candidate) => value === `novo-${NEW_SLUGS[candidate]}`);
  return kind ? { screen: 'new', kind } : { screen: 'list' };
}

/** Endereço de uma tela do cofre pelo valor do parâmetro `item` (`null` ou vazio é a lista). Os links de fora (cartões da conversa, "Salvar no cofre", o
 * endereço antigo `?config=cofre`) e a troca de tela dentro do cofre saem daqui. */
export function vaultHref(item?: string | null): string {
  return item ? `${VAULT_PATH}?${new URLSearchParams({ [VAULT_ITEM_PARAM]: item }).toString()}` : VAULT_PATH;
}

/** O valor do parâmetro `item` para uma tela; `null` é a lista. */
export function vaultRouteParam(route: VaultRoute): string | null {
  switch (route.screen) {
    case 'list':
      return null;
    case 'settings':
      return 'ajustes';
    case 'item':
      return route.id;
    case 'new':
      return `novo-${NEW_SLUGS[route.kind]}`;
    case 'draft':
      return `rascunho-${route.id}`;
  }
}

/** O que um segredo mostra antes de revelar (senha, PIN, nota, campo secreto). */
export const DOTS = '••••••••••••';

export const KIND_LABELS: Record<VaultItemKind, string> = { login: 'Login', password: 'Senha', pin: 'PIN', note: 'Nota segura' };
/** Título do formulário de um item novo. */
export const NEW_TITLES: Record<VaultItemKind, string> = { login: 'Novo login', password: 'Nova senha', pin: 'Novo PIN', note: 'Nova nota segura' };

/** Nome e tom de cada selo (V5), do mais grave ao mais leve. Sem azul: a marca não marca estado (UI-06). */
export const STATUS_LABELS: Record<VaultItemStatus, { label: string; tone: BadgeTone }> = {
  leaked: { label: 'Vazada', tone: 'danger' },
  reused: { label: 'Reutilizada', tone: 'warning' },
  weak: { label: 'Fraca', tone: 'danger' },
  fair: { label: 'Razoável', tone: 'warning' },
  rotate: { label: 'Hora de trocar', tone: 'warning' },
  accepted: { label: 'Aceita', tone: 'neutral' },
  strong: { label: 'Forte', tone: 'success' },
};

/** Nome da nota do medidor (0 a 4), as mesmas faixas do servidor: 0 e 1 Fraca, 2 Razoável, 3 e 4 Forte. */
export function strengthLabel(score: number): { label: string; tone: BadgeTone } {
  if (score <= 1) return { label: 'Fraca', tone: 'danger' };
  if (score === 2) return { label: 'Razoável', tone: 'warning' };
  return { label: 'Forte', tone: 'success' };
}

/** Os selos que "Aceitar como está" tira (V8): Vazada e Hora de trocar não se aceitam. */
export const ACCEPTABLE_STATUSES: readonly VaultItemStatus[] = ['reused', 'weak', 'fair'];

/** A inicial do nome no lugar do favicon: baixar o ícone do site contaria a terceiros quais serviços o dono usa (plano, "Ícone do site"). */
export function initialOf(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toLocaleUpperCase('pt-BR') : '?';
}

/** Data curta "13/12/2026" no fuso do navegador (a tela é do dono, no aparelho dele). */
export function shortDate(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
}

/** Chave de recuperação em grupos de 6 para mostrar e copiar; o servidor já devolve formatada, isto só garante a quebra em linhas iguais. */
export function recoveryGroups(key: string): string[] {
  return key.replace(/[\s-]/g, '').match(/.{1,6}/g) ?? [];
}
