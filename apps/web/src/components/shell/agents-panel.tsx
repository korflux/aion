'use client';

// Painel de agentes do desktop (W2 do plano do web; painel do catálogo `13-web.html`): 288 px, só nas telas de agente (`hasAgentsPanel`), com o título, "Novo
// agente", "Recolher painel" (Ctrl+B), a busca por nome e a lista (`bots/bots-panel.tsx`). Largura fixa: o redimensionamento antigo saiu com o catálogo.
//
// Dois modos, escolhidos só por CSS para o HTML do servidor e a hidratação concordarem (o `useMediaQuery` vale `false` no servidor):
//  - de 1200 px para cima, ao lado da coluna principal, aberto até o dono recolher (`collapsed`);
//  - de 768 a 1199 px, por cima do conteúdo, junto do trilho, só quando aberto (`overlayOpen`), com um fundo que fecha ao clicar; Esc também fecha, e
//    trocar de tela fecha (o estado é guardado com o caminho em `app-shell.tsx`).
// Ao abrir por cima, o foco vai para a busca.
import { PanelLeftClose, Plus, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BotsPanel } from '@/components/bots/bots-panel';
import { NewAgentDialog } from '@/components/bots/new-agent';
import { Button } from '@/components/ui/button';
import { Kbd, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';

/** A largura a partir da qual o painel fica ao lado da coluna principal (a mesma de `min-[1200px]:`). */
export const AGENTS_PANEL_INLINE_QUERY = '(min-width: 1200px)';

interface AgentsPanelProps {
  /** Recolhido pelo dono na largura em que o painel fica ao lado. */
  collapsed: boolean;
  /** Aberto por cima na largura média. */
  overlayOpen: boolean;
  /** Recolhe (ao lado) ou fecha (por cima): o mesmo gesto do Ctrl+B. */
  onToggle: () => void;
  onCloseOverlay: () => void;
}

function HeaderButton({ label, shortcut, onClick, children }: { label: string; shortcut?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} aria-keyshortcuts={shortcut?.replace('Ctrl', 'Control')} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function AgentsPanel({ collapsed, overlayOpen, onToggle, onCloseOverlay }: AgentsPanelProps) {
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!overlayOpen) return;
    search.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onCloseOverlay();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [overlayOpen, onCloseOverlay]);

  return (
    <>
      {overlayOpen ? <div aria-hidden onClick={onCloseOverlay} className="fixed inset-0 z-30 bg-black/40 min-[1200px]:hidden" /> : null}
      <aside
        aria-labelledby="painel-agentes-titulo"
        className={cn(
          'hidden w-72 shrink-0 flex-col border-r border-line bg-panel',
          !collapsed && 'min-[1200px]:flex',
          overlayOpen && 'max-[1199px]:absolute max-[1199px]:inset-y-0 max-[1199px]:left-16 max-[1199px]:z-40 max-[1199px]:flex max-[1199px]:shadow-float',
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-1 pl-4 pr-2">
          <h2 id="painel-agentes-titulo" className="flex-1 text-[15px] font-semibold text-fg">
            Agentes
          </h2>
          <HeaderButton label="Novo agente" onClick={() => setCreating(true)}>
            <Plus className="size-4" strokeWidth={1.5} aria-hidden />
          </HeaderButton>
          {/* Por cima, o mesmo botão fecha; ao lado, recolhe. Os dois são o Ctrl+B. */}
          <span className="min-[1200px]:hidden">
            <HeaderButton label="Fechar painel" shortcut="Esc" onClick={onCloseOverlay}>
              <X className="size-4" strokeWidth={1.5} aria-hidden />
            </HeaderButton>
          </span>
          <span className="max-[1199px]:hidden">
            <HeaderButton label="Recolher painel" shortcut="Ctrl+B" onClick={onToggle}>
              <PanelLeftClose className="size-4" strokeWidth={1.5} aria-hidden />
            </HeaderButton>
          </span>
        </div>
        <label className="relative mx-3 mb-2 block">
          <span className="sr-only">Buscar agente</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" strokeWidth={1.5} aria-hidden />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar agente"
            className="h-9 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-sm text-fg placeholder:text-subtle"
          />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
          <BotsPanel query={query} />
        </div>
      </aside>
      {creating ? <NewAgentDialog open onOpenChange={setCreating} /> : null}
    </>
  );
}
