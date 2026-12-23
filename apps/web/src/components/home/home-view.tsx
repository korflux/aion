'use client';

// Início (`/`; phase 5, T5; phase 18, A19 a A21; spec F4, A7 a A9): a tela em que o app abre, em qualquer largura. No celular o cabeçalho só com o logotipo (Configurações é a aba
// Ajustes da barra inferior; no desktop a marca é a Faísca do trilho, e o Início é o primeiro destino). Depois, centrados na coluna (Início do catálogo do web), a Faísca do
// Aion, a saudação pelo fuso do dono (o `<h1>`) com o resumo do momento e o campo "Pergunte a <agente>" (`home-composer.tsx`, grande, com o chip "Para" escolhendo o agente).
// Abaixo do campo: "Aguardando você" com a aprovação que vence primeiro, respondível no próprio cartão, e "Ver todas" levando à tela Aprovações (`/pendencias`), e "Agentes"
// num grupo de linhas com a prévia da última novidade de cada um. Os arquivados ficam no painel de agentes e em Ajustes → Agentes. Sem bots, a saudação e a lista dão lugar
// ao estado vazio com "Criar agente"; sem agente ativo o campo não aparece, porque não há a quem escrever.
//
// Dados: tudo vem dos stores e das leituras que as outras telas já usam (nada novo no servidor além da prévia de `GET /api/bots`): `useLiveBots` (estado ao vivo, prévia
// e não lido), `usePendingActivities` (as pendências, na ordem em que vencem) e as preferências do shell (fuso e nome). Nenhuma seção inventa
// conteúdo enquanto carrega: uma lista só aparece com dados, e uma leitura que falha mantém o último valor ou fica de fora, sem bloquear o campo de mensagem.
//
// Saudação: depende da hora do navegador e do fuso configurado, então só é desenhada depois da hidratação e das preferências (senão o HTML do servidor traria a hora do
// servidor, ou a faixa do navegador piscaria para a do fuso do dono); a linha tem altura reservada, e o nome entra na mesma linha quando chega.
import { type BotSummary, type PendingActivity } from '@aion/shared';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { PendingApprovalItem } from '@/components/approvals/pending-approval-item';
import { usePendingActivities } from '@/components/activities/use-pending-activities';
import { AgentRow } from '@/components/bots/agent-row';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { NewAgentButton } from '@/components/bots/new-agent';
import { activeBots, archivedBots, useLiveBots } from '@/components/bots/bots-store';
import { Logo } from '@/components/brand/logo';
import { useAppSettings } from '@/components/settings/settings-provider';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { browserTimeZone } from '@/lib/format';
import { useNow } from '@/lib/use-now';
import { HomeComposer } from './home-composer';
import { countWorking, greetingText, momentSummary } from './home-state';
import { ListGroup, SectionLabel } from '@/components/ui/list';
import { ProactivityChoice } from '@/components/proactivity/proactivity-choice';

/** A hidratação já aconteceu? Falso no servidor e no primeiro quadro do navegador, verdadeiro depois: o que depende de hora ou de fuso só é desenhado então. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
}

/**
 * A entrada animada da Faísca da saudação vale só na primeira pintura da sessão de página (design "Início", Motion): voltar ao Início não a repete. Vira verdadeiro
 * só no navegador, depois da primeira montagem (num efeito): no servidor ele nunca muda, então todo HTML sai com a entrada e a hidratação sempre concorda.
 */
let greetingEntered = false;

/** Cabeçalho do celular: só o logotipo; Configurações é a aba Ajustes da barra inferior (M1). Fora do celular a marca é a Faísca do trilho. */
function HomeHeader() {
  return (
    <header className="flex h-12 md:h-[52px] shrink-0 items-center px-4 md:hidden">
      <Logo height={24} />
    </header>
  );
}

