'use client';

// Página /bots. No desktop é o ponto de entrada da seção: com bots ativos, abre a conversa do último bot aberto neste navegador (ou do primeiro da lista), como o
// login pede em F1, e o painel à esquerda lista os bots. No celular é a aba Agentes da barra inferior (M1 do plano do celular): a lista dos agentes com filtros
// (Todos, Aguardando, Não lidos e Arquivados) e "Novo agente" flutuante, sem redirecionar. A troca é por CSS e o redirecionamento confere a largura no próprio efeito,
// para o HTML do servidor e a hidratação concordarem. Sem bots, as duas larguras mostram o estado vazio com a Faísca dormindo e o CTA "Criar agente" (F5; F10 passo 9).
import type { BotSummary } from '@aion/shared';
import { Bot, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Faisca } from '@/components/mascot/faisca';
import { EmptyState, PageHeader } from '@/components/page';
import { Button, FLOATING_BUTTON } from '@/components/ui/button';
import { AgentRow } from './agent-row';
import { Chip } from '@/components/ui/chip';
import { Alert } from '@/components/ui/alert';
import { ListGroup, ListSkeleton } from '@/components/ui/list';
import { BotLoading } from './bot-states';
import { NewAgentButton } from './new-agent';
import { activeBots, archivedBots, readLastBot, refreshBots, useBots, useLiveBots } from './bots-store';

const createAction = (
  <NewAgentButton>
    {(open) => (
      <Button variant="primary" onClick={open}>
        Criar agente
      </Button>
    )}
  </NewAgentButton>
);

/**
 * Lista vazia (nenhum bot, nem arquivado): a Faísca dormindo de 96 px com a entrada única (uma vez; com movimento reduzido vira pose estática), o
 * convite e o botão, em coluna central sobre o fundo do app. Só esta tela mostra a Faísca; o do painel vazio continua o texto curto. A Faísca é decorativa:
 * o título e o apoio dizem tudo. Não é um bot (não tem cor escolhida): é o Aion, então vale a cor de marca `--faisca`. Em 375 px o botão ocupa a largura da coluna.
 */
function FirstBotEmpty() {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <Faisca state="sleep" size={96} enter />
      <h2 className="text-[18px]/[26px] font-semibold text-fg">Crie seu primeiro agente</h2>
      <p className="max-w-sm text-sm text-muted">Cada agente tem nome, Alma e memória próprios.</p>
      <NewAgentButton>
        {(open) => (
          <Button variant="primary" className="max-md:w-full" onClick={open}>
            Criar agente
          </Button>
        )}
      </NewAgentButton>
    </div>
  );
}

/** A largura do desktop, onde `/bots` abre a conversa em vez de listar (a mesma quebra de `md:` do Tailwind). */
const DESKTOP_QUERY = '(min-width: 768px)';

type AgentFilter = 'todos' | 'aguardando' | 'nao-lidos' | 'arquivados';
const FILTERS: readonly { value: AgentFilter; label: string; pick: (bots: readonly BotSummary[]) => readonly BotSummary[] }[] = [
  { value: 'todos', label: 'Todos', pick: activeBots },
  { value: 'aguardando', label: 'Aguardando', pick: (bots) => activeBots(bots).filter((bot) => bot.runState === 'waiting') },
  { value: 'nao-lidos', label: 'Não lidos', pick: (bots) => activeBots(bots).filter((bot) => bot.unread) },
  { value: 'arquivados', label: 'Arquivados', pick: archivedBots },
];

/** A aba Agentes do celular: filtros em chips, a lista (a mesma linha do Início) e "Novo agente" flutuante acima da barra inferior. */
function AgentsList() {
  const { bots } = useLiveBots();
  const [filter, setFilter] = useState<AgentFilter>('todos');
  const current = FILTERS.find((item) => item.value === filter)!;
  const shown = current.pick(bots);
  return (
    <div className="relative flex min-h-full flex-col px-4 pb-20">
      <div role="group" aria-label="Filtrar agentes" className="-mx-4 flex gap-2 overflow-x-auto px-4 pt-1 pb-3">
        {FILTERS.map((item) => (
          <Chip key={item.value} active={item.value === filter} count={item.pick(bots).length} onClick={() => setFilter(item.value)}>
            {item.label}
          </Chip>
        ))}
      </div>
      {shown.length > 0 ? (
        <ListGroup aria-label={current.value === 'arquivados' ? 'Agentes arquivados' : 'Agentes'}>
          {shown.map((bot) => (
            <AgentRow key={bot.id} bot={bot} />
          ))}
        </ListGroup>
      ) : (
        <p className="px-2 py-6 text-center text-sm text-muted">Nenhum agente neste filtro.</p>
      )}
      <NewAgentButton>
        {(open) => (
          <Button variant="primary" onClick={open} className={FLOATING_BUTTON}>
            <Plus className="size-4" strokeWidth={2} aria-hidden />
            Novo agente
          </Button>
        )}
      </NewAgentButton>
    </div>
  );
}

export function BotsIndex() {
  const { status, bots } = useBots();
  const router = useRouter();
  const hasActive = activeBots(bots).length > 0;

  // Desktop com a lista pronta e bots ativos: vai para o último aberto, se ainda estiver ativo, senão para o primeiro. No celular a tela é a lista.
  useEffect(() => {
    if (status !== 'ready' || !window.matchMedia(DESKTOP_QUERY).matches) return;
    const active = activeBots(bots);
    const target = active.find((bot) => bot.id === readLastBot()) ?? active[0];
    if (target) router.replace(`/bots/${target.id}`);
  }, [status, bots, router]);

  return (
    <>
      <PageHeader title="Agentes" />
      {status === 'error' && bots.length === 0 ? (
        <>
          <div className="hidden md:block">
            <EmptyState
              icon={Bot}
              action={
                <Button variant="secondary" onClick={() => void refreshBots()}>
                  Tentar novamente
                </Button>
              }
            >
              Não foi possível carregar os agentes.
            </EmptyState>
          </div>
          {/* Celular: o aviso de perigo da regra "Estados de tela". */}
          <Alert
            tone="danger"
            title="Não foi possível carregar os agentes."
            className="mx-4 md:hidden"
            action={
              <Button variant="secondary" size="sm" onClick={() => void refreshBots()}>
                Tentar novamente
              </Button>
            }
          />
        </>
      ) : status !== 'ready' ? (
        <>
          <div className="hidden md:block">
            <BotLoading label="Carregando agentes" />
          </div>
          <ListSkeleton label="Carregando agentes" className="mx-4 mt-12 md:hidden" />
        </>
      ) : bots.length === 0 ? (
        <FirstBotEmpty />
      ) : (
        <>
          {/* Desktop: a caminho da conversa do bot, esqueleto em vez de um estado vazio que piscaria; sem agente ativo, o convite. Celular: a lista, também com só arquivados. */}
          <div className="hidden md:block">
            {hasActive ? (
              <BotLoading label="Carregando agentes" />
            ) : (
              <EmptyState icon={Bot} action={createAction}>
                Nenhum agente ativo. Crie um agente ou desarquive um em Arquivados.
              </EmptyState>
            )}
          </div>
          <div className="md:hidden">
            <AgentsList />
          </div>
        </>
      )}
    </>
  );
}
