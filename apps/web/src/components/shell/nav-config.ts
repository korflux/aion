// Inventário da navegação do shell (F17): seções da barra de ícones e o painel de subopções de cada uma.
//
// Fonte única de "quais seções existem". Desde o plano "agentes com perfil" a barra tem a estrela (Início, em `icon-rail.tsx`), Agentes e Configurações: Tarefas,
// Aprovações, Biblioteca e Alma vivem no perfil de cada agente, e o Chat geral saiu (passo 8). O painel de Agentes também aparece no Início (`panelSectionForPath`),
// onde a lista à esquerda é a porta para cada agente.
// Configurações não é seção: é o modal `?config=` (`settings/settings-modal.tsx`), aberto pelo link da base da barra (`icon-rail.tsx`) sobre a tela em que o dono está.
import { Bot, Plus, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { BotsPanel } from '@/components/bots/bots-panel';
import { NewAgentDialog } from '@/components/bots/new-agent';

export interface SectionPanelConfig {
  title: string;
  /** Ação principal da seção, como botão de ícone no topo do painel (ex.: novo agente). */
  /** A ação do título do painel: um link (`href`) ou um diálogo (`Dialog`, como o "Novo agente"). */
  action?: { label: string; icon: LucideIcon } & ({ href: string } | { Dialog: ComponentType<{ open: boolean; onOpenChange: (open: boolean) => void }> });
  /** Corpo do painel (a lista dinâmica da seção). */
  Content: ComponentType;
}

export interface NavSection {
  /** Primeiro segmento da URL da seção (`/bots/...` -> `bots`). */
  id: 'bots';
  label: string;
  /** Destino do ícone da barra. */
  href: string;
  icon: LucideIcon;
  panel: SectionPanelConfig;
}

const AGENTS_SECTION: NavSection = {
  id: 'bots',
  label: 'Agentes',
  href: '/bots',
  icon: Bot,
  panel: {
    title: 'Agentes',
    action: { Dialog: NewAgentDialog, label: 'Novo agente', icon: Plus },
    Content: BotsPanel,
  },
};

export const NAV_SECTIONS: readonly NavSection[] = [AGENTS_SECTION];

/** Seção ativa para um caminho (pelo primeiro segmento), ou `null` fora de qualquer seção: é o ícone marcado na barra. */
export function sectionForPath(pathname: string): NavSection | null {
  const segment = pathname.split('/')[1];
  return NAV_SECTIONS.find((section) => section.id === segment) ?? null;
}

/** Seção cujo painel aparece ao lado da barra: a ativa e, no Início (que não marca ícone, porque a estrela já o marca), a lista de agentes. */
export function panelSectionForPath(pathname: string): NavSection | null {
  return sectionForPath(pathname) ?? (pathname === '/' ? AGENTS_SECTION : null);
}
