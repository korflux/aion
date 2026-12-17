'use client';

// Perfil do agente (plano "agentes com perfil", passo 5; telas "Conversa e Tarefas" e "Perfil: …" de `docs/identidade/telas/08-agentes-com-perfil.html`): a Faísca viva
// do agente (A4) com o halo na cor dele (A5), o nome com o lápis de editar, o estado em texto e as quatro abas (Alma, a padrão; Tarefas, Aprovações e Biblioteca), com o
// nome escrito no desktop e o ícone no celular (com o nome só da aberta na tela própria); o nome da aba aberta é o título da seção (`profile-tabs.tsx`).
//
// Onde aparece: no desktop, como lateral de 380 px da conversa (`variant="panel"`, montado pelo `ConversationView`: ao lado na conversa larga, por cima na média); no
// celular, como tela própria em `/bots/[id]/perfil` (`variant="page"`), aberta pelo toque no agente do topo da conversa. É o mesmo componente nos dois.
// Na tela própria abaixo de 768 px (catálogo do celular, "Perfil do agente") o topo fica centrado com a Faísca de 72 px e o nome em 18, a engrenagem leva aos ajustes, as abas são uma pílula fixa ao rolar e a aberta mostra
// o nome.
//
// Movimento: só a Faísca do perfil e a do topo da conversa são vivas (respiram em qualquer estado); o toque nela dispara um pulo (`hop`). Com
// `prefers-reduced-motion` a regra global de globals.css zera as animações. O halo é a exceção registrada à UI-06 (o único degradê além do `grad-hero`).
import type { Bot, BotSummary } from '@aion/shared';
import { BookOpen, ListChecks, Pencil, Settings, ShieldCheck, Sparkles, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, type CSSProperties } from 'react';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { liveStateLine } from '@/components/bots/bot-display';
import { useLiveBots } from '@/components/bots/bots-store';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { ProfileTabPane, type ProfileTab } from './profile-tabs';
import { useSettingsHref } from '@/components/settings/use-settings-href';

/** As abas na ordem do design, com o ícone (o nome é o rótulo acessível e o título da seção). A Alma é a primeira e a aberta por padrão (M3 do plano do celular, também no desktop). */
export const PROFILE_TABS: readonly { id: ProfileTab; label: string; icon: LucideIcon }[] = [
  { id: 'alma', label: 'Alma', icon: Sparkles },
  { id: 'tarefas', label: 'Tarefas', icon: ListChecks },
  { id: 'aprovacoes', label: 'Aprovações', icon: ShieldCheck },
  { id: 'biblioteca', label: 'Biblioteca', icon: BookOpen },
];

/** A aba pedida no endereço (`?aba=`, usada pela folha do perfil na conversa do celular), ou a padrão quando falta ou não é uma aba. */
export function profileTabOf(value: string | null): ProfileTab {
  return PROFILE_TABS.find((item) => item.id === value)?.id ?? 'alma';
}

/**
 * Estado ao vivo do agente para o perfil: o mesmo `runState` da lista (store compartilhado, que se relê sozinho), ou, enquanto a lista não chegou, o que o bot
 * diz de si (arquivado dorme, senão livre). É a mesma regra do cabeçalho da conversa.
 */
export function useAgentLiveState(bot: Bot): Pick<BotSummary, 'runState' | 'archivedAt'> {
  const { bots } = useLiveBots();
  const item = bots.find((candidate) => candidate.id === bot.id);
  const archivedAt = item?.archivedAt ?? bot.archivedAt;
  return { runState: item?.runState ?? (archivedAt !== null ? 'sleep' : 'idle'), archivedAt };
}

/**
 * A Faísca viva do perfil, num halo na cor do agente (A5). O toque faz a Faísca pular (o contador remonta só o grupo animado). É decorativa: o nome e o estado
 * estão em texto logo abaixo, então o alvo do toque não entra na ordem do teclado nem no leitor de tela.
 */
function ProfileFaisca({ bot, size, state, compactOnMobile }: { bot: Bot; size: number; state: BotSummary['runState']; compactOnMobile: boolean }) {
  const [hops, setHops] = useState(0);
  return (
    <div
      aria-hidden
      onClick={() => setHops((value) => value + 1)}
      className={cn('profile-halo grid cursor-pointer place-items-center rounded-full', compactOnMobile && 'max-md:!size-[104px]')}
      style={{ '--bot': bot.color, width: size + 40, height: size + 40 } as CSSProperties}
    >
      {/* No celular a tela própria encolhe a Faísca para 72 px por CSS (o SVG escala pelo viewBox), sem trocar o desenho entre servidor e cliente. */}
      <BotAvatar owner={bot} size={size} state={state} alive hop={hops} className={compactOnMobile ? 'max-md:!size-[72px]' : undefined} />
    </div>
  );
}

interface ProfilePanelProps {
  bot: Bot;
  variant: 'panel' | 'page';
  /** Fecha o painel (só no desktop, `variant="panel"`). */
  onClose?: () => void;
  /** Endereço de um doc ou tabela aberto a partir da Biblioteca: no painel, a própria conversa com `?artefato=`; na tela própria, a página do artefato. */
  artifactHref: (target: { type: 'doc' | 'table'; id: string }) => string;
  /** A aba aberta ao montar (padrão: Alma). */
  initialTab?: ProfileTab;
}