/**
 * A saudação (Suposição 9), centrada: a Faísca do Aion (64 px, em `--faisca`, com o halo), "Bom dia/Boa tarde/Boa noite" no fuso do dono seguida de ", {nome}" quando ele preencheu
 * "Como te chamar", e o resumo do momento (Suposição 10), que só aparece com bots e pendências já lidos. É o `<h1>` da tela, em Fredoka (só aqui e no vazio).
 * No celular (catálogo, "Início") fica compacta e à esquerda: sem a Faísca grande, com o resumo em 15.
 */
function Greeting({ summary }: { summary: string | null }) {
  const hydrated = useHydrated();
  const now = useNow(60_000);
  const { load } = useAppSettings();
  // `enter` fica fixo pelo valor da primeira montagem: as seguintes (voltar ao Início) já nascem sem a entrada.
  const [enter] = useState(() => !greetingEntered);
  useEffect(() => {
    greetingEntered = true;
  }, []);
  const zone = load.status === 'ready' ? load.saved.timeZone : (browserTimeZone() ?? 'UTC');
  const text = hydrated && load.status !== 'loading' ? greetingText(now, zone, load.status === 'ready' ? load.saved.ownerName : '') : '';
  return (
    <div className="flex flex-col items-center gap-3 pt-2 text-center max-md:items-start max-md:text-left">
      {/* O halo (`--grad-hero`) é menor aqui (160 % da Faísca, não os 260 % das telas de destaque): a coluna rola por dentro e cortaria um halo largo na borda esquerda e no topo. */}
      <div className="faisca-halo w-fit shrink-0 max-md:hidden [&::before]:w-[160%]!">
        <BotAvatar owner={null} size={64} enter={enter} />
      </div>
      <div className="min-w-0">
        <h1 className="min-h-[30px] font-display text-display-sm text-fg">{text}</h1>
        {summary === null ? null : <p className="mt-1 text-sm text-muted max-md:text-[15px]/6">{summary}</p>}
      </div>
    </div>
  );
}

/** Estado vazio (nenhum bot, nem arquivado): a Faísca dormindo de 112 px com o halo (72 no celular, regra "Estados de tela"), o convite e "Criar agente". É o `<h1>` da tela, em Fredoka. */
function FirstBotEmpty() {
  return (
    <div className="flex flex-col items-center gap-3 px-2 pt-6 text-center">
      <div className="faisca-halo w-fit">
        <BotAvatar owner={null} size={112} state="sleep" enter className="max-md:size-[72px]" />
      </div>
      <h1 className="font-display text-display-sm text-fg">Seus agentes começam aqui</h1>
      <p className="max-w-[30ch] text-sm text-muted">Cada agente tem nome, Alma e memória próprios, e trabalha mesmo com o app fechado.</p>
      <NewAgentButton>
        {(open) => (
          <Button variant="primary" className="w-full md:w-auto" onClick={open}>
            <Plus className="size-4" strokeWidth={2} aria-hidden />
            Criar agente
          </Button>
        )}
      </NewAgentButton>
    </div>
  );
}

/**
 * O cartão da aprovação que vence primeiro (Suposição 11), em qualquer largura: a pendência com "Permitir uma vez" e "Negar" no próprio cartão (M6 do plano do celular,
 * W6 do plano do web) e, com mais de uma, "Ver todas (N)" levando à tela Aprovações (`/pendencias`). Sem pendência, a seção não existe.
 */
function PendingCard({ pending }: { pending: readonly PendingActivity[] }) {
  const first = pending[0];
  if (first === undefined) return null;
  return (
    <section aria-label="Aguardando você" className="flex flex-col">
      <SectionLabel
        action={
          pending.length > 1 ? (
            <Link href="/pendencias" className="font-medium text-info underline-offset-4 hover:underline">
              Ver todas ({pending.length})
            </Link>
          ) : null
        }
      >
        Aguardando você
      </SectionLabel>
      <ul>
        <PendingApprovalItem item={first} onDone={() => undefined} showAgent />
      </ul>
    </section>
  );
}

/** Quantos agentes o Início mostra no celular; o resto fica na aba Agentes. */
const MOBILE_AGENTS = 3;

