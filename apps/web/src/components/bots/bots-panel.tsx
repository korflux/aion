'use client';

// Corpo do painel de agentes do desktop (`shell/agents-panel.tsx`; W2 do plano do web, painel do catálogo `13-web.html`): a lista dos agentes ativos com a mesma
// linha do Início (`AgentRow`: Faísca de 32 px no estado ao vivo, nome, prévia, selo só quando aguarda, trabalha ou falhou, e a bolinha de não lido), o agente
// aberto selecionado, e a seção recolhível "Arquivados" no fim. `query` filtra pelo nome, sem diferenciar maiúsculas e acentos; com busca, os arquivados que
// casam aparecem abertos, para nada achado ficar escondido.
// Os dados vêm do store compartilhado (bots-store), então editar ou arquivar atualiza o painel na hora, e o `useLiveBots` o relê sozinho (5 s com algum
// bot em movimento, senão 15 s), numa releitura única para todos os consumidores.
import type { BotSummary } from '@aion/shared';
import { ChevronRight } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { foldText } from '@/lib/format';
import { AgentRow } from './agent-row';
import { activeBots, archivedBots, botIsOpen, refreshBots, useLiveBots } from './bots-store';

/** Esqueleto de uma linha carregando: Faísca de 32 px, nome e prévia. */
function BotRowSkeleton() {
  return (
    <div className="flex min-h-12 items-center gap-3 px-2 py-2">
      <div className="size-8 shrink-0 animate-pulse rounded-full bg-surface" />
      <div className="flex flex-1 flex-col gap-1.5">
        <div className="h-3 w-1/2 animate-pulse rounded-md bg-surface" />
        <div className="h-2.5 w-4/5 animate-pulse rounded-md bg-surface" />
      </div>
    </div>
  );
}

const matches = (bot: BotSummary, words: readonly string[]) => words.every((word) => foldText(bot.name).includes(word));

export function BotsPanel({ query = '' }: { query?: string }) {
  const { status, bots } = useLiveBots();
  const pathname = usePathname();
  const words = foldText(query).split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const active = activeBots(bots).filter((bot) => matches(bot, words));
  const archived = archivedBots(bots).filter((bot) => matches(bot, words));

  // Arquivados começa recolhido, mas abre sozinho quando o agente aberto está arquivado (senão o item ativo sumiria) ou quando a busca acha algum.
  // `null` = seguir esse padrão; true/false = escolha explícita do dono.
  const [archivedChoice, setArchivedChoice] = useState<boolean | null>(null);
  const isCurrent = (bot: BotSummary) => botIsOpen(pathname, bot.id);
  const archivedOpen = searching || (archivedChoice ?? archived.some(isCurrent));

  if (status === 'idle' || (status === 'loading' && bots.length === 0)) {
    return (
      <div role="status" aria-busy="true" aria-label="Carregando agentes" className="flex flex-col gap-0.5">
        {[0, 1, 2].map((row) => (
          <BotRowSkeleton key={row} />
        ))}
      </div>
    );
  }

  if (status === 'error' && bots.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 px-2 py-2">
        <p className="text-sm text-danger">Não foi possível carregar os agentes.</p>
        <button type="button" onClick={() => void refreshBots()} className="rounded-md text-sm font-medium text-fg underline underline-offset-4">
          Tentar novamente
        </button>
      </div>
    );
  }

  if (bots.length === 0) return <p className="px-2 py-2 text-sm text-subtle">Nenhum agente ainda.</p>;
  if (searching && active.length === 0 && archived.length === 0) return <p className="px-2 py-2 text-sm text-subtle">Nenhum agente com esse nome.</p>;

  return (
    <>
      {active.length > 0 ? (
        <ul aria-label="Agentes" className="flex flex-col gap-0.5">
          {active.map((bot) => (
            <AgentRow key={bot.id} bot={bot} current={isCurrent(bot)} />
          ))}
        </ul>
      ) : searching ? null : (
        <p className="px-2 py-2 text-sm text-subtle">Nenhum agente ativo.</p>
      )}

      {archived.length > 0 ? (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={archivedOpen}
            aria-controls="bots-arquivados"
            disabled={searching}
            onClick={() => setArchivedChoice(!archivedOpen)}
            className="flex h-8 w-full items-center gap-1 rounded-md px-2 text-xs font-medium uppercase tracking-wide text-subtle transition-colors hover:bg-surface-hover disabled:hover:bg-transparent"
          >
            <ChevronRight className={cn('size-3.5 transition-transform', archivedOpen && 'rotate-90')} strokeWidth={1.5} aria-hidden />
            Arquivados
            <span className="ml-auto font-normal normal-case">{archived.length}</span>
          </button>
          <ul id="bots-arquivados" hidden={!archivedOpen} aria-label="Agentes arquivados" className="mt-0.5 flex flex-col gap-0.5">
            {archived.map((bot) => (
              <AgentRow key={bot.id} bot={bot} current={isCurrent(bot)} />
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
