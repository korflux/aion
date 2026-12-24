'use client';

// Tela da conversa do agente (F6, F7; design "Conversa do bot"): cabeçalho com a Faísca do agente no estado ao vivo, o nome e o selo de estado da execução, a lista de mensagens (`Thread`) e o composer. Com o bot arquivado, o composer dá lugar à faixa "Bot arquivado"
// (recebida como `footer`). Sem provedor, o composer fica desabilitado e uma faixa orienta a configurar (F3).
//
// A conversa é sempre a de um agente (marcador e nome coloridos, e no "Mais" a Biblioteca, os arquivos, a memória e a edição): o Chat geral, que usava esta tela, saiu no
// plano "agentes com perfil" (passo 8).
//
// Cabeçalho (phase 5, T6; spec F5, Suposição 6; W4 do plano do web): a partir de 768 px tem a Faísca, o nome, o selo de execução, "Perfil" e o menu "Mais". No celular a conversa não tem barra
// inferior: o cabeçalho começa com o "Voltar" para o pai fixo (`BackLink`: o Início), mostra o nome com uma SEGUNDA LINHA de estado (o selo da execução, ou o
// texto de estado do bot na lista) e termina num botão único que sobe a folha do perfil (M2 do plano do celular: Alma e memória, Tarefas, Aprovações e Biblioteca). É o mesmo
// DOM nos dois tamanhos: o estado é um elemento só (muda de lugar por CSS), e as ações do desktop e o botão do celular se escondem por CSS no outro tamanho.
//
// O estado vive em `useConversation` (snapshot + SSE); esta tela só decide o que mostrar em cada estado: carregando, erro, vazio,
// na fila, trabalhando, sem provedor, arquivado.
//
// Perfil do agente (plano "agentes com perfil", passo 5; W4 do plano do web): na conversa larga (65,5 rem ou mais, a mesma régua do painel do artefato) o perfil
// (`agent/profile-panel.tsx`) fica à direita com 380 px, fechado de início (W3), aberto e fechado pelo "Perfil" e pelo X, com a escolha no navegador (`localStorage`); na conversa média o
// "Perfil" o abre por cima, sem lembrar. No celular a Faísca do cabeçalho (viva, com o selo de aprovação pendente, A10) abre o perfil em tela própria
// (`/bots/[id]/perfil`) e o botão do cabeçalho sobe a folha do perfil. Com um artefato aberto, o painel do artefato ocupa o lugar do perfil.
//
// Painel do artefato (phase 14, passo 7; UI-04, A5 e A6): o doc ou a tabela que o dono abre pelo cartão da resposta aparece num painel de 520 px ao lado da conversa (conversa com 65,5 rem ou mais)
// ou em tela cheia sobre ela (conversa estreita e celular). O artefato aberto vive na URL (`?artefato=<tipo>:<id>`, contrato em `artifacts/artifact-card.tsx`), então Voltar do navegador
// fecha o painel e o link abre direto; `useArtifactPanel` (`artifacts/artifact-panel.tsx`) lê o parâmetro, monta o painel e decide o endereço dos cartões, e esta tela o encaixa ao lado da coluna. A raiz é a container query `conversation` (o painel decide a largura
// pela da conversa, não pela da janela) e a conversa fica `invisible` sob o painel de tela cheia: sai do foco e da leitura sem perder a posição da rolagem.
import type { ActivityView, Bot } from '@aion/shared';
import { BookOpen, Brain, ChevronRight, ListChecks, MoreHorizontal, PanelRight, Paperclip, ShieldCheck, SlidersHorizontal, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { ProfilePanel } from '@/components/agent/profile-panel';
import { useArtifactPanel } from '@/components/artifacts/artifact-panel';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { liveStateLine, readableNameColor } from '@/components/bots/bot-display';
import { BotLoadError, BotLoading, BotNotFound } from '@/components/bots/bot-states';
import { useLiveBots } from '@/components/bots/bots-store';
import { BackLink } from '@/components/shell/back-link';
import { Button } from '@/components/ui/button';
import { BottomSheet, BottomSheetContent, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { AgentCardsProvider } from './agent-card-context';
import { Composer } from './composer';
import { activeRunOf } from './conversation-state';
import { isWorking, liveSentence } from './timeline';
import { WorkingLine } from './working-line';
import { PROVIDER_REASON, SetupBanner } from './setup-banner';
import { Thread, type ThreadHandle } from './thread';
import { useConversation } from './use-conversation';
import { useSettingsHref } from '@/components/settings/use-settings-href';
import { StatusBadge } from '@/components/settings/status-badge';
import { Count } from '@/components/ui/count';

/** Selo de estado do cabeçalho, o selo único do kit (neutro: o azul é só da Faísca, de links, do foco e da bolinha): "Trabalhando" com o ponto pulsante (desligado em reduced motion) ou "Aguardando aprovação". `className` posiciona o selo no cabeçalho. */
function RunBadge({ status, className }: { status: 'running' | 'waiting_approval'; className?: string }) {
  const running = status === 'running';
  return (
    <StatusBadge role="status" tone={running ? 'neutral' : 'warning'} pulse={running} className={className}>
      {running ? 'Trabalhando' : 'Aguardando aprovação'}
    </StatusBadge>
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

// Conversa larga (W4): `@[65.5rem]/conversation`, 1048 px de container, o que sobra a 1400 px de janela com o trilho e o painel de agentes abertos (faixa de quatro
// colunas do catálogo do web). Daí para cima o lateral (perfil de 380 px, artefato de 520 px) fica ao lado; abaixo, abre por cima. A classe vai escrita por inteiro em cada
// lugar porque o Tailwind só gera o que encontra literal no código; a mesma régua está em `artifacts/artifact-panel.tsx`.

/** Chave do `localStorage` com a escolha do dono de deixar o perfil aberto ao lado da conversa (desktop). Sem escolha, o perfil fica fechado (W3). */
const PROFILE_OPEN_KEY = 'aion.perfil.aberto';

const profileListeners = new Set<() => void>();
/** A escolha feita nesta página, que vale mesmo quando o navegador recusa gravar (então vive só até recarregar). */
let profileChoice: boolean | null = null;

/** A escolha desta página ou a gravada (aberto só com "1"); sem nenhuma, o perfil fica fechado. */
function readProfileOpen(): boolean {
  if (profileChoice !== null) return profileChoice;
  try {
    return window.localStorage.getItem(PROFILE_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * O perfil aberto ao lado da conversa larga? Lido do navegador como store externo (o HTML do servidor sai fechado, e o cliente corrige depois de hidratar),
 * compartilhado entre conversas: abrir ou fechar numa vale nas outras. Se o navegador recusa gravar, a escolha vale até recarregar a página.
 */
function useProfileOpen(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(
    (listener) => {
      profileListeners.add(listener);
      return () => profileListeners.delete(listener);
    },
    readProfileOpen,
    () => false,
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
 * A Faísca do cabeçalho de um agente, no estado ao vivo (`useBotHeaderState`). No celular é viva e de 36 px (AgentHeader do catálogo do celular), com o selo de
 * aprovação pendente (A10), e abre o perfil em tela própria (MOB-01). No desktop é a de 32 px, decorativa (o estado é dito em texto pelo selo de execução ou por
 * `BotHeaderStateText`), porque a porta do perfil é o botão "Perfil" (W4).
 */
function BotHeaderAvatar({ bot }: { bot: Bot }) {
  const { runState } = useBotHeaderState(bot);
  return (
    <>
      {/* A visibilidade fica nos invólucros: o `display` da Faísca vem de `faisca.css`, fora das camadas do Tailwind, e venceria um `hidden` posto no próprio SVG. */}
      <Link href={`/bots/${bot.id}/perfil`} aria-label={`Abrir o perfil de ${bot.name}`} className="relative grid size-10 shrink-0 place-items-center rounded-full md:hidden">
        <BotAvatar owner={bot} size={36} state={runState} alive />
        {runState === 'waiting' ? <span aria-hidden className="absolute right-0 top-0 size-2.5 rounded-full bg-warning ring-2 ring-app" /> : null}
      </Link>
      <span className="relative flex shrink-0 max-md:hidden">
        <BotAvatar owner={bot} size={32} state={runState} />
      </span>
    </>
  );
}

/**
 * O estado do bot em texto, quando a execução não está ativa (concluído, erro, dormindo e livre; com a execução ativa o selo "Trabalhando" ou "Aguardando aprovação" já o diz):
 * a Faísca é decorativa e nunca é o único portador de um estado. No celular só o erro aparece, como selo sob o nome (catálogo do celular: o estado só quando o agente
 * não está disponível); os outros estados e o desktop ficam só para leitor de tela (`sr-only`). É estático, sem região ao vivo, de propósito: a releitura de 5 ou 15 s reaplica o mesmo texto e um `aria-live` o reanunciaria a cada
 * ciclo; quem navega pelo cabeçalho o lê. O texto é o da lista de bots.
 */
function BotHeaderStateText({ bot }: { bot: Bot }) {
  const { line, runState } = useBotHeaderState(bot);
  if (runState === 'error') {
    return (
      // Um elemento só com o texto: o selo visível no celular vira texto só para leitor de tela no desktop (o selo em si é `sr-only`, não só o parágrafo em volta).
      <p>
        <StatusBadge tone="danger" className="mt-0.5 md:sr-only">{line.text}</StatusBadge>
      </p>
    );
  }
  return <p className="sr-only">{line.text}</p>;
}

/**
 * O menu "Mais" do cabeçalho, na ordem do catálogo: a Biblioteca do próprio agente (no lugar da antiga área Artefatos, que reunia os de todos), os arquivos, a memória
 * e, separadas, as configurações dele (a seção Agentes do modal, com o editor aberto). Pura e exportada para a prova (`bot-header-actions.test.tsx`), porque o menu
 * fechado não desenha os itens.
 */
export function agentMoreLinks(botId: string, settingsHref: ReturnType<typeof useSettingsHref>) {
  return [
    { label: 'Biblioteca', href: `/bots/${botId}/biblioteca`, icon: BookOpen, separated: false },
    { label: 'Arquivos do agente', href: `/bots/${botId}/arquivos`, icon: Paperclip, separated: false },
    { label: 'Memória do agente', href: `/bots/${botId}/memoria`, icon: Brain, separated: false },
    { label: 'Configurações do agente', href: settingsHref('agentes', botId), icon: SlidersHorizontal, separated: true },
  ];
}

/**
 * Ações do cabeçalho no desktop (W4 do plano do web): "Perfil", com nome, que abre e fecha o perfil, e "Mais", o menu com Biblioteca, Arquivos, Memória e as
 * configurações do agente (antes quatro ícones sem nome). O "Perfil" tem dois botões pela largura da conversa (container query, sem JS): na larga ele abre e fecha o
 * lateral de 380 px, com a escolha lembrada (`onToggleProfile`); na média ele abre o perfil por cima (`onOpenOverlay`), sem lembrar. No celular a porta é a folha do
 * perfil (`ProfileSheetButton`).
 */
export function BotHeaderActions({ bot, profileOpen, profileId, onToggleProfile, onOpenOverlay }: { bot: Bot; profileOpen: boolean; profileId: string; onToggleProfile: () => void; onOpenOverlay: () => void }) {
  const settingsHref = useSettingsHref();
  return (
    <div className="flex items-center gap-1 max-md:hidden">
      <Button variant="ghost" size="md" aria-expanded={profileOpen} aria-controls={profileId} onClick={onToggleProfile} className={cn('hidden gap-1.5 px-2.5 @[65.5rem]/conversation:inline-flex', profileOpen && 'bg-selected')}>
        <PanelRight className="size-4" strokeWidth={1.5} aria-hidden />
        Perfil
      </Button>
      <Button variant="ghost" size="md" aria-haspopup="dialog" onClick={onOpenOverlay} className={'gap-1.5 px-2.5 @[65.5rem]/conversation:hidden'}>
        <PanelRight className="size-4" strokeWidth={1.5} aria-hidden />
        Perfil
      </Button>
      <Menu>
        <Tooltip>
          <TooltipTrigger asChild>
            <MenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Mais">
                <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
              </Button>
            </MenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">Mais</TooltipContent>
        </Tooltip>
        <MenuContent>
          {agentMoreLinks(bot.id, settingsHref).map(({ label, href, icon: Icon, separated }) => (
            <Fragment key={label}>
              {separated ? <MenuSeparator /> : null}
              <MenuItem asChild>
                <Link href={href}>
                  <Icon className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
                  {label}
                </Link>
              </MenuItem>
            </Fragment>
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
}

/** As portas da folha do perfil no celular, na ordem das abas do perfil (Alma primeiro, M3), com o resumo de cada uma. */
const PROFILE_SHEET_ROWS = [
  { tab: 'alma', label: 'Alma e memória', detail: 'Instruções, objetivo e o que o agente lembra', icon: Sparkles },
  { tab: 'tarefas', label: 'Tarefas', detail: 'As programadas e o que fez hoje', icon: ListChecks },
  { tab: 'aprovacoes', label: 'Aprovações', detail: 'Nada pendente', icon: ShieldCheck },
  { tab: 'biblioteca', label: 'Biblioteca', detail: 'Docs, tabelas e arquivos', icon: BookOpen },
] as const;

/**
 * O botão único do cabeçalho no celular (M2 do plano do celular): sobe a folha do perfil com Alma e memória, Tarefas, Aprovações e Biblioteca, cada uma abrindo o perfil
 * (`/bots/:id/perfil?aba=`) direto na aba. Com a execução aguardando aprovação, o botão e a linha de Aprovações mostram a pendência (uma execução ativa por agente, então
 * no máximo uma). Só abaixo de 768 px; no desktop os atalhos são os ícones de `BotHeaderActions`.
 */
function ProfileSheetButton({ bot }: { bot: Bot }) {
  const { runState } = useBotHeaderState(bot);
  const [open, setOpen] = useState(false);
  const waiting = runState === 'waiting';
  return (
    <>
      <Button
        variant="ghost"
        size="md"
        aria-haspopup="dialog"
        aria-label={`Perfil de ${bot.name}: Alma, Tarefas, Aprovações e Biblioteca${waiting ? ', 1 aprovação pendente' : ''}`}
        onClick={() => setOpen(true)}
        className="shrink-0 gap-1 px-2 text-fg md:hidden"
      >
        <PanelRight className="size-4" strokeWidth={1.5} aria-hidden />
        Perfil
        {waiting ? <Count>1</Count> : null}
      </Button>
      <BottomSheet open={open} onOpenChange={setOpen}>
        <BottomSheetContent title={`Perfil de ${bot.name}`}>
          <div className="flex items-center gap-3 px-4 pt-1 pb-3">
            <BotAvatar owner={bot} size={44} state={runState} still className="shrink-0" />
            <p aria-hidden className="min-w-0 truncate text-section-title text-fg">
              {bot.name}
            </p>
          </div>
          <SheetOptions>
            {PROFILE_SHEET_ROWS.map(({ tab, label, detail, icon: Icon }) => {
              const pending = tab === 'aprovacoes' && waiting;
              return (
                <SheetOption
                  key={tab}
                  href={`/bots/${bot.id}/perfil?aba=${tab}`}
                  onClick={() => setOpen(false)}
                  icon={<Icon strokeWidth={1.5} />}
                  label={label}
                  detail={pending ? <span className="text-warning">1 pendente</span> : detail}
                  end={<ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />}
                />
              );
            })}
          </SheetOptions>
        </BottomSheetContent>
      </BottomSheet>
    </>
  );
}

/**
 * O perfil na conversa do desktop (W4): ao lado, com 380 px, na conversa larga (`beside`, a escolha lembrada) e por cima, da borda direita e com fundo escurecido, na
 * conversa média (`over`, aberto pelo "Perfil"; fecha com Esc, com o X ou com um clique fora). Os dois modos se excluem por container query, então a escolha lembrada
 * não cobre a conversa quando ela estreita, e o perfil por cima some quando ela alarga. Região (e não `aside`): o único complementar da página continua sendo o painel
 * de agentes.
 */
function ProfileSide({ bot, id, beside, over, onCloseBeside, onCloseOver, artifactHref }: { bot: Bot; id: string; beside: boolean; over: boolean; onCloseBeside: () => void; onCloseOver: () => void; artifactHref: ComponentProps<typeof ProfilePanel>['artifactHref'] }) {
  useEffect(() => {
    if (!over) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onCloseOver();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [over, onCloseOver]);
  return (
    <>
      {over ? <div aria-hidden className={'absolute inset-0 z-30 bg-black/40 max-md:hidden @[65.5rem]/conversation:hidden'} onClick={onCloseOver} /> : null}
      <section
        id={id}
        aria-label={`Perfil de ${bot.name}`}
        className={cn(
          'w-[380px] shrink-0 flex-col border-l border-line bg-panel max-md:hidden',
          over ? 'absolute inset-y-0 right-0 z-40 flex shadow-float' : 'hidden',
          beside ? '@[65.5rem]/conversation:static @[65.5rem]/conversation:z-auto @[65.5rem]/conversation:flex @[65.5rem]/conversation:shadow-none' : '@[65.5rem]/conversation:hidden',
        )}
      >
        <ProfilePanel bot={bot} variant="panel" onClose={beside ? onCloseBeside : onCloseOver} artifactHref={artifactHref} />
      </section>
    </>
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
  const { load, retry, send, failedSends, retrySend, stop, stopRequested, retryFailed, setModel, setContext, loadOlder, cancelComplement, takeDraft } = useConversation(bot.id);
  const thread = useRef<ThreadHandle>(null);
  // `?mensagem=<id>` abre a conversa já apontando para aquela mensagem (histórico da rotina, Atividades, push). Só aceita o formato de id.
  const searchParams = useSearchParams();
  const focusParam = searchParams.get('mensagem');
  const focusMessageId = focusParam !== null && /^\d{1,18}$/.test(focusParam) ? focusParam : null;

  // Painel do artefato (phase 14, passo 7): o `?artefato=` da URL decide o que está aberto; o hook entrega o painel, o endereço dos cartões e o que fazer ao clicar neles.
  const artifactPanel = useArtifactPanel();
  const [profileOpen, setProfileOpen] = useProfileOpen();
  // Perfil por cima na conversa média (W4): não é lembrado e some ao trocar de agente (o estado vive nesta tela, montada por agente).
  const [overlayOpen, setOverlayOpen] = useState(false);
  const profileId = `perfil-${bot.id}`;
  const active = load.status === 'ready' ? activeRunOf(load.state) : null;
  // Sem provedor não há modelo para escolher: o composer fica desabilitado com a faixa que leva a Conexões.
  const blocked = load.status === 'ready' && !load.state.providerConfigured;
  const source = { botId: bot.id };

  return (
    // Fundo da conversa (phase 5, T8): só o fundo opaco liso de `bot-glow` (UI-06: sem brilho na cor do agente, que fica no avatar e no nome).
    <ConversationFrame
      column={{ className: cn('flex h-full min-h-0 min-w-0 flex-1 flex-col bot-glow', artifactPanel.open && '@max-[65.5rem]/conversation:invisible'), style: { '--bot': bot.color } as CSSProperties }}
      panel={
        <>
          {artifactPanel.element}
          {/* O perfil ao lado (conversa larga, escolha lembrada) ou por cima (conversa média, aberto pelo "Perfil"), sem artefato aberto, que ocupa o mesmo lugar. */}
          {!artifactPanel.open && (profileOpen || overlayOpen) ? (
            <ProfileSide bot={bot} id={profileId} beside={profileOpen} over={overlayOpen} onCloseBeside={() => setProfileOpen(false)} onCloseOver={() => setOverlayOpen(false)} artifactHref={artifactPanel.links.hrefOf} />
          ) : null}
        </>
      }
    >
      <header className="flex h-12 shrink-0 items-center gap-2 px-4 md:h-[52px] md:gap-3 md:px-6">
        <BackLink />
        <BotHeaderAvatar bot={bot} />
        {/* Nome e estado: no celular o estado é a segunda linha (sob o nome); a partir de 768 px o selo de execução fica à direita do nome, na mesma linha. */}
        <div className="min-w-0 flex-1 md:flex md:items-center md:gap-3">
          <h1 style={{ color: readableNameColor(bot.color) }} className="truncate text-[15px]/5 font-semibold md:min-w-0 md:flex-1 md:text-sm md:font-medium" title={bot.name}>
            {bot.name}
          </h1>
          {active ? (
            <RunBadge status={active.status === 'waiting_approval' ? 'waiting_approval' : 'running'} className="mt-0.5 w-fit md:mt-0" />
          ) : (
            <BotHeaderStateText bot={bot} />
          )}
        </div>
        <BotHeaderActions bot={bot} profileOpen={profileOpen && !artifactPanel.open} profileId={profileId} onToggleProfile={() => setProfileOpen(!profileOpen)} onOpenOverlay={() => setOverlayOpen(true)} />
        <ProfileSheetButton bot={bot} />
      </header>

      {load.status === 'loading' ? <BotLoading label="Carregando conversa" /> : null}
      {load.status === 'not-found' ? <BotNotFound /> : null}
      {load.status === 'error' ? <BotLoadError message={load.message} onRetry={retry} /> : null}

      {load.status === 'ready' ? (
        <>
          <AgentCardsProvider botId={bot.id} items={load.state.items} onBotChange={onBotChange}>
            <Thread source={source} ref={thread} bot={bot} state={load.state} onRetry={(runId, limitMessageId) => void retryFailed(runId, limitMessageId)} failedSends={failedSends} onRetrySend={(id) => void retrySend(id)} onCancelComplement={cancelComplement} loadOlder={loadOlder} focusMessageId={focusMessageId} artifactLinks={artifactPanel.links} />
          </AgentCardsProvider>
          {/* Linha fixa da Faísca (ID-04): fora da lista, acima do composer, só enquanto a conversa trabalha. */}
          {isWorking(load.state) ? (
            <WorkingLine
              bot={bot}
              activities={load.state.items.filter((item): item is ActivityView => item.kind === 'activity' && item.runId !== null && item.runId === active?.id)}
              sentence={liveSentence(load.state.items, active?.id)}
              runStatus={active?.status}
            />
          ) : null}
          {footer ?? (
            <>
              {blocked ? <SetupBanner text={PROVIDER_REASON} section="conexoes" action="Abrir Conexões" /> : null}
              <Composer
                context={{ state: load.state.context ?? null, source, onState: setContext }}
                source={source}
                disabled={blocked}
                disabledReason={PROVIDER_REASON}
                model={load.state.model}
                onModelChange={(model, effort) => void setModel(model, effort)}
                running={active !== null}
                stopping={stopRequested}
                onSend={async (content, attachmentIds, fileNames) => {
                  const result = await send(content, attachmentIds, fileNames);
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
