'use client';

// Linha de um agente com a prévia da última novidade: usada no Início ("Seus agentes"), na aba Agentes da barra inferior do celular (`bots-index.tsx`) e no
// painel de agentes do desktop (`bots-panel.tsx`), onde marca o agente aberto.
import type { BotSummary } from '@aion/shared';
import Link from 'next/link';
import { stateBadgeOf } from '@/components/home/home-state';
import { StatusBadge } from '@/components/settings/status-badge';
import { UNREAD_LABEL, UnreadDot } from '@/components/ui/unread-dot';
import { cn } from '@/lib/cn';
import { BotAvatar } from './bot-avatar';
import { liveStateLine } from './bot-display';

/**
 * Linha de um agente (Suposição 13; Início e aba Agentes do celular; AgentRow do catálogo do celular: 56 px, Faísca de 40 e prévia de 13 abaixo de 768 px, dentro de
 * um `ListGroup`): Faísca de 32 px no desktop, no estado ao vivo (só a de um bot trabalhando ou aguardando se mexe), nome e prévia da última novidade (uma linha cada,
 * com reticências), o estado de exceção (trabalhando, aguardando e erro: no desktop abrindo a segunda linha, na cor dele, como no catálogo do web; no celular, num selo
 * à direita; os demais estados não aparecem e o texto deles vai para o leitor de tela) e a bolinha de não lido
 * (com "Novidades não lidas" para o leitor de tela). A linha inteira é o link da conversa do bot. `current` (painel de agentes): o agente aberto fica selecionado
 * (`aria-current`) e sem a bolinha, porque a presença já marca a conversa aberta como lida. `grouped`: dentro de um `ListGroup` (Início), a linha de 56 sem raio
 * próprio em todas as larguras; sem ela, o raio e a altura de 48 do desktop valem fora do celular.
 */
export function AgentRow({ bot, current = false, grouped = false, className }: { bot: BotSummary; current?: boolean; grouped?: boolean; className?: string }) {
  const badge = stateBadgeOf(bot.runState);
  const line = liveStateLine(bot);
  const unread = bot.unread && !current;
  return (
    <li className={className}>
      <Link
        href={`/bots/${bot.id}`}
        title={bot.name}
        aria-current={current ? 'page' : undefined}
        className={cn(
          'flex min-h-12 items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-surface-hover active:bg-selected max-md:min-h-14 max-md:rounded-none max-md:px-3 aria-[current=page]:bg-selected',
          grouped && 'min-h-14 rounded-none px-3',
        )}
      >
        {/* Um desenho só, de 40, reduzido a 32 no desktop pelo CSS: duas Faíscas por linha confundiriam quem lê a linha. */}
        <BotAvatar owner={bot} size={40} state={bot.runState} className="shrink-0 md:size-8" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm/5 font-medium text-fg">{bot.name}</span>
          <span className="truncate text-xs/4 text-muted max-md:text-[13px]/[18px]">
            {/* Desktop (catálogo do web): o estado de exceção abre a segunda linha, na cor dele, antes da prévia; o nome fica com a linha inteira. */}
            {badge === null ? null : (
              <span className="max-md:hidden">
                <span className={line.className}>{line.text}</span>
                <span aria-hidden> · </span>
              </span>
            )}
            {bot.preview}
          </span>
        </span>
        {/* Celular (catálogo do celular): o estado de exceção é um selo à direita. O selo tem fundo translúcido (`*-soft`), medido sobre os fundos lisos; a linha muda
            de fundo (toque, selecionada), e sobre o `bg-selected` o vermelho de "Erro" cai para 4,28:1. A base opaca de `bg-panel` mantém o contraste provado. */}
        {badge === null ? (
          <span className="sr-only">{line.text}</span>
        ) : (
          <span className="shrink-0 rounded-full bg-panel md:hidden">
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          </span>
        )}
        {unread ? (
          <>
            <span className="sr-only">{UNREAD_LABEL}</span>
            <UnreadDot />
          </>
        ) : null}
      </Link>
    </li>
  );
}
