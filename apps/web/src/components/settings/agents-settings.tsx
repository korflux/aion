'use client';

// Configurações → Agentes (plano "agentes com perfil"): a lista dos agentes ativos e dos arquivados, cada um levando aos ajustes do agente (nome, cor, modelo,
// effort, contexto, limite de etapas, aprovações, contas e arquivar), e o "Novo agente" (o mesmo diálogo só com a cor do painel e do Início). A lista vem do
// store dos bots (`useBots`), a mesma leitura do painel lateral. Com `?agente=<id>` na URL a seção mostra o editor desse agente (`bot-editor.tsx`) no lugar da
// lista; um valor que não é UUID cai na lista.
import { botIdParamsSchema, type BotSummary } from '@aion/shared';
import { ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { BotEditor } from '@/components/bots/bot-editor';
import { BotLoading } from '@/components/bots/bot-states';
import { activeBots, archivedBots, useBots } from '@/components/bots/bots-store';
import { NewAgentButton } from '@/components/bots/new-agent';
import { Button } from '@/components/ui/button';
import { AGENT_PARAM } from './settings-sections';
import { useSettingsHref } from './use-settings-href';

function AgentRow({ bot }: { bot: BotSummary }) {
  const settingsHref = useSettingsHref();
  return (
    <li>
      <Link href={settingsHref('agentes', bot.id)} replace scroll={false} className="flex min-h-12 items-center gap-3 py-2 focus-visible:outline-2 focus-visible:outline-focus">
        <BotAvatar owner={bot} size={28} still />
        <span className="min-w-0 flex-1 truncate text-sm text-fg">{bot.name}</span>
        <span className="sr-only">: ajustes</span>
        <ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />
      </Link>
    </li>
  );
}

export function AgentsSettings() {
  const editing = botIdParamsSchema.safeParse({ id: useSearchParams().get(AGENT_PARAM) });
  if (editing.success) return <BotEditor botId={editing.data.id} />;
  return <AgentList />;
}

function AgentList() {
  const { status, bots } = useBots();
  if (status !== 'ready') return <BotLoading label="Carregando agentes" />;
  const active = activeBots(bots);
  const archived = archivedBots(bots);
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Nome, cor, modelo, aprovações e contas de cada agente. A Alma e a memória ficam no perfil.</p>
        <NewAgentButton>
          {(open) => (
            <Button variant="secondary" size="sm" onClick={open}>
              <Plus className="size-4" strokeWidth={1.5} aria-hidden />
              Novo agente
            </Button>
          )}
        </NewAgentButton>
      </div>
      <section aria-labelledby="agentes-ativos">
        <h3 id="agentes-ativos" className="text-sm font-semibold text-fg">
          Ativos
        </h3>
        {active.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nenhum agente ativo.</p>
        ) : (
          <ul className="divide-y divide-line">{active.map((bot) => <AgentRow key={bot.id} bot={bot} />)}</ul>
        )}
      </section>
      {archived.length > 0 ? (
        <section aria-labelledby="agentes-arquivados">
          <h3 id="agentes-arquivados" className="text-sm font-semibold text-fg">
            Arquivados
          </h3>
          <ul className="divide-y divide-line">{archived.map((bot) => <AgentRow key={bot.id} bot={bot} />)}</ul>
        </section>
      ) : null}
    </>
  );
}
