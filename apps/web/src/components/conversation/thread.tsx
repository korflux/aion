'use client';

// A lista de mensagens da conversa do agente (desenho aprovado em `docs/identidade/telas/20-conversa-ui.html`): a mensagem do dono em bolha à direita, cada execução do agente numa
// caixa (`AnswerBox`), o separador de dia, as verificações sem novidade, os cartões de sistema e as mensagens que ainda esperam a vez ("Na fila"). O que vira o quê é decidido por
// `buildEntries` (`timeline.ts`). A resposta aparece INTEIRA quando a execução termina; até lá só a linha da Faísca acima do composer (`WorkingLine`, fora desta lista) muda.
//
// Faísca (phase 5, F1 e F7; ID-01 e ID-02): a conversa vazia mostra a de 112 px (96 px em tela estreita) com a entrada única e o olhar que segue o cursor; a do cabeçalho de cada
// resposta fica parada, e só se mexem a da linha ao vivo e a do que espera o dono (`card-frame.tsx`). A cor é a do agente (`BotAvatar`).
//
// Rolagem: o fim da conversa é seguido SÓ se o dono já estava no fim. Se ele subiu para ler e chega algo novo, aparece a pílula
// "Novas mensagens" em vez de puxar a tela.
//
// Histórico por rodadas (F4): a conversa abre com as últimas 10 rodadas e, ao chegar a menos de `LOAD_TOP_PX` do topo (ou se a conversa nem
// enche a tela), carrega as 10 anteriores sozinha; o botão da faixa do topo (`OlderZone`) é a alternativa para teclado e leitor de tela, e o
// link "ver na conversa" de um trecho da busca carrega páginas até a mensagem aparecer. Carregar não move a leitura nem acende a pílula: ao
// inserir mensagens acima, a rolagem é compensada pela altura que entrou (`useLayoutEffect` de `viewed`). A âncora de rolagem nativa
// (`overflow-anchor`) fica desligada de propósito: ela não existe em todos os navegadores (o do iPhone não a tem) e somaria à compensação.
//
// Complemento (phase 4, F5): os pendentes da execução ativa aparecem como bolhas "Complemento · aguardando" com "Cancelar" no fim (depois das
// respostas e antes da fila), e a mensagem já lida leva a legenda "complemento" acima da bolha do dono.
//
// Mensagem que não saiu (catálogo, "Conversa: falha ao enviar"; CONV-03): a falha de rede ao enviar deixa a mensagem no fim da lista, esmaecida, com o motivo e
// "Tentar de novo" (`FailedBubble`; o estado é de `useConversation`, só no cliente).
import type { Bot, ComplementView, TextMessageView } from '@aion/shared';
import { ArrowDown, CalendarClock, CornerDownRight, LoaderCircle, Paperclip, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';
import type { ArtifactLinks } from '@/components/artifacts/artifact-card';
import { StatusBadge } from '@/components/settings/status-badge';
import { Button } from '@/components/ui/button';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { readableNameColor } from '@/components/bots/bot-display';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { dayKeyInZone, formatTimeInZone } from '@/lib/format';
import { useGaze } from '@/components/mascot/use-gaze';
import { cn } from '@/lib/cn';
import { AnswerBox } from './answer-box';
import { SystemLine } from './card-frame';
import { activeRunOf, compareIds, queuedRunsOf, type ConversationState } from './conversation-state';
import { AttachmentList } from './attachment-list';
import type { ConversationSource } from './conversation-api';
import { CopyButton } from './copy-button';
import { DaySeparator, QuietRuns } from './day-lines';
import { OlderZone, type OlderPhase } from './older-zone';
import type { FailedSend } from './use-conversation';
import { SystemCardMessage } from './system-card';
import { buildEntries, lastVisibleItem, type Entry } from './timeline';
import type { OlderResult } from './use-conversation';

/** Distância do fim, em px, até a qual o dono ainda "está no fim" (acompanha o streaming). */
const NEAR_BOTTOM_PX = 80;
/** Distância do topo, em px, abaixo da qual as rodadas anteriores são carregadas sozinhas (spec F4). */
const LOAD_TOP_PX = 200;
/** Páginas anteriores que o salto até uma mensagem antiga carrega, no máximo, antes de desistir (spec F4). */
const MAX_JUMP_PAGES = 100;
const HIGHLIGHT_MS = 2_000;
/** A bolha do dono, a única da conversa: com hora, na fila, como complemento ou sem enviar. O canto de baixo à direita menor aponta para quem escreveu. */
const OWNER_BUBBLE = 'whitespace-pre-wrap rounded-lg rounded-br-[6px] bg-selected px-4 py-2 text-[15px]/6 [overflow-wrap:anywhere]';

/**
 * Assinatura do fim da conversa: muda quando algo novo aparece no fim da tela. Sai das entradas, e não das mensagens, para o andamento que fica só na linha ao vivo não acender
 * "Novas mensagens".
 */
function tailSignature(entries: readonly Entry[], state: ConversationState): string {
  const last = entries.at(-1);
  const tail = last === undefined ? '' : `${last.key}:${last.at}:${last.type === 'answer' || last.type === 'quiet' ? last.itemIds.length : last.type === 'card' ? last.message.content.length : 0}`;
  return `${entries.length}:${tail}|${state.runs.map((run) => `${run.id}:${run.status}:${run.complements?.length ?? 0}`).join(',')}`;
}

/**
 * Bolha do dono (caixas de anexo acima do texto), com a hora e o Copiar abaixo dela; Copiar leva o texto como foi digitado. A mensagem lida como complemento durante a execução
 * (phase 4, F5) leva a legenda "complemento" acima, alinhada à direita (ícone decorativo).
 */
function UserBubble({ message, highlighted, source }: { message: TextMessageView; highlighted: boolean; source: ConversationSource }) {
  const timeZone = useOwnerTimeZone();
  return (
    <div className="message-group flex flex-col items-end" data-owner-message="">
      {message.complement ? (
        <p className="mb-1 flex items-center gap-1 text-xs text-muted">
          <CornerDownRight className="size-3.5" strokeWidth={1.5} aria-hidden />
          complemento
        </p>
      ) : null}
      <div id={`message-${message.id}`} className={cn(OWNER_BUBBLE, 'max-w-[85%] md:max-w-[75%]', highlighted && 'outline-2 outline-focus')}>
        <AttachmentList files={message.attachments ?? []} source={source} />
        {message.content}
      </div>
      <div className="mt-1 flex h-4 items-center gap-1 pr-1">
        <CopyButton text={message.content} label="Copiar" />
        <time dateTime={message.createdAt} className="text-xs text-subtle">
          {formatTimeInZone(message.createdAt, timeZone)}
        </time>
      </div>
    </div>
  );
}

/**
 * Mensagem do dono que não chegou ao servidor: a mesma bolha, esmaecida, com os nomes dos arquivos, e abaixo o motivo em `danger` e "Tentar de novo" (catálogo,
 * "Conversa: falha ao enviar"). Enquanto repete, o botão fica ocupado.
 */
function FailedBubble({ failed, onRetry }: { failed: FailedSend; onRetry: (id: string) => void }) {
  return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1 md:max-w-[75%]" data-send="failed">
      <div className={cn(OWNER_BUBBLE, 'opacity-70')}>
        {failed.fileNames.length > 0 ? (
          <p className="mb-1 flex items-center gap-1 text-[13px] text-muted">
            <Paperclip className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
            <span className="min-w-0 truncate">{failed.fileNames.join(', ')}</span>
          </p>
        ) : null}
        {failed.content}
      </div>
      <p role="alert" className="flex flex-wrap items-center justify-end gap-x-1.5 text-[13px]/5 text-danger">
        <TriangleAlert className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
        <span>Não enviada: {failed.reason}</span>
        <span aria-hidden>·</span>
        <button type="button" disabled={failed.retrying} onClick={() => onRetry(failed.id)} className="touch-hit rounded-md font-medium text-info underline-offset-4 hover:underline disabled:opacity-50">
          {failed.retrying ? 'Enviando…' : 'Tentar de novo'}
        </button>
      </p>
    </div>
  );
}

