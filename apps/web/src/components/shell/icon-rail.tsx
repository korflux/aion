'use client';

// Barra de ícones (56 px): a estrela da marca no topo (link "Início", phase 5 T5), Agentes e Configurações fixa na base. Todo ícone é icon-only,
// com `aria-label`, tooltip à direita (400 ms), área de 40 px, foco visível e `aria-current="page"` no ativo.
// Agentes leva a bolinha de não lido (phase 3, F4/A7) com anel na cor do fundo da barra; Agentes leva também o número de aprovações pendentes (a
// aprovação de cada agente fica na aba Aprovações do perfil dele; o "Aguardando você" do Início reúne todas), que vence a bolinha no mesmo canto. A barra é TRANSPARENTE de propósito (phase 5, T8): ela mostra o
// fundo liso da página (UI-06); só o painel ao lado leva `bg-panel`. O número e a bolinha entram no nome acessível ("Agentes, 2 pendentes"); o tooltip fica só o nome.
import { PanelLeftOpen, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { badgeText } from '@/components/approvals/approvals-state';
import { usePendingApprovals } from '@/components/approvals/pending-approvals';
import { BrandStar } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { UNREAD_NAV_SUFFIX, UnreadDot } from '@/components/ui/unread-dot';
import { SETTINGS_PARAM, settingsHref } from '@/components/settings/settings-sections';
import { cn } from '@/lib/cn';
import { NAV_SECTIONS, type NavSection } from './nav-config';
import { useUnreadSections } from './use-unread-sections';

interface IconRailProps {
  /** Ícone marcado (a seção da URL). */
  active: NavSection | null;
  /** Há painel para reabrir (a seção do painel, que no Início é a de Agentes sem marcar o ícone). */
  hasPanel?: boolean;
  /** Mostra o botão de reabrir o painel quando ele está recolhido (desktop). */
  panelCollapsed?: boolean;
  onExpandPanel?: () => void;
}

/** Link de seção com nome acessível, seleção corrente e indicadores independentes de leitura e aprovação. */
function RailLink({
  section,
  isActive,
  badge = 0,
  unread = false,
}: {
  section: NavSection;
  isActive: boolean;
  badge?: number;
  /** Algum item da seção tem novidade não lida (só Agentes). */
  unread?: boolean;
}) {
  const Icon = section.icon;
  const badgeLabel = badgeText(badge);
  // O número e a novidade entram no nome acessível (o círculo visual é só um reforço), os dois juntos quando há os dois, porque na tela o número cobre a
  // bolinha: "Agentes, 3 pendentes", "Agentes, há novidades não lidas", "Agentes, 3 pendentes, há novidades não lidas".
  const name = `${section.label}${badgeLabel ? `, ${badge} ${badge === 1 ? 'pendente' : 'pendentes'}` : ''}${unread ? UNREAD_NAV_SUFFIX : ''}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={section.href}
          aria-label={name}
          aria-current={isActive ? 'page' : undefined}
          className={cn(
            'relative flex size-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-fg active:bg-selected',
            isActive && 'bg-selected text-fg',
          )}
        >
          <Icon className="size-[18px]" strokeWidth={1.5} aria-hidden />
          {badgeLabel ? (
            <span
              aria-hidden
              data-testid="approvals-badge"
              className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[11px]/none font-semibold text-action-fg"
            >
              {badgeLabel}
            </span>
          ) : null}
          {unread && !badgeLabel ? <UnreadDot className="absolute right-0.5 top-0.5 ring-2 ring-app" /> : null}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">{section.label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A estrela da marca no topo: abre o Início (`/`), que não tem painel (design "Shell desktop"). É marca, não ícone genérico: só aparece aqui. Mesmo alvo de 40 px,
 * foco visível e tooltip dos demais itens; `aria-current="page"` só no próprio Início (a seção ativa das demais vem de `active`).
 */
function HomeLink() {
  const atHome = usePathname() === '/';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href="/"
          aria-label="Início"
          aria-current={atHome ? 'page' : undefined}
          className={cn(
            'mb-3 flex size-10 items-center justify-center rounded-md transition-colors hover:bg-surface-hover active:bg-selected',
            atHome && 'bg-selected',
          )}
        >
          <BrandStar size={24} />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">Início</TooltipContent>
    </Tooltip>
  );
}

/**
 * Configurações, fixa na base da barra: abre o modal (`?config=`) sobre a tela atual, mantendo os outros parâmetros. Marcada enquanto o modal está aberto.
 */
function SettingsRailLink() {
  const pathname = usePathname();
  const params = useSearchParams();
  const open = params.has(SETTINGS_PARAM);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={settingsHref(pathname, params.toString())}
          scroll={false}
          aria-label="Configurações"
          aria-current={open ? 'page' : undefined}
          className={cn(
            'flex size-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-fg active:bg-selected',
            open && 'bg-selected text-fg',
          )}
        >
          <Settings className="size-[18px]" strokeWidth={1.5} aria-hidden />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">Configurações</TooltipContent>
    </Tooltip>
  );
}

/** Navegação desktop com ações estáveis; o painel recolhido pode ser reaberto sem trocar de seção. */
export function IconRail({ active, hasPanel = false, panelCollapsed = false, onExpandPanel }: IconRailProps) {
  const pendingApprovals = usePendingApprovals();
  const unread = useUnreadSections();
  return (
    <nav aria-label="Seções" className="flex w-14 shrink-0 flex-col items-center gap-1 py-3">
      <HomeLink />
      {panelCollapsed && hasPanel && onExpandPanel ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Expandir painel" onClick={onExpandPanel} className="mb-2">
              <PanelLeftOpen className="size-4" strokeWidth={1.5} aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">Expandir painel</TooltipContent>
        </Tooltip>
      ) : null}
      {NAV_SECTIONS.map((section) => (
        <RailLink
          key={section.id}
          section={section}
          isActive={active?.id === section.id}
          badge={section.id === 'bots' ? pendingApprovals : 0}
          unread={section.id === 'bots' && unread.bots}
        />
      ))}
      <div className="mt-auto flex flex-col items-center gap-1">
        <SettingsRailLink />
      </div>
    </nav>
  );
}