/**
 * "Agentes": o rótulo com "Novo agente" (desktop) ou "Ver todos os agentes" (celular, M1, que leva à aba Agentes da barra) e os agentes ativos num grupo de linhas, na
 * ordem do painel; no celular, só os 3 primeiros. Os arquivados não aparecem aqui: ficam no painel de agentes, na aba Agentes do celular e em Ajustes → Agentes.
 */
function BotsSection({ bots }: { bots: readonly BotSummary[] }) {
  const active = activeBots(bots);
  const archived = archivedBots(bots);
  return (
    <section aria-labelledby="inicio-bots" className="flex flex-col">
      <SectionLabel
        id="inicio-bots"
        action={
          <>
            {active.length > MOBILE_AGENTS || archived.length > 0 ? (
              <Link href="/bots" className="font-medium text-info md:hidden">
                Ver todos os agentes
              </Link>
            ) : null}
            <NewAgentButton>
              {(open) => (
                <button type="button" onClick={open} className="font-medium text-info underline-offset-4 hover:underline max-md:hidden">
                  Novo agente
                </button>
              )}
            </NewAgentButton>
          </>
        }
      >
        Agentes
      </SectionLabel>
      {active.length > 0 ? (
        <ListGroup aria-labelledby="inicio-bots">
          {active.map((bot, index) => (
            <AgentRow key={bot.id} bot={bot} grouped className={index >= MOBILE_AGENTS ? 'max-md:hidden' : undefined} />
          ))}
        </ListGroup>
      ) : (
        <p className="px-2 py-2 text-sm text-subtle">Nenhum agente ativo.</p>
      )}
    </section>
  );
}

/**
 * A tela do Início: junta as leituras (bots e pendências) e põe o campo "Pergunte ao Aion" no meio da coluna, entre a saudação e as linhas de pendência e de bots. A coluna rola por
 * dentro e tem a largura de leitura do resto do app, centrada. Enquanto os bots carregam, nenhuma seção de lista nem o vazio aparecem.
 */
export function HomeView() {
  const { status, bots } = useLiveBots();
  const { load: pendingLoad } = usePendingActivities();
  const pending = pendingLoad.status === 'ready' ? pendingLoad.pending : null;
  // O vazio só vale com a lista lida e sem nenhum bot (nem arquivado): enquanto carrega, nenhuma seção de lista aparece (e nenhum vazio pisca).
  const empty = status === 'ready' && bots.length === 0;
  const agents = activeBots(bots);
  // O resumo precisa dos dois dados: sem as pendências ou com a lista de bots ainda por ler, ele não diz "Tudo em dia" por engano.
  const summary = status === 'ready' && pending !== null ? momentSummary({ working: countWorking(bots), approvals: pending.length }) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <HomeHeader />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={cn('mx-auto flex min-h-full w-full max-w-[760px] flex-col gap-6 px-4 md:px-6 md:pt-[12vh] md:pb-6', agents.length === 0 && 'pb-6')}>
          {empty ? <FirstBotEmpty /> : <Greeting summary={summary} />}
          {/* O campo é o `Composer` (uma fonte só, a mesma da conversa) e escreve a um agente ativo (`home-composer.tsx`); sem agente ativo não há destino. No desktop fica
              grande, no meio; no celular (M5) desce para o rodapé, depois das listas, e fica preso embaixo ao rolar (`sticky`, com o fundo da página por baixo). */}
          {agents.length > 0 ? (
            <div className="-mx-3 max-md:sticky max-md:bottom-0 max-md:order-last max-md:mt-auto max-md:bg-app md:-mx-6">
              <HomeComposer agents={agents} />
            </div>
          ) : null}
          {empty || pending === null ? null : <PendingCard pending={pending} />}
          {bots.length > 0 ? <BotsSection bots={bots} /> : null}
        </div>
      </div>
      {/* A pergunta da proatividade, até o dono responder: boas-vindas antes do primeiro agente, novidade para quem já usa. */}
      {status === 'ready' ? <ProactivityChoice firstAccess={empty} /> : null}
    </div>
  );
}