/**
 * Complemento ainda não lido (phase 4, F5; design "Complemento aguardando"): a mesma estrutura da bolha "Na fila", com o selo "Complemento ·
 * aguardando" e "Cancelar" (que devolve o texto e os anexos como rascunho). O selo e o botão quebram para baixo da bolha em tela estreita.
 */
function PendingComplement({ complement, source, onCancel }: { complement: ComplementView; source: ConversationSource; onCancel: (id: string) => Promise<void> }) {
  const [cancelling, setCancelling] = useState(false);
  return (
    <div className="ml-auto flex max-w-[85%] animate-[card-in_150ms_var(--ease-out)] flex-col items-end gap-1 md:max-w-[75%]" data-complement="pending">
      <div className={OWNER_BUBBLE}><AttachmentList files={complement.attachments} source={source} />{complement.content}</div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <StatusBadge tone="neutral">Complemento · aguardando</StatusBadge>
        <Button
          variant="ghost"
          size="sm"
          disabled={cancelling}
          onClick={() => {
            setCancelling(true);
            void onCancel(complement.id).finally(() => setCancelling(false));
          }}
        >
          {cancelling ? <LoaderCircle data-icon="LoaderCircle" className="size-4 animate-spin motion-reduce:animate-none" strokeWidth={1.5} aria-hidden /> : null}
          Cancelar
        </Button>
      </div>
    </div>
  );
}

