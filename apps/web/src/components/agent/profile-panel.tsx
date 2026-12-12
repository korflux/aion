'use client';

// Perfil do agente (plano "agentes com perfil", passo 5; telas "Conversa e Tarefas" e "Perfil: …" de `docs/identidade/telas/08-agentes-com-perfil.html`): a Faísca viva
// do agente (A4) com o halo na cor dele (A5), o nome com o lápis de editar, o estado em texto e as quatro abas (Tarefas, Aprovações, Biblioteca e Alma), só com
// ícone e nome acessível; o nome da aba aberta é o título da seção (`profile-tabs.tsx`).
//
// Onde aparece: no desktop, como painel ao lado da conversa (`variant="panel"`, montado pelo `ConversationView` com a conversa larga o bastante); no celular e na
// conversa estreita, como tela própria em `/bots/[id]/perfil` (`variant="page"`), aberta pelo toque no agente do topo da conversa. É o mesmo componente nos dois.
//
// Movimento: só a Faísca do perfil e a do topo da conversa são vivas (respiram em qualquer estado); o toque nela dispara um pulo (`hop`). Com
// `prefers-reduced-motion` a regra global de globals.css zera as animações. O halo é a exceção registrada à UI-06 (o único degradê além do `grad-hero`).
import type { Bot, BotSummary } from '@aion/shared';
import { BookOpen, ListChecks, Pencil, ShieldCheck, Sparkles, X, type LucideIcon } from 'lucide-react';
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

/** As abas na ordem do design, com o ícone (o nome é o rótulo acessível e o título da seção). */
export const PROFILE_TABS: readonly { id: ProfileTab; label: string; icon: LucideIcon }[] = [
  { id: 'tarefas', label: 'Tarefas', icon: ListChecks },
  { id: 'aprovacoes', label: 'Aprovações', icon: ShieldCheck },
  { id: 'biblioteca', label: 'Biblioteca', icon: BookOpen },
  { id: 'alma', label: 'Alma', icon: Sparkles },
];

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
function ProfileFaisca({ bot, size, state }: { bot: Bot; size: number; state: BotSummary['runState'] }) {
  const [hops, setHops] = useState(0);
  return (
    <div
      aria-hidden
      onClick={() => setHops((value) => value + 1)}
      className="profile-halo grid cursor-pointer place-items-center rounded-full"
      style={{ '--bot': bot.color, width: size + 40, height: size + 40 } as CSSProperties}
    >
      <BotAvatar owner={bot} size={size} state={state} alive hop={hops} />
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
}

/** Perfil completo: topo com a Faísca, o nome e o estado, a barra de abas e a aba aberta. Quem o monta dá o nome à região (o `aside` ao lado da conversa ou o `main` da tela própria). */
export function ProfilePanel({ bot, variant, onClose, artifactHref }: ProfilePanelProps) {
  const settingsHref = useSettingsHref();
  const live = useAgentLiveState(bot);
  const line = liveStateLine(live);
  const [tab, setTab] = useState<ProfileTab>('tarefas');
  const panel = variant === 'panel';
  const tabId = (id: ProfileTab) => `perfil-${bot.id}-aba-${id}`;
  const paneId = `perfil-${bot.id}-secao`;

  return (
    <div className={cn('flex min-h-0 flex-col', panel ? 'h-full' : 'w-full')}>
      <div className="relative flex flex-col items-center gap-1 px-4 pb-3 pt-4">
        {onClose ? (
          <Button variant="ghost" size="icon" aria-label="Fechar perfil" onClick={onClose} className="absolute right-2 top-2">
            <X className="size-4" strokeWidth={1.5} aria-hidden />
          </Button>
        ) : null}
        <div className="relative">
          <ProfileFaisca bot={bot} size={panel ? 88 : 112} state={live.runState} />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="secondary" size="icon" className="absolute bottom-3 right-3 size-8 rounded-full">
                <Link href={settingsHref('agentes', bot.id)} aria-label={`Editar ${bot.name}`}>
                  <Pencil className="size-3.5" strokeWidth={1.5} aria-hidden />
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

      <div role="tablist" aria-label={`Seções do perfil de ${bot.name}`} className="mx-4 grid shrink-0 grid-cols-4 gap-1 rounded-md bg-surface p-1">
        {PROFILE_TABS.map(({ id, label, icon: Icon }) => {
          const selected = id === tab;
          const waiting = id === 'aprovacoes' && live.runState === 'waiting';
          return (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <button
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
                    'relative flex h-9 items-center justify-center rounded-sm text-muted transition-colors hover:text-fg',
                    selected && 'bg-selected text-fg',
                  )}
                >
                  <Icon className="size-[18px]" strokeWidth={1.5} aria-hidden />
                  {waiting ? <span aria-hidden className="absolute right-[calc(50%-14px)] top-1.5 size-2 rounded-full bg-warning" /> : null}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{label}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={paneId}
        aria-labelledby={tabId(tab)}
        className={cn('flex flex-col gap-5 px-4 pb-6 pt-4', panel && 'min-h-0 flex-1 overflow-y-auto overscroll-contain')}
      >
        <ProfileTabPane key={tab} tab={tab} bot={bot} runState={live.runState} artifactHref={artifactHref} />
      </div>
    </div>
  );
}
