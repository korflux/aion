'use client';

// Trilho de navegação do desktop (UI-01 revista; W1 do plano do web; Rail do catálogo `13-web.html`): 64 px, a Faísca do Aion no topo (decorativa), os destinos
// de `nav-destinations.ts` só com ícones de 20 px e, no pé, o Cofre e Ajustes. O nome fica na dica e no nome acessível; o destino ativo vira uma pílula clara de 44 × 40
// (`action` com `action-fg`, como a aba ativa da barra do celular). Aprovações leva o número de pendentes e Agentes, a bolinha de não lido, os dois no ícone e
// dentro do nome acessível ("Aprovações, 2 pendentes"). Ajustes abre o modal `?config=` sobre a tela atual e fica marcado enquanto ele está aberto. Com uma
// alteração não salva na tela (o formulário do cofre), o clique pergunta antes de sair (`guardLinkClick`).
//
// Com o painel de agentes fechado numa tela de agente, o trilho mostra "Abrir painel de agentes" logo abaixo de Agentes: é o único lugar comum a todas as
// telas de agente (conversa, perfil, doc, tabela), cada uma com o próprio cabeçalho. Ctrl+B faz o mesmo de qualquer lugar (`app-shell.tsx`).
import { PanelLeftOpen } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, type ReactNode } from 'react';
import { badgeText } from '@/components/approvals/approvals-state';
import { usePendingApprovals } from '@/components/approvals/pending-approvals';
import { Faisca } from '@/components/mascot/faisca';
import { guardLinkClick } from '@/components/settings/leave-guard';
import { SETTINGS_PARAM, settingsHref } from '@/components/settings/settings-sections';
import { Count } from '@/components/ui/count';
import { Kbd, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { UNREAD_NAV_SUFFIX, UnreadDot } from '@/components/ui/unread-dot';
import { cn } from '@/lib/cn';
import { NAV_DESTINATIONS, SETTINGS_DESTINATION, destinationFor, type NavDestination } from './nav-destinations';
import { useUnreadSections } from './use-unread-sections';

const PILL = 'relative flex h-10 w-11 items-center justify-center rounded-full transition-colors';
const ITEM = 'group flex w-14 justify-center rounded-full py-0.5 text-muted outline-none focus-visible:ring-2 focus-visible:ring-focus';

/** Item do trilho: link com dica à direita, pílula clara quando ativo e hover no fundo da pílula. */
function RailItem({
  href,
  label,
  icon: Icon,
  active,
  badge = 0,
  unread = false,
  keepScroll = false,
}: Omit<NavDestination, 'id'> & { active: boolean; badge?: number; unread?: boolean; keepScroll?: boolean }) {
  const router = useRouter();
  const badgeLabel = badgeText(badge);
  const name = `${label}${badgeLabel ? `, ${badge} ${badge === 1 ? 'pendente' : 'pendentes'}` : ''}${unread ? UNREAD_NAV_SUFFIX : ''}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href}
          scroll={keepScroll ? false : undefined}
          onClick={(event) => guardLinkClick(event, () => router.push(href, { scroll: !keepScroll }))}
          aria-label={name} aria-current={active ? 'page' : undefined} className={cn(ITEM, active && 'text-fg')}>
          <span className={cn(PILL, active ? 'bg-action text-action-fg' : 'group-hover:bg-surface-hover group-hover:text-fg')}>
            <Icon className="size-5" strokeWidth={1.5} aria-hidden />
            {badgeLabel ? (
              <Count data-testid="approvals-badge" className={cn('absolute -right-1 -top-1 ring-2', active ? 'ring-action' : 'ring-panel')}>
                {badgeLabel}
              </Count>
            ) : null}
            {unread && !badgeLabel ? <UnreadDot className={cn('absolute right-1.5 top-1.5 ring-2', active ? 'ring-action' : 'ring-panel')} /> : null}
          </span>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Botão do trilho que não navega (abrir o painel de agentes), com a mesma pílula e dica com atalho. */
function RailButton({
  label,
  shortcut,
  onClick,
  className,
  children,
}: {
  label: string;
  shortcut: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} aria-keyshortcuts={shortcut.replace('Ctrl', 'Control')} onClick={onClick} className={cn(ITEM, className)}>
          <span className={cn(PILL, 'group-hover:bg-surface-hover group-hover:text-fg')}>{children}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">
        {label} <Kbd>{shortcut}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

interface IconRailProps {
  /** A tela tem painel de agentes e ele não está aberto por cima: mostra o botão que o abre. */
  onOpenAgentsPanel?: () => void;
  /** O painel está aberto ao lado a partir de 1200 px: o botão só aparece abaixo disso, onde o painel abre por cima. */
  openButtonOnlyWhenNarrow?: boolean;
}

export function IconRail({ onOpenAgentsPanel, openButtonOnlyWhenNarrow = false }: IconRailProps) {
  const pathname = usePathname();
  const params = useSearchParams();
  const pendingApprovals = usePendingApprovals();
  const unread = useUnreadSections();
  const settingsOpen = params.has(SETTINGS_PARAM);
  // Com o modal aberto, só Ajustes fica marcado: é a tela que o dono está vendo.
  const active = settingsOpen ? null : destinationFor(pathname);
  return (
    <nav aria-label="Navegação principal" className="flex w-16 shrink-0 flex-col items-center gap-1 border-r border-line bg-panel py-3">
      <span className="mb-3 grid size-10 place-items-center" aria-hidden>
        <Faisca size={28} still />
      </span>
      {NAV_DESTINATIONS.filter((destination) => !destination.foot).map((destination) => (
        <Fragment key={destination.id}>
          <RailItem
            href={destination.href}
            label={destination.label}
            icon={destination.icon}
            active={active === destination.id}
            badge={destination.id === 'aprovacoes' ? pendingApprovals : 0}
            unread={destination.id === 'agentes' && unread.bots}
          />
          {destination.id === 'agentes' && onOpenAgentsPanel ? (
            <RailButton
              label="Abrir painel de agentes"
              shortcut="Ctrl+B"
              onClick={onOpenAgentsPanel}
              className={openButtonOnlyWhenNarrow ? 'min-[1200px]:hidden' : undefined}
            >
              <PanelLeftOpen className="size-[18px]" strokeWidth={1.5} aria-hidden />
            </RailButton>
          ) : null}
        </Fragment>
      ))}
      <div className="mt-auto flex flex-col gap-1">
        {NAV_DESTINATIONS.filter((destination) => destination.foot).map((destination) => (
          <RailItem key={destination.id} href={destination.href} label={destination.label} icon={destination.icon} active={active === destination.id} />
        ))}
        <RailItem
          href={settingsHref(pathname, params.toString())}
          label={SETTINGS_DESTINATION.label}
          icon={SETTINGS_DESTINATION.icon}
          active={settingsOpen}
          keepScroll
        />
      </div>
    </nav>
  );
}