/**
 * Faísca da conversa vazia (a do agente): 112 px (96 px abaixo de 768 px, por CSS, para o HTML não depender da largura da tela), a entrada
 * única e o olhar que segue o cursor (`useGaze`, desligado com movimento reduzido e em toque; sem cursor a Faísca ociosa olha à frente). O vetor sai do centro da
 * própria Faísca, por isso o `ref` está no invólucro dela e não na coluna toda. Decorativa: a pergunta logo abaixo é o texto da tela. É um componente à parte
 * para o hook existir só na conversa vazia.
 */
function EmptyFaisca({ bot }: { bot: Bot }) {
  const faiscaRef = useRef<HTMLDivElement>(null);
  const gaze = useGaze(faiscaRef);
  return (
    // Halo da Faísca de destaque (`faisca-halo`, `--grad-hero`) a 200 % do invólucro, e não os 260 % das telas de erro: a coluna rola por dentro e um halo maior desceria alguns
    // pixels abaixo do título, criando uma rolagem na conversa vazia. O `!` vence a largura da regra do halo (fora de @layer), como no Início.
    <div ref={faiscaRef} className="faisca-halo w-fit [&::before]:w-[200%]!">
      <BotAvatar owner={bot} size={112} state="idle" enter gaze={gaze} className="max-md:size-24" />
    </div>
  );
}

/** O que quem renderiza a lista pode pedir a ela. */
export interface ThreadHandle {
  /** Vai ao fim e volta a acompanhar o streaming (usado logo depois de o dono enviar uma mensagem). */
  scrollToBottom(): void;
}

