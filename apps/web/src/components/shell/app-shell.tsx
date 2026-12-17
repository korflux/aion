'use client';

// Shell de navegação autenticado (UI-01; W1 e W2 do plano do web): no desktop, o trilho de 64 px (`icon-rail.tsx`), o painel de agentes nas telas de agente
// (`agents-panel.tsx`) e o conteúdo; abaixo de 768 px, o conteúdo com a barra inferior flutuante (`tab-bar.tsx`) nas telas de navegação e nada embaixo nas de
// tarefa. Quando a barra aparece, o conteúdo reserva o espaço dela (`TAB_BAR_RESERVE`); a regra de quando aparece é única, em `tab-bar-visibility.ts`, e o shell
// liga a leitura do teclado. Não há cabeçalho do shell no celular: cada tela desenha o próprio ("Voltar" para o pai fixo, ver `back-link.tsx`), então o shell só
// reserva a área segura do topo; a de baixo fica com a barra, ou com o composer e as telas quando não há barra.
//
// A troca desktop x mobile e os modos do painel (ao lado a partir de 1200 px, por cima de 768 a 1199) são CSS, então não há salto de layout nem divergência de
// hidratação. O JS guarda só a escolha do dono: painel recolhido (ao lado) e painel aberto por cima, este preso ao caminho em que abriu, para trocar de tela
// fechá-lo sem efeito. Ctrl+B (ou Cmd+B) alterna o painel do modo da largura atual; dentro de um editor rico (`contenteditable`) fica com o negrito do editor.
//
// Fundo (UI-06): o contêiner do shell é TRANSPARENTE de propósito. O fundo liso da página (`bg-app`) vem do `body` em globals.css; o trilho e o painel levam
// `bg-panel` (cor lisa), e o conteúdo mostra a página.
//
// Baseline mobile (design "Motion e baseline mobile"): altura em `100dvh` (acompanha a barra do navegador), área segura do topo aqui e a de baixo no composer e nas telas,
// `overscroll-behavior: none` na raiz e `contain` na área rolável.
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { PendingApprovalsProvider } from '@/components/approvals/pending-approvals';
import { SettingsModal } from '@/components/settings/settings-modal';
import { SettingsProvider } from '@/components/settings/settings-provider';
import { NotificationNotice } from '@/components/push/notification-notice';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { AGENTS_PANEL_INLINE_QUERY, AgentsPanel } from './agents-panel';
import { IconRail } from './icon-rail';
import { hasAgentsPanel } from './nav-destinations';
import { TAB_BAR_RESERVE, TabBar } from './tab-bar';
import { useKeyboardWatcher, useTabBar } from './tab-bar-visibility';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const withPanel = hasAgentsPanel(pathname);
  useKeyboardWatcher();
  const tabBar = useTabBar();

  const [collapsed, setCollapsed] = useState(false);
  // Caminho em que o painel foi aberto por cima: em outra tela ele já está fechado.
  const [overlayAt, setOverlayAt] = useState<string | null>(null);
  const overlayOpen = withPanel && overlayAt === pathname;

  const toggle = useCallback(() => {
    if (window.matchMedia(AGENTS_PANEL_INLINE_QUERY).matches) setCollapsed((value) => !value);
    else setOverlayAt((at) => (at === window.location.pathname ? null : window.location.pathname));
  }, []);
  const closeOverlay = useCallback(() => setOverlayAt(null), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'b') return;
      if (event.target instanceof HTMLElement && event.target.isContentEditable) return;
      if (!hasAgentsPanel(window.location.pathname) || !window.matchMedia('(min-width: 768px)').matches) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggle]);

  return (
    <TooltipProvider>
      <SettingsProvider>
      <PendingApprovalsProvider>
        <div className="flex h-dvh flex-col overflow-hidden overscroll-none pt-[env(safe-area-inset-top)] md:flex-row md:pt-0">
          <a
            href="#conteudo"
            className="sr-only z-50 rounded-md bg-action px-3 py-2 text-sm font-medium text-action-fg focus:not-sr-only focus:absolute focus:left-2 focus:top-2"
          >
            Pular para o conteúdo
          </a>

          {/* Desktop: trilho e, nas telas de agente, o painel (ao lado ou por cima, ver `agents-panel.tsx`). */}
          <div className="relative hidden md:flex">
            <IconRail
              onOpenAgentsPanel={withPanel && !overlayOpen ? toggle : undefined}
              openButtonOnlyWhenNarrow={!collapsed}
            />
            {withPanel ? <AgentsPanel collapsed={collapsed} overlayOpen={overlayOpen} onToggle={toggle} onCloseOverlay={closeOverlay} /> : null}
          </div>

          {/* O aviso "Ativar notificações" (T10) fica acima do conteúdo e some quando não há o que oferecer. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <NotificationNotice />
            <main id="conteudo" tabIndex={-1} className={cn('min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain', tabBar.visible && TAB_BAR_RESERVE)}>
              {children}
            </main>
            <TabBar />
          </div>
        </div>
        {/* O modal de Configurações mora na casca e abre sobre qualquer tela pela query `?config=`. */}
        <SettingsModal />
      </PendingApprovalsProvider>
      </SettingsProvider>
    </TooltipProvider>
  );
}
