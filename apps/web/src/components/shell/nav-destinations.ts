// Destinos da navegação principal (UI-01; catálogos `12-celular-e-app.html` e `13-web.html`): Início, Agentes, Aprovações e Ajustes, os mesmos na barra
// inferior do celular (`tab-bar.tsx`) e no trilho do desktop (`icon-rail.tsx`). Fonte única de nome, ícone e destino de cada um.
//
// Ajustes não é rota: abre o modal `?config=` sobre a tela atual (UI-02), então fica fora de `NAV_DESTINATIONS` e cada barra monta o link com `settingsHref`.
// Qual destino a rota marca é diferente nas duas larguras: no celular a barra some nas telas de tarefa (`tabBarFor` em `mobile-nav.ts`); no desktop o trilho
// está sempre visível e marca o destino a que a tela pertence (`destinationFor`), que também decide se o painel de agentes aparece (`hasAgentsPanel`).
import { Bot, House, Settings, ShieldCheck, type LucideIcon } from 'lucide-react';

export type DestinationId = 'inicio' | 'agentes' | 'aprovacoes';

export interface NavDestination {
  id: DestinationId;
  label: string;
  href: string;
  icon: LucideIcon;
}

export const NAV_DESTINATIONS: readonly NavDestination[] = [
  { id: 'inicio', label: 'Início', href: '/', icon: House },
  { id: 'agentes', label: 'Agentes', href: '/bots', icon: Bot },
  { id: 'aprovacoes', label: 'Aprovações', href: '/pendencias', icon: ShieldCheck },
];

export const SETTINGS_DESTINATION = { label: 'Ajustes', icon: Settings } as const;

/**
 * Destino do trilho do desktop para a rota. Telas de agente (conversa, perfil e páginas dele, tarefas) e os itens abertos (doc, tabela) ficam em Agentes;
 * `/configuracoes/arquivos` e rotas fora do mapa não marcam destino (Ajustes acende só com o modal aberto).
 */
export function destinationFor(pathname: string): DestinationId | null {
  if (pathname === '/') return 'inicio';
  if (pathname === '/pendencias') return 'aprovacoes';
  if (/^\/(?:bots|docs|tabelas|rotinas)(?:\/|$)/.test(pathname)) return 'agentes';
  return null;
}

/** O painel de agentes aparece só nas telas de agente (W2 do plano do web): no Início a lista já está no corpo da página. */
export function hasAgentsPanel(pathname: string): boolean {
  return destinationFor(pathname) === 'agentes';
}
