// As 8 seções do modal de Configurações (plano "agentes com perfil", UI-02 revista): FONTE ÚNICA da ordem, do id, do nome, da descrição e do ícone. O modal
// (`settings-modal.tsx`) desenha a navegação e a lista do celular a partir daqui, e `next.config.ts` (`SETTINGS_REDIRECTS`) leva as rotas antigas de
// `/configuracoes/*` a `?config=<id>`; `settings-sections.test.ts` confere que todo destino é uma destas seções.
//
// O modal abre sobre a tela em que o dono está, pela query `?config=<id>` (o link é compartilhável e o Voltar do navegador fecha). `?config=` vazio é o índice: no
// celular, a lista das seções; no desktop, a primeira seção (Geral).
import { Activity, Bell, Bot, Hand, Layers, Lock, Plug, Settings, type LucideIcon } from 'lucide-react';

export const SETTINGS_SECTION_IDS = ['geral', 'agentes', 'conexoes', 'permissoes', 'regras', 'notificacoes', 'dados', 'seguranca'] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export interface SettingsSectionInfo {
  id: SettingsSectionId;
  label: string;
  /** O que a seção contém, em uma linha: aparece na lista do celular. */
  description: string;
  icon: LucideIcon;
}

export const SETTINGS_SECTIONS: readonly SettingsSectionInfo[] = [
  { id: 'geral', label: 'Geral', description: 'Gasto do mês, como te chamar, idioma, fuso, contexto e a Alma', icon: Settings },
  { id: 'agentes', label: 'Agentes', description: 'Lista, ajustes, criar e arquivados', icon: Bot },
  { id: 'conexoes', label: 'Conexões', description: 'OpenCode Go, Anthropic, Composio, pesquisa na web e Python', icon: Plug },
  { id: 'permissoes', label: 'Permissões', description: 'Regras globais de aprovação por ação', icon: Hand },
  { id: 'regras', label: 'Regras globais', description: 'O texto que todos os agentes seguem, com versões', icon: Layers },
  { id: 'notificacoes', label: 'Notificações', description: 'Este aparelho, dispositivos e avisos por agente', icon: Bell },
  { id: 'dados', label: 'Atividade e armazenamento', description: 'Armazenamento, itens sem agente e execuções recentes', icon: Activity },
  { id: 'seguranca', label: 'Conta e segurança', description: 'Autenticador, sessões e sair', icon: Lock },
];

/** Nome do parâmetro da URL que abre o modal. */
export const SETTINGS_PARAM = 'config';
/** Parâmetro que abre, dentro da seção Agentes, o editor de um agente (`?config=agentes&agente=<id>`); vale só com essa seção. */
export const AGENT_PARAM = 'agente';

/** Lê a seção pedida pela query: `null` sem o parâmetro (modal fechado), `'indice'` vazio ou desconhecido (lista no celular, Geral no desktop). */
export function settingsSectionOf(value: string | null): SettingsSectionId | 'indice' | null {
  if (value === null) return null;
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(value) ? (value as SettingsSectionId) : 'indice';
}

/**
 * Endereço que abre o modal sobre o caminho e a query atuais (preserva os outros parâmetros, como `?artefato=`). Sem `section`, o índice. É o `href` dos links de
 * Configurações em qualquer tela: o modal mora na casca e abre onde o dono está. `agentId` abre o editor desse agente na seção Agentes; trocar de seção (ou voltar à
 * lista dos agentes) descarta o agente aberto.
 */
export function settingsHref(pathname: string, search: string, section?: SettingsSectionId, agentId?: string): string {
  const params = new URLSearchParams(search);
  params.set(SETTINGS_PARAM, section ?? '');
  if (section === 'agentes' && agentId) params.set(AGENT_PARAM, agentId);
  else params.delete(AGENT_PARAM);
  return `${pathname}?${params.toString()}`;
}

/** O mesmo endereço sem o parâmetro do modal (fechar). */
export function withoutSettings(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete(SETTINGS_PARAM);
  params.delete(AGENT_PARAM);
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}