export interface ThreadProps {
  /** Origem autenticada usada pelos links de conteúdo, igual à origem do snapshot. */
  source: ConversationSource;
  /** O agente dono da conversa. */
  bot: Bot;
  state: ConversationState;
  onRetry: (runId: string, limitMessageId?: string) => void;
  /** "Cancelar" de um complemento pendente (phase 4, F5): devolve-o como rascunho. */
  onCancelComplement: (complementId: string) => Promise<void>;
  /** Carrega as rodadas anteriores às que a tela tem; quando resolve, a lista já está no DOM (ver `useConversation`). */
  loadOlder: () => Promise<OlderResult>;
  /** Mensagem a mostrar ao abrir a conversa (link "Ver na conversa" do histórico de uma rotina): rola até ela e a destaca. */
  focusMessageId?: string | null;
  /** Como os cartões de artefato abrem o painel (phase 14, passo 7): o endereço, o artefato aberto e o clique. */
  artifactLinks: ArtifactLinks;
  /** Mensagens que não saíram por falha de rede, no fim da lista, com "Tentar de novo" (`onRetrySend`). */
  failedSends?: readonly FailedSend[];
  onRetrySend?: (id: string) => void;
  ref?: Ref<ThreadHandle>;
}

const NO_FAILED: readonly FailedSend[] = [];
const NO_RETRY = (): void => undefined;

