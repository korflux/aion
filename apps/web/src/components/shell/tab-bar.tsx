'use client';

// Barra inferior do celular (UI-01; TabBar do catálogo `docs/identidade/telas/12-celular-e-app.html`): Início, Agentes, Aprovações, Cofre e Ajustes (`nav-destinations.ts`). Só existe abaixo de
// 768 px. Aparece nas telas de navegação, com a aba do pai ativa, e some nas de tarefa, em edição e com o teclado aberto (`useTabBar`, fonte única da regra).
// Cápsula flutuante de 60 px a 12 px das laterais e acima da área segura (`--tabbar-bottom`), com `shadow-float`; o conteúdo reserva o espaço dela
// (`TAB_BAR_RESERVE`). Só ícones: a aba ativa vira uma pílula clara (`action` com `action-fg`) com o nome; as inativas mostram só o ícone em `text-tabbar`
// (contraste provado em `tokens-contrast.test.ts`), e o nome de todas fica no nome acessível. Fica acima do conteúdo (z 55) e abaixo das folhas e diálogos (z 60).
// Ajustes não é rota: abre o modal `?config=` sobre a aba atual (UI-02) e fica marcada enquanto ele está aberto. Aprovações leva o número de pendentes e Agentes, a
// bolinha de não lido, os dois com anel na cor da barra e dentro do nome acessível, como no trilho do desktop (`icon-rail.tsx`). Com uma alteração não salva na
// tela, o toque pergunta antes de sair (`guardLinkClick`).
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { NAV_DESTINATIONS, SETTINGS_DESTINATION } from './nav-destinations';
import { useTabBar } from './tab-bar-visibility';
import { badgeText } from '@/components/approvals/approvals-state';
import { usePendingApprovals } from '@/components/approvals/pending-approvals';
import { guardLinkClick } from '@/components/settings/leave-guard';
import { SETTINGS_PARAM, settingsHref } from '@/components/settings/settings-sections';
import { UNREAD_NAV_SUFFIX, UnreadDot } from '@/components/ui/unread-dot';
import { cn } from '@/lib/cn';
import { useUnreadSections } from './use-unread-sections';
import { Count } from '@/components/ui/count';

interface TabProps {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  badge?: number;
  unread?: boolean;
  /** Ajustes troca só a query (abre o modal): sem rolar a tela de baixo. */
  keepScroll?: boolean;
}

function Tab({ href, label, icon: Icon, active, badge = 0, unread = false, keepScroll = false }: TabProps) {
  const router = useRouter();
  const badgeLabel = badgeText(badge);
  const name = `${label}${badgeLabel ? `, ${badge} ${badge === 1 ? 'pendente' : 'pendentes'}` : ''}${unread ? UNREAD_NAV_SUFFIX : ''}`;
  return (
    <Link
      href={href}
      scroll={keepScroll ? false : undefined}
      onClick={(event) => guardLinkClick(event, () => router.push(href, { scroll: !keepScroll }))}
      aria-label={name}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-12 min-w-0 items-center justify-center gap-1.5 rounded-full text-tabbar-fg outline-none transition-[flex-grow] focus-visible:ring-2 focus-visible:ring-focus',
        active ? 'flex-[1.9] bg-action px-3 text-[13px]/none font-semibold text-action-fg' : 'flex-1',
      )}
    >
      {/* Contador e bolinha ficam no ícone, nunca sobre o nome. */}
      <span className="relative flex shrink-0">
        <Icon className="size-5" strokeWidth={1.5} aria-hidden />
        {badgeLabel ? (
          <Count data-testid="tabbar-approvals-badge" className={cn('absolute -top-2 -right-3 ring-2', active ? 'ring-action' : 'ring-tabbar')}>
            {badgeLabel}
          </Count>
        ) : null}
        {unread ? <UnreadDot className={cn('absolute -top-0.5 -right-1 ring-2', active ? 'ring-action' : 'ring-tabbar')} /> : null}
      </span>
      {active ? <span aria-hidden className={cn('truncate', badgeLabel && 'pl-2.5')}>{label}</span> : null}
    </Link>
  );
}

/** Espaço que o conteúdo reserva no fim para a barra não cobrir a última linha: a barra (60), o espaço até a borda e 8 de folga. */
export const TAB_BAR_RESERVE = 'max-md:pb-[calc(var(--tabbar-bottom)+68px)]';

/**
 * `inSettings`: a instância desenhada DENTRO do modal de Configurações. O modal é um diálogo do Radix, que torna inerte tudo fora dele; por isso, com o modal
 * aberto, a barra do shell sai e a do modal entra, e o toque nas abas continua funcionando.
 */
export function TabBar({ inSettings = false }: { inSettings?: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const pendingApprovals = usePendingApprovals();
  const unread = useUnreadSections();
  const { tab, visible } = useTabBar();
  // Com o modal aberto só a instância de dentro dele aparece; sem modal, a do shell (inclusive com Ajustes ativa, como em `/configuracoes/arquivos`).
  if (tab === null || params.has(SETTINGS_PARAM) !== inSettings) return null;
  // Teclado aberto ou tela em edição escondem a barra só por CSS, sem tirá-la do DOM: o foco do diálogo do Radix (FocusScope) trata a remoção de um nó, com o
  // foco em trânsito, como perda de foco e o puxa para o próprio diálogo, o que tirava o foco do campo que acabou de recebê-lo.
  return (
    <nav
      aria-label="Navegação principal"
      hidden={!visible}
      className="fixed inset-x-3 bottom-(--tabbar-bottom) z-[55] flex h-[60px] items-center gap-1 rounded-full border border-tabbar-line bg-tabbar px-1.5 shadow-float md:hidden"
    >
      {NAV_DESTINATIONS.map((destination) => (
        <Tab
          key={destination.id}
          href={destination.href}
          label={destination.label}
          icon={destination.icon}
          active={tab === destination.id}
          badge={destination.id === 'aprovacoes' ? pendingApprovals : 0}
          unread={destination.id === 'agentes' && unread.bots}
        />
      ))}
      <Tab
        href={settingsHref(pathname, params.toString())}
        label={SETTINGS_DESTINATION.label}
        icon={SETTINGS_DESTINATION.icon}
        active={tab === 'ajustes'}
        keepScroll
      />
    </nav>
  );
}
