// As 9 seções do modal de Configurações (plano "agentes com perfil", UI-02 revista): FONTE ÚNICA da ordem, do id, do nome, da descrição e do ícone. O modal
// (`settings-modal.tsx`) desenha a navegação e a lista do celular a partir daqui, e `next.config.ts` (`SETTINGS_REDIRECTS`) leva as rotas antigas de
// `/configuracoes/*` a `?config=<id>`; `settings-sections.test.ts` confere que todo destino é uma destas seções.
//
// O modal abre sobre a tela em que o dono está, pela query `?config=<id>` (o link é compartilhável e o Voltar do navegador fecha). `?config=` vazio é o índice: no
// celular, a lista das seções; no desktop, a primeira seção (Geral).
import { Activity, Bell, Bot, Hand, KeyRound, Layers, Lock, Plug, Settings, type LucideIcon } from 'lucide-react';

export const SETTINGS_SECTION_IDS = ['geral', 'agentes', 'conexoes', 'permissoes', 'regras', 'notificacoes', 'cofre', 'dados', 'seguranca'] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export interface SettingsSectionInfo {
  id: SettingsSectionId;
  label: string;
  /** O que a seção contém, em uma linha: aparece na lista do celular. */
  description: string;
  icon: LucideIcon;
  /** O bloco da lista do celular (passo 7 do plano do celular): 1 é o app e os agentes, 2 as regras e os avisos, 3 a conta e os dados. */
  block: 1 | 2 | 3;
}

export const SETTINGS_SECTIONS: readonly SettingsSectionInfo[] = [
  { id: 'geral', label: 'Geral', description: 'Gasto do mês, como te chamar, idioma, fuso, contexto e a Alma', icon: Settings, block: 1 },
  { id: 'agentes', label: 'Agentes', description: 'Lista, ajustes, criar e arquivados', icon: Bot, block: 1 },
  { id: 'conexoes', label: 'Conexões', description: 'OpenCode Go, Anthropic, Composio, pesquisa na web e Python', icon: Plug, block: 1 },
  { id: 'permissoes', label: 'Permissões', description: 'Regras globais de aprovação por ação', icon: Hand, block: 2 },
  { id: 'regras', label: 'Regras globais', description: 'O texto que todos os agentes seguem, com versões', icon: Layers, block: 2 },
  { id: 'notificacoes', label: 'Notificações', description: 'Este aparelho, dispositivos e avisos por agente', icon: Bell, block: 2 },
  { id: 'cofre', label: 'Cofre', description: 'Logins, senhas, PINs e notas seguras, com a senha só sua', icon: KeyRound, block: 2 },
  { id: 'dados', label: 'Atividade e armazenamento', description: 'Armazenamento, itens sem agente e execuções recentes', icon: Activity, block: 3 },
  { id: 'seguranca', label: 'Conta e segurança', description: 'Autenticador, sessões e sair', icon: Lock, block: 3 },
];

/** Nome do parâmetro da URL que abre o modal. */
export const SETTINGS_PARAM = 'config';
/** Parâmetro que abre, dentro da seção Agentes, o editor de um agente (`?config=agentes&agente=<id>`); vale só com essa seção. */
export const AGENT_PARAM = 'agente';
/** Parâmetro que abre, dentro da seção Conexões no celular, o detalhe de uma conexão (`?config=conexoes&conexao=<id>`); vale só com essa seção. */
export const CONNECTION_PARAM = 'conexao';

/**
 * Parâmetro que abre, dentro da seção Cofre, um item ou uma tela dela (`?config=cofre&item=<id>`, `novo-<tipo>`, `ajustes`; plano do cofre, "Telas"). O endereço
 * só leva ids: nome, usuário e senha nunca entram nele. Quem lê o valor é `vault/vault-route.ts`.
 */
export const VAULT_ITEM_PARAM = 'item';

/** O parâmetro do item aberto de cada seção que tem um (o agente em Agentes, a conexão em Conexões, o item no Cofre). */
const ITEM_PARAMS: Readonly<Partial<Record<SettingsSectionId, string>>> = { agentes: AGENT_PARAM, conexoes: CONNECTION_PARAM, cofre: VAULT_ITEM_PARAM };

/**
 * As conexões que a lista-resumo do celular abre (catálogo `cfgConexoes`): cada id mostra um cartão que já existe na seção Conexões, sozinho. É a fonte única do id
 * e do nome (título do cabeçalho do modal no detalhe); o desktop ignora o parâmetro e mostra os cartões todos.
 */
export const CONNECTIONS = [
  { id: 'opencode', label: 'OpenCode Go' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'composio', label: 'Composio' },
  { id: 'web', label: 'Pesquisa na web' },
  { id: 'python', label: 'Python' },
] as const;
export type ConnectionId = (typeof CONNECTIONS)[number]['id'];

/** Lê a conexão pedida pela query: `null` sem o parâmetro ou com um id desconhecido (a lista-resumo). */
export function connectionOf(value: string | null): (typeof CONNECTIONS)[number] | null {
  return CONNECTIONS.find((connection) => connection.id === value) ?? null;
}

/** Lê a seção pedida pela query: `null` sem o parâmetro (modal fechado), `'indice'` vazio ou desconhecido (lista no celular, Geral no desktop). */
export function settingsSectionOf(value: string | null): SettingsSectionId | 'indice' | null {
  if (value === null) return null;
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(value) ? (value as SettingsSectionId) : 'indice';
}

/**
 * Endereço que abre o modal sobre o caminho e a query atuais (preserva os outros parâmetros, como `?artefato=`). Sem `section`, o índice. É o `href` dos links de
 * Configurações em qualquer tela: o modal mora na casca e abre onde o dono está. `itemId` abre o item da seção que tem um: o editor do agente em Agentes, o detalhe
 * da conexão em Conexões, o item ou a tela do Cofre; em outra seção é ignorado. Trocar de seção (ou voltar à lista da seção) descarta o item aberto.
 */
export function settingsHref(pathname: string, search: string, section?: SettingsSectionId, itemId?: string): string {
  const params = new URLSearchParams(search);
  params.set(SETTINGS_PARAM, section ?? '');
  for (const [owner, name] of Object.entries(ITEM_PARAMS)) {
    if (owner === section && itemId) params.set(name, itemId);
    else params.delete(name);
  }
  return `${pathname}?${params.toString()}`;
}

/** O mesmo endereço sem o parâmetro do modal (fechar). */
export function withoutSettings(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete(SETTINGS_PARAM);
  for (const name of Object.values(ITEM_PARAMS)) params.delete(name);
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}