export function Thread({ bot, state, onRetry, onCancelComplement, loadOlder, focusMessageId = null, artifactLinks, failedSends = NO_FAILED, onRetrySend = NO_RETRY, ref, source }: ThreadProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [showPill, setShowPill] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [olderPhase, setOlderPhase] = useState<OlderPhase>('idle');
  /** Carga em curso: rolagem, botão e salto que pedem durante ela esperam a mesma, em vez de buscar a mesma página duas vezes. */
  const olderInFlight = useRef<Promise<OlderResult> | null>(null);
  /** A lista como ficou no último commit (primeira mensagem, se há mais para trás e altura da rolagem): base da compensação e do salto. */
  const viewed = useRef({ firstId: null as string | null, hasMore: false, height: 0 });

  const timeZone = useOwnerTimeZone();
  const entries = useMemo(() => buildEntries(state.items, state.runs, (iso) => dayKeyInZone(new Date(iso), timeZone)), [state.items, state.runs, timeZone]);
  const active = activeRunOf(state);
  // A mensagem guardada depois de uma falha também é "algo novo no fim": quem estava no fim continua lá e a vê.
  const signature = `${tailSignature(entries, state)}|${failedSends.map((failed) => failed.id).join(',')}`;

  const queued = queuedRunsOf(state);

  const scrollToBottom = useCallback(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
    stuck.current = true;
    setShowPill(false);
  }, []);

  // O que chegou no fim: acompanha se o dono estava no fim; senão, avisa pela pílula. A primeira carga sempre vai ao fim.
  const seen = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (seen.current === null || stuck.current) scrollToBottom();
    else if (seen.current !== signature) setShowPill(true);
    seen.current = signature;
  }, [signature, scrollToBottom]);

  // Quem enviou a mensagem pede para ir ao fim (mesmo que estivesse lendo mais acima): marca "no fim" e o efeito acima rola
  // quando a bolha nova for desenhada.
  useImperativeHandle(ref, () => ({ scrollToBottom }), [scrollToBottom]);

  /**
   * Carrega as rodadas anteriores e reflete na faixa do topo (carregando, de volta ao normal ou erro). Quem pede durante uma carga em curso
   * recebe a mesma promessa. Só uma falha deixa a faixa em "erro" (a rolagem para de tentar sozinha até "Tentar novamente").
   */
  const loadPrevious = useCallback((): Promise<OlderResult> => {
    if (olderInFlight.current !== null) return olderInFlight.current;
    setOlderPhase('loading');
    const request = loadOlder().then((result) => {
      olderInFlight.current = null;
      setOlderPhase(result.ok ? 'idle' : 'error');
      return result;
    });
    olderInFlight.current = request;
    return request;
  }, [loadOlder]);

  // Carga automática: com o topo a menos de LOAD_TOP_PX, há mais para trás e nada em curso nem em erro. O efeito abaixo cobre quando a
  // conversa não enche a tela (não há rolagem para disparar o evento) e quando uma página nova ainda deixou o topo por perto.
  const hasMore = state.hasMore;
  const loadIfNearTop = useCallback(() => {
    const element = scrollRef.current;
    if (element !== null && hasMore && olderPhase === 'idle' && element.scrollTop < LOAD_TOP_PX) void loadPrevious();
  }, [hasMore, olderPhase, loadPrevious]);
  useEffect(() => {
    loadIfNearTop();
  }, [loadIfNearTop, state.items]);

  function handleScroll() {
    const element = scrollRef.current;
    if (!element) return;
    stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
    if (stuck.current) setShowPill(false);
    loadIfNearTop();
  }

  // Carregar mensagens antigas insere linhas ACIMA do que o dono lê: sem compensar, a tela saltaria para o começo da página nova. O que entrou
  // acima é a diferença de altura da lista entre este commit e o anterior (`viewed`, atualizado em todo commit, para outras mudanças de altura,
  // como a linha da Faísca, não entrarem na conta).
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const firstId = state.items[0]?.id ?? null;
    const before = viewed.current;
    if (before.firstId !== null && firstId !== null && compareIds(firstId, before.firstId) < 0) element.scrollTop += element.scrollHeight - before.height;
    viewed.current = { firstId, hasMore, height: element.scrollHeight };
  });

  /**
   * "ver na conversa": carrega páginas anteriores (até MAX_JUMP_PAGES) até a mensagem aparecer, rola até ela e a destaca por 2 s. Para antes
   * quando ela não está mais para trás: os ids crescem com o tempo, então se a mais antiga carregada já não é mais nova que o alvo e ele não
   * está na tela, ele não existe nesta conversa; sem mais páginas ou com a falha de uma carga, também desiste (e avisa).
   */
  const jumpTo = useCallback(
    async (messageId: string) => {
      const target = () => document.getElementById(`message-${messageId}`);
      for (let pages = 0; target() === null; pages += 1) {
        const { firstId, hasMore: older } = viewed.current;
        if (!older || firstId === null || compareIds(firstId, messageId) <= 0 || pages >= MAX_JUMP_PAGES) {
          toast.error('Mensagem não encontrada');
          return;
        }
        const result = await loadPrevious();
        if (!result.ok) {
          toast.error(result.message, { duration: Infinity });
          return;
        }
      }
      target()?.scrollIntoView({ block: 'center' });
      stuck.current = false;
      setHighlightId(messageId);
    },
    [loadPrevious],
  );

  // Abrir a conversa já apontando para uma mensagem (histórico da rotina, e depois Atividades): vai até ela uma vez por pedido.
  const jumpedTo = useRef<string | null>(null);
  useEffect(() => {
    if (focusMessageId === null || jumpedTo.current === focusMessageId) return;
    jumpedTo.current = focusMessageId;
    void jumpTo(focusMessageId);
  }, [focusMessageId, jumpTo]);
  useEffect(() => {
    if (highlightId === null) return;
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightId]);

  // "Tentar novamente" só aparece na falha que é o ÚLTIMO item da conversa e com o bot livre: depois de uma repetição (ou de
  // qualquer mensagem nova) a falha antiga deixa de ser candidata, como a API também recusa.
  const last = state.runs.length === 0 ? lastVisibleItem(state.items) : undefined;
  const retryable = last?.kind === 'card' && (last.card.type === 'run_failed' || (last.card.type === 'run_limit' && last.card.limit === 'tokens' && !last.card.continuation?.automatic)) ? last : null;

  const empty = state.items.length === 0 && state.runs.length === 0 && failedSends.length === 0;

  // Rolagem única da conversa: o log (`.thread-scroll`) é o ÚNICO contêiner que rola. Ele é `relative` para ser o bloco de referência dos elementos
  // absolutos das mensagens (os `sr-only` das ações, por exemplo); sem isso eles se ancoravam no `.thread-pane`, escapavam do recorte do log e esticavam
  // o <main> do shell, que ganhava uma segunda barra de rolagem sem função. O botão "Novas mensagens" fica no `.thread-pane`, fora do log, e não rola junto.
  return (
    <div className="thread-pane relative min-h-0 flex-1" style={{ '--bot': bot.color } as React.CSSProperties}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-label="Conversa"
        aria-live="off"
        tabIndex={0}
        className="thread-scroll relative h-full overflow-y-auto overscroll-contain px-3 [overflow-anchor:none] md:px-6"
      >
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 pb-8 text-center">
            <EmptyFaisca bot={bot} />
            <h2 className="max-w-[760px] text-[28px]/9 font-semibold text-fg [overflow-wrap:anywhere]">
              O que o <span style={{ color: readableNameColor(bot.color) }}>{bot.name}</span> faz agora?
            </h2>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 pb-8 pt-4">
            <OlderZone
              hasMore={state.hasMore}
              phase={olderPhase}
              onLoad={() => {
                // O botão some enquanto carrega: o foco vai para a lista (que rola com as setas), em vez de se perder no documento.
                scrollRef.current?.focus({ preventScroll: true });
                void loadPrevious();
              }}
            />

            {entries.map((entry) => {
              switch (entry.type) {
                case 'day':
                  return <DaySeparator key={entry.key} at={entry.at} />;
                case 'user':
                  return <UserBubble source={source} key={entry.key} message={entry.message} highlighted={highlightId === entry.key} />;
                case 'quiet':
                  return <QuietRuns key={entry.key} entry={entry} highlightId={highlightId} />;
                case 'answer':
                  return <AnswerBox key={entry.key} entry={entry} bot={bot} source={source} artifactLinks={artifactLinks} highlightId={highlightId} onJump={(id) => void jumpTo(id)} />;
                case 'card': {
                  const runId = entry.message.id === retryable?.id ? retryable.runId : null;
                  return (
                    <div key={entry.key} id={`message-${entry.key}`} className={cn('rounded-lg', highlightId === entry.key && 'outline-2 outline-focus')}>
                      <SystemCardMessage message={entry.message} bot={bot} onRetry={runId === null ? undefined : () => onRetry(runId, entry.message.card.type === 'run_limit' ? entry.message.id : undefined)} />
                    </div>
                  );
                }
              }
            })}

            {/* Complementos ainda não lidos: depois das respostas, antes da fila. A linha da Faísca ("Trabalhando…") não está na lista: fica fixa acima do composer (`WorkingLine`). */}
            {(active?.complements ?? []).map((complement) => (
              <PendingComplement key={`complement-${complement.id}`} complement={complement} source={source} onCancel={onCancelComplement} />
            ))}

            {queued.map((run, index) =>
              run.routineName !== null ? (
                // Execução de rotina esperando a vez: não é uma mensagem do dono nem pede decisão, então aparece como linha discreta (catálogo, "Na fila"), não como bolha nem cartão.
                <SystemLine key={run.id} icon={CalendarClock} title={`Tarefa “${run.routineName}”`} actions={<StatusBadge tone="neutral">Na fila</StatusBadge>}>
                  Aguardando a vez do agente.
                </SystemLine>
              ) : (
                <div key={run.id} className="ml-auto flex max-w-[85%] flex-col items-end gap-1 md:max-w-[75%]">
                  <div className={OWNER_BUBBLE}><AttachmentList files={run.attachments ?? []} source={source} />{run.input}</div>
                  {active !== null || index > 0 ? <StatusBadge tone="neutral">Na fila</StatusBadge> : null}
                </div>
              ),
            )}

            {failedSends.map((failed) => (
              <FailedBubble key={failed.id} failed={failed} onRetry={onRetrySend} />
            ))}
          </div>
        )}
      </div>

      {showPill ? (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-surface grad-sheen px-3 py-1.5 text-sm font-medium text-fg shadow-float"
        >
          Novas mensagens
          <ArrowDown className="size-4" strokeWidth={1.5} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
