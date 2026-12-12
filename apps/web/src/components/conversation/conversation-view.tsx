'use client';

// Tela da conversa do agente (F6, F7; design "Conversa do bot"): cabeçalho com a Faísca do agente no estado ao vivo, o nome e o selo de estado da execução, a lista de mensagens (`Thread`) e o composer. Com o bot arquivado, o composer dá lugar à faixa "Bot arquivado"
// (recebida como `footer`). Sem provedor, o composer fica desabilitado e uma faixa orienta a configurar (F3).
//
// A conversa é sempre a de um agente (marcador e nome coloridos, atalhos para a Biblioteca, arquivos, memória e edição): o Chat geral, que usava esta tela, saiu no
// plano "agentes com perfil" (passo 8).
//
// Cabeçalho (phase 5, T6; spec F5, Suposição 6): a partir de 768 px é o de sempre (Faísca, nome, selo de execução e as ações como ícones). No celular a conversa não tem barra
// inferior: o cabeçalho começa com o "Voltar" para o pai fixo (`BackLink`: o Início), mostra o nome com uma SEGUNDA LINHA de estado (o selo da execução, ou o
// texto de estado do bot na lista) e reúne as ações num menu "Mais ações" (ícone mais texto). É o mesmo DOM nos dois tamanhos: o estado é um elemento só (muda de lugar por CSS), e as
// ações do desktop e o menu do celular se escondem por CSS no outro tamanho.
//
// O estado vive em `useConversation` (snapshot + SSE); esta tela só decide o que mostrar em cada estado: carregando, erro, vazio,
// na fila, trabalhando, sem provedor, arquivado.
//
// Perfil do agente (plano "agentes com perfil", passo 5): na conversa de um agente larga o bastante (56 rem ou mais, a mesma régua do painel do artefato), o perfil
// (`agent/profile-panel.tsx`) fica aberto à direita, com o X para fechar e a Faísca do cabeçalho para reabrir; a escolha fica no navegador (`localStorage`). Na
// conversa estreita e no celular, a Faísca do cabeçalho (viva e maior no celular, com o selo de aprovação pendente, A10) abre o perfil em tela própria
// (`/bots/[id]/perfil`). Com um artefato aberto, o painel do artefato ocupa o lugar do perfil.
//
// Painel do artefato (phase 14, passo 7; UI-04, A5 e A6): o doc ou a tabela que o dono abre pelo cartão da resposta aparece num painel ao lado da conversa (conversa com 56 rem ou mais)
// ou em tela cheia sobre ela (conversa estreita e celular). O artefato aberto vive na URL (`?artefato=<tipo>:<id>`, contrato em `artifacts/artifact-card.tsx`), então Voltar do navegador
// fecha o painel e o link abre direto; `useArtifactPanel` (`artifacts/artifact-panel.tsx`) lê o parâmetro, monta o painel e decide o endereço dos cartões, e esta tela o encaixa ao lado da coluna. A raiz é a container query `conversation` (o painel decide a largura
// pela da conversa, não pela da janela) e a conversa fica `invisible` sob o painel de tela cheia: sai do foco e da leitura sem perder a posição da rolagem.
import type { ActivityView, Bot } from '@aion/shared';
import { BookOpen, Brain, EllipsisVertical, Paperclip, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { ProfilePanel } from '@/components/agent/profile-panel';
import { useArtifactPanel } from '@/components/artifacts/artifact-panel';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { liveStateLine, readableNameColor } from '@/components/bots/bot-display';
import { BotLoadError, BotLoading, BotNotFound } from '@/components/bots/bot-states';
import { useLiveBots } from '@/components/bots/bots-store';
import { BackLink } from '@/components/shell/back-link';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { AgentCardsProvider } from './agent-card-context';
import { Composer } from './composer';
import { ContextPanel } from './context-panel';
import { activeRunOf } from './conversation-state';
import { isWorking } from './timeline';
import { WorkingLine } from './working-line';
import { PROVIDER_REASON, SetupBanner } from './setup-banner';
import { Thread, type ThreadHandle } from './thread';
import { useConversation } from './use-conversation';
import { useSettingsHref } from '@/components/settings/use-settings-href';

/** Selo de estado do cabeçalho (neutro: o azul é só da Faísca, de links, do foco e da bolinha): "Trabalhando" com o ponto pulsante (desligado em reduced motion) ou "Aguardando aprovação". `className` posiciona o selo no cabeçalho. */
function RunBadge({ status, className }: { status: 'running' | 'waiting_approval'; className?: string }) {
  const running = status === 'running';
  return (
    <span
      role="status"
      className={cn('flex shrink-0 items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-xs font-medium', running ? 'bg-surface-hover text-muted' : 'bg-warning-soft text-warning', className)}
    >
      {running ? <span aria-hidden className="size-1.5 animate-[pulse-dot_1.2s_linear_infinite] rounded-full bg-muted" /> : null}
      {running ? 'Trabalhando' : 'Aguardando aprovação'}
    </span>
  );
}

/**
 * Estado ao vivo do bot no cabeçalho: o MESMO `runState` da lista de bots, lido do store compartilhado, que se atualiza sozinho e na hora em que uma
 * execução muda de estado (`useConversation` pede a releitura a cada evento de execução), e o texto desse estado (`liveStateLine`, o mesmo da lista). Enquanto
 * a lista não chegou, vale o que o bot já diz de si (arquivado dorme, senão livre).
 */
function useBotHeaderState(bot: Bot) {
  const { bots } = useLiveBots();
  const item = bots.find((candidate) => candidate.id === bot.id);
  const archivedAt = item?.archivedAt ?? bot.archivedAt;
  const runState = item?.runState ?? (archivedAt !== null ? 'sleep' : 'idle');
  return { runState, line: liveStateLine({ runState, archivedAt }) };
}

/** Chave do `localStorage` com a escolha do dono de deixar o perfil aberto ao lado da conversa (desktop). Sem escolha, o perfil abre. */
const PROFILE_OPEN_KEY = 'aion.perfil.aberto';

const profileListeners = new Set<() => void>();
/** A escolha feita nesta página, que vale mesmo quando o navegador recusa gravar (então vive só até recarregar). */
let profileChoice: boolean | null = null;

/** A escolha desta página ou a gravada (fechado só com "0"); sem nenhuma, o perfil fica aberto. */
function readProfileOpen(): boolean {
  if (profileChoice !== null) return profileChoice;
  try {
    return window.localStorage.getItem(PROFILE_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

/**
 * O perfil aberto ao lado da conversa larga? Lido do navegador como store externo (o HTML do servidor sai aberto, e o cliente corrige depois de hidratar),
 * compartilhado entre conversas: fechar numa vale nas outras. Se o navegador recusa gravar, a escolha vale até recarregar a página.
 */
function useProfileOpen(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(
    (listener) => {
      profileListeners.add(listener);
      return () => profileListeners.delete(listener);
    },
    readProfileOpen,
    () => true,
  );
  const choose = (next: boolean) => {
    profileChoice = next;
    try {
      window.localStorage.setItem(PROFILE_OPEN_KEY, next ? '1' : '0');
    } catch {
      // Sem armazenamento: a escolha não persiste.
    }
    for (const listener of profileListeners) listener();
  };
  return [open, choose];
}

/**
 * A Faísca do cabeçalho de um agente, no estado ao vivo (`useBotHeaderState`), e a porta do perfil. Decorativa como imagem (o estado é dito em texto pelo selo
 * de execução ou por `BotHeaderStateText`); o que ela faz tem nome acessível:
 *  - no celular é viva e de 40 px (A4), com o selo de aprovação pendente (A10), e abre o perfil em tela própria;
 *  - no desktop, com a conversa estreita, também abre a tela própria; com a conversa larga, abre e fecha o perfil ao lado (`aria-expanded`).
 * Fora do celular é a de 32 px, que só se mexe trabalhando e aguardando.
 */
function BotHeaderAvatar({ bot, profileOpen, onToggleProfile, profileId }: { bot: Bot; profileOpen: boolean; onToggleProfile: () => void; profileId: string }) {
  const { runState } = useBotHeaderState(bot);
  const faisca = (
    <>
      {/* A visibilidade fica nos `span`s: o `display` da Faísca vem de `faisca.css`, fora das camadas do Tailwind, e venceria um `hidden` posto no próprio SVG. */}
      <span className="flex md:hidden">
        <BotAvatar owner={bot} size={40} state={runState} alive />
      </span>
      <span className="flex max-md:hidden">
        <BotAvatar owner={bot} size={32} state={runState} />
      </span>
      {runState === 'waiting' ? <span aria-hidden className="absolute right-0 top-0 size-2.5 rounded-full bg-warning ring-2 ring-app" /> : null}
    </>
  );
  return (
    <>
      <Link href={`/bots/${bot.id}/perfil`} aria-label={`Abrir o perfil de ${bot.name}`} className="relative shrink-0 rounded-full @4xl/conversation:hidden">
        {faisca}
      </Link>
      <button
        type="button"
        aria-label={profileOpen ? `Fechar o perfil de ${bot.name}` : `Abrir o perfil de ${bot.name}`}
        aria-expanded={profileOpen}
        aria-controls={profileId}
        onClick={onToggleProfile}
        className="relative hidden shrink-0 rounded-full @4xl/conversation:block"
      >
        {faisca}
      </button>
    </>
  );
}

/**
 * O estado do bot em texto, quando a execução não está ativa (concluído, erro, dormindo e livre; com a execução ativa o selo "Trabalhando" ou "Aguardando aprovação" já o diz):
 * a Faísca é decorativa e nunca é o único portador de um estado. No celular é a SEGUNDA LINHA do cabeçalho, visível, sob o nome e na cor do estado; a partir de 768 px é texto só
 * para leitor de tela (`sr-only`), como sempre foi. É estático, sem região ao vivo, de propósito: a releitura de 5 ou 15 s reaplica o mesmo texto e um `aria-live` o reanunciaria a cada
 * ciclo; quem navega pelo cabeçalho o lê. O texto é o da lista de bots.
 */
function BotHeaderStateText({ bot }: { bot: Bot }) {
  const { line } = useBotHeaderState(bot);
  return <p className={cn('whitespace-nowrap text-xs/4 md:sr-only', line.className)}>{line.text}</p>;
}

/**
 * Atalhos do cabeçalho do bot (desktop) para a Biblioteca, arquivos, memória e configurações, inclusive quando arquivado. No celular o mesmo conjunto vive em `BotMoreActions`.
 * "Biblioteca" (plano "agentes com perfil") lista os docs, as tabelas e os arquivos deste agente, no lugar da antiga área Artefatos, que reunia os de todos. Exportado só para a
 * prova (`bot-header-actions.test.tsx`) conferir os atalhos sem montar a conversa inteira.
 */
export function BotHeaderActions({ botId }: { botId: string }) {
  const settingsHref = useSettingsHref();
  return (
    <div className="flex items-center gap-3 max-md:hidden">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon">
            <Link href={`/bots/${botId}/biblioteca`} aria-label="Biblioteca">
              <BookOpen className="size-4" strokeWidth={1.5} aria-hidden />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Biblioteca</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon">
            <Link href={`/bots/${botId}/arquivos`} aria-label="Arquivos do agente">
              <Paperclip className="size-4" strokeWidth={1.5} aria-hidden />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Arquivos do agente</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon">
            <Link href={`/bots/${botId}/memoria`} aria-label="Memória do agente">
              <Brain className="size-4" strokeWidth={1.5} aria-hidden />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Memória do agente</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon">
            <Link href={settingsHref('agentes', botId)} aria-label="Configurações do agente">
              <SlidersHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Configurações do agente</TooltipContent>
      </Tooltip>
    </div>
  );
}

/**
 * Menu "Mais ações" do cabeçalho no celular (só abaixo de 768 px): gatilho de ícone com nome acessível e alvo de 40 px, itens com ícone e texto (menu do kit). `children` são os
 * `MenuItem` da conversa: os do bot (`BotMoreActions`) ou os da sessão (entregues pelo chamador).
 */
function MoreActionsMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} className="shrink-0 md:hidden">
          <EllipsisVertical className="size-[18px]" strokeWidth={1.5} aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent>{children}</MenuContent>
    </Menu>
  );
}

/**
 * "Mais ações do agente" (celular): Biblioteca, Arquivos, Memória e Editar agente, as mesmas portas dos ícones do desktop. O rótulo é "Editar agente" (não "Configurações", que colidiria com as
 * Configurações do app). Vale também com o bot arquivado, como os ícones.
 */
function BotMoreActions({ botId }: { botId: string }) {
  const settingsHref = useSettingsHref();
  return (
    <MoreActionsMenu label="Mais ações do agente">
      <MenuItem asChild><Link href={`/bots/${botId}/biblioteca`}><BookOpen className="size-4" strokeWidth={1.5} aria-hidden />Biblioteca</Link></MenuItem>
      <MenuItem asChild>
        <Link href={`/bots/${botId}/arquivos`}>
          <Paperclip className="size-4" strokeWidth={1.5} aria-hidden />
          Arquivos
        </Link>
      </MenuItem>
      <MenuItem asChild>
        <Link href={`/bots/${botId}/memoria`}>
          <Brain className="size-4" strokeWidth={1.5} aria-hidden />
          Memória
        </Link>
      </MenuItem>
      <MenuItem asChild>
        <Link href={settingsHref('agentes', botId)}>
          <SlidersHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
          Editar agente
        </Link>
      </MenuItem>
    </MoreActionsMenu>
  );
}

/**
 * Raiz da conversa (phase 14, passo 7): a container query `conversation` (de que o painel do artefato depende para decidir ao lado x tela cheia), a coluna da conversa (`column`: o
 * fundo do bot e, com o painel de tela cheia aberto, `invisible`) e, ao lado dela, o `panel` do artefato.
 */
function ConversationFrame({ column, panel, children }: { column: { className: string; style?: CSSProperties }; panel: ReactNode; children: ReactNode }) {
  return (
    <div className="@container/conversation relative flex h-full min-h-0">
      <div className={column.className} style={column.style}>
        {children}
      </div>
      {panel}
    </div>
  );
}

/** Apresenta a conversa do agente e mantém identidade, estado e atalhos legíveis durante a execução. */
export function ConversationView({ bot, footer, onSent, onBotChange }: { bot: Bot; footer: ReactNode | null; onSent?: () => void; onBotChange?: (bot: Bot) => void }) {
  const { load, retry, send, stop, stopRequested, retryFailed, setModel, setContext, loadOlder, cancelComplement, takeDraft } = useConversation(bot.id);
  const thread = useRef<ThreadHandle>(null);
  // `?mensagem=<id>` abre a conversa já apontando para aquela mensagem (histórico da rotina, Atividades, push). Só aceita o formato de id.
  const searchParams = useSearchParams();
  const focusParam = searchParams.get('mensagem');
  const focusMessageId = focusParam !== null && /^\d{1,18}$/.test(focusParam) ? focusParam : null;

  // Painel do artefato (phase 14, passo 7): o `?artefato=` da URL decide o que está aberto; o hook entrega o painel, o endereço dos cartões e o que fazer ao clicar neles.
  const artifactPanel = useArtifactPanel();
  const [profileOpen, setProfileOpen] = useProfileOpen();
  const profileId = `perfil-${bot.id}`;
  const active = load.status === 'ready' ? activeRunOf(load.state) : null;
  // Sem provedor não há modelo para escolher: o composer fica desabilitado com a faixa que leva a Conexões.
  const blocked = load.status === 'ready' && !load.state.providerConfigured;
  const source = { botId: bot.id };

  return (
    // Fundo da conversa (phase 5, T8): só o fundo opaco liso de `bot-glow` (UI-06: sem brilho na cor do agente, que fica no avatar e no nome).
    <ConversationFrame
      column={{ className: cn('flex h-full min-h-0 min-w-0 flex-1 flex-col bot-glow', artifactPanel.open && '@max-4xl/conversation:invisible'), style: { '--bot': bot.color } as CSSProperties }}
      panel={
        <>
          {artifactPanel.element}
          {/* O perfil ao lado (só com a conversa larga e sem artefato aberto, que ocupa o mesmo lugar). */}
          {profileOpen && !artifactPanel.open ? (
            // Região (e não `aside`): o único complementar da página continua sendo o painel da seção, que as telas e os testes procuram por esse papel.
            <section id={profileId} aria-label={`Perfil de ${bot.name}`} className="hidden w-[340px] shrink-0 border-l border-line bg-panel @4xl/conversation:flex @4xl/conversation:flex-col">
              <ProfilePanel bot={bot} variant="panel" onClose={() => setProfileOpen(false)} artifactHref={artifactPanel.links.hrefOf} />
            </section>
          ) : null}
        </>
      }
    >
      <header className="flex min-h-[52px] shrink-0 items-center gap-2 px-4 max-md:py-1.5 md:h-[52px] md:gap-3 md:px-6">
        <BackLink />
        <BotHeaderAvatar bot={bot} profileOpen={profileOpen && !artifactPanel.open} onToggleProfile={() => setProfileOpen(!profileOpen)} profileId={profileId} />
        {/* Nome e estado: no celular o estado é a segunda linha (sob o nome); a partir de 768 px o selo de execução fica à direita do nome, na mesma linha. */}
        <div className="min-w-0 flex-1 md:flex md:items-center md:gap-3">
          <h1 style={{ color: readableNameColor(bot.color) }} className="truncate text-sm font-medium md:min-w-0 md:flex-1" title={bot.name}>
            {bot.name}
          </h1>
          {active ? (
            <RunBadge status={active.status === 'waiting_approval' ? 'waiting_approval' : 'running'} className="mt-0.5 w-fit md:mt-0" />
          ) : (
            <BotHeaderStateText bot={bot} />
          )}
        </div>
        <BotHeaderActions botId={bot.id} />
        <BotMoreActions botId={bot.id} />
      </header>

      {load.status === 'loading' ? <BotLoading label="Carregando conversa" /> : null}
      {load.status === 'not-found' ? <BotNotFound /> : null}
      {load.status === 'error' ? <BotLoadError message={load.message} onRetry={retry} /> : null}

      {load.status === 'ready' ? (
        <>
          <AgentCardsProvider botId={bot.id} items={load.state.items} onBotChange={onBotChange}>
            <Thread source={source} ref={thread} bot={bot} state={load.state} onRetry={(runId, limitMessageId) => void retryFailed(runId, limitMessageId)} onCancelComplement={cancelComplement} loadOlder={loadOlder} focusMessageId={focusMessageId} artifactLinks={artifactPanel.links} />
          </AgentCardsProvider>
          {/* Linha fixa da Faísca (ID-04): fora da lista, acima do composer, só enquanto a conversa trabalha. */}
          {isWorking(load.state) ? (
            <WorkingLine
              bot={bot}
              activities={load.state.items.filter((item): item is ActivityView => item.kind === 'activity' && item.runId !== null && item.runId === active?.id)}
              runStatus={active?.status}
            />
          ) : null}
          {footer ?? (
            <>
              {blocked ? <SetupBanner text={PROVIDER_REASON} section="conexoes" action="Abrir Conexões" /> : null}
              <Composer
                contextPanel={<ContextPanel state={load.state.context ?? null} source={source} onState={setContext} />}
                source={source}
                disabled={blocked}
                disabledReason={PROVIDER_REASON}
                model={load.state.model}
                onModelChange={(model, effort) => void setModel(model, effort)}
                running={active !== null}
                stopping={stopRequested}
                onSend={async (content, attachmentIds) => {
                  const result = await send(content, attachmentIds);
                  if (result.ok) onSent?.();
                  return result;
                }}
                onStop={() => void stop()}
                draft={load.state.draft}
                onTakeDraft={takeDraft}
                onSent={() => thread.current?.scrollToBottom()}
              />
            </>
          )}
        </>
      ) : null}
    </ConversationFrame>
  );
}