/** Perfil completo: topo com a Faísca, o nome e o estado, a barra de abas e a aba aberta. Quem o monta dá o nome à região (o `aside` ao lado da conversa ou o `main` da tela própria). */
export function ProfilePanel({ bot, variant, onClose, artifactHref, initialTab = 'alma' }: ProfilePanelProps) {
  const settingsHref = useSettingsHref();
  const live = useAgentLiveState(bot);
  const line = liveStateLine(live);
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const panel = variant === 'panel';
  const tabId = (id: ProfileTab) => `perfil-${bot.id}-aba-${id}`;
  const paneId = `perfil-${bot.id}-secao`;

  return (
    <div className={cn('flex min-h-0 flex-col', panel ? 'h-full' : 'w-full')}>
      {/* Topo centrado em todo lugar; na tela própria do celular (catálogo, "Perfil do agente") a Faísca cai para 72 px e o nome para 18. */}
      <div className={cn('relative grid justify-items-center gap-x-3 gap-y-1 px-4 pb-3 pt-4', !panel && 'max-md:pt-1')}>
        {onClose ? (
          <Button variant="ghost" size="icon" aria-label="Fechar perfil" onClick={onClose} className="absolute right-2 top-2">
            <X className="size-4" strokeWidth={1.5} aria-hidden />
          </Button>
        ) : null}
        <div className="relative">
          <ProfileFaisca bot={bot} size={panel ? 72 : 112} state={live.runState} compactOnMobile={!panel} />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="secondary" size="icon" className={cn('absolute bottom-3 right-3 size-8 rounded-full', !panel && 'max-md:bottom-1 max-md:right-1')}>
                <Link href={settingsHref('agentes', bot.id)} aria-label={`Editar ${bot.name}`}>
                  {/* No celular a engrenagem (ajustes do agente, como na lista de Ajustes); o lápis fica no desktop. */}
                  <Pencil className={cn('size-3.5', !panel && 'max-md:hidden')} strokeWidth={1.5} aria-hidden />
                  {panel ? null : <Settings className="size-3.5 md:hidden" strokeWidth={1.5} aria-hidden />}
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Nome, cor e ajustes</TooltipContent>
          </Tooltip>
        </div>
        <h2 className="max-w-full truncate text-lg font-semibold text-fg" title={bot.name}>
          {bot.name}
        </h2>
        <p className={cn('flex items-center gap-1.5 text-xs font-medium', line.className)}>
          <span aria-hidden className="size-1.5 rounded-full bg-current" />
          {line.text}
        </p>
      </div>

      {/* Na tela própria do celular as abas são uma pílula (SegmentedControl do catálogo) fixa no topo ao rolar, com a aberta em `action` e o nome ao lado do ícone. */}
      <div
        role="tablist"
        aria-label={`Seções do perfil de ${bot.name}`}
        className={cn('mx-4 grid shrink-0 grid-cols-4 gap-1 rounded-md bg-surface p-1 md:grid-cols-[repeat(4,auto)]', !panel && 'max-md:sticky max-md:top-0 max-md:z-10 max-md:rounded-full max-md:border max-md:border-line max-md:shadow-[0_6px_8px_-6px_var(--color-app)]')}
      >
        {PROFILE_TABS.map(({ id, label, icon: Icon }) => {
          const selected = id === tab;
          const waiting = id === 'aprovacoes' && live.runState === 'waiting';
          return (
            <button
                  key={id}
                  type="button"
                  role="tab"
                  id={tabId(id)}
                  aria-selected={selected}
                  aria-controls={paneId}
                  aria-label={waiting ? `${label}, aguardando você` : label}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(id)}
                  onKeyDown={(event) => {
                    const index = PROFILE_TABS.findIndex((item) => item.id === tab);
                    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                    if (step === 0) return;
                    event.preventDefault();
                    const next = PROFILE_TABS[(index + step + PROFILE_TABS.length) % PROFILE_TABS.length]!;
                    setTab(next.id);
                    document.getElementById(tabId(next.id))?.focus();
                  }}
                  className={cn(
                    'relative flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-1 text-muted transition-colors hover:text-fg',
                    selected && 'bg-selected text-fg',
                    !panel && 'max-md:rounded-full',
                    selected && !panel && 'max-md:bg-action max-md:text-action-fg max-md:hover:text-action-fg',
                  )}
                >
                  <Icon className="size-4 shrink-0 md:hidden" strokeWidth={1.5} aria-hidden />
                  {/* No desktop só o nome (catálogo do web: as quatro cabem em 380 px); no celular o ícone e, na tela própria, o nome só da aberta. */}
                  <span aria-hidden className={cn('truncate text-[13px] font-medium max-md:text-xs', !(selected && !panel) && 'max-md:hidden')}>
                    {label}
                  </span>
                  {waiting ? <span aria-hidden className="absolute right-1 top-1 size-2 rounded-full bg-warning" /> : null}
                </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={paneId}
        aria-labelledby={tabId(tab)}
        className={cn('flex flex-col gap-5 px-4 pb-6 pt-4', panel ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain' : 'max-md:pb-24')}
      >
        <ProfileTabPane key={tab} tab={tab} bot={bot} runState={live.runState} artifactHref={artifactHref} />
      </div>
    </div>
  );
}
