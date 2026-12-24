// Da lista de mensagens às entradas que a tela desenha (função pura, sem React; desenho em `docs/identidade/telas/20-conversa-ui.html`, regras C1 a C9 em `docs/plano-conversa.md`).
//
// Uma execução é UMA entrada (`AnswerEntry`, a caixa): a origem quando o dono não pediu, os textos que valem leitura, as ações com as frases de andamento guardadas e o que mudou
// (docs, tabelas, memória, Alma, assuntos, aprovação respondida). Fora da caixa ficam a mensagem do dono e os cartões que pedem uma decisão, uma retomada ou contam outra coisa.
// Enquanto a execução corre, a caixa não aparece: a linha da Faísca acima do composer (`workingPhrase`) conta o andamento, e a resposta surge inteira no fim. A exceção é a
// execução que pediu aprovação: o dono precisa do que já foi escrito para decidir, então a caixa aparece a partir daí.
import type { ActivityView, ArtifactRef, CardView, ConversationAttachment, MessageView, RoutineRunCard, RunView, TextMessageView } from '@aion/shared';
import { artifactKey } from '@/components/artifacts/artifact-card';
import { activeRunOf, type ConversationState } from './conversation-state';

/** Um passo guardado em "N ações": a frase de andamento ou a ação. `retried`: a ação falhou e a mesma ferramenta rodou de novo depois. */
export type Step = { type: 'say'; message: TextMessageView } | { type: 'action'; activity: ActivityView; retried: boolean };

export interface AnswerEntry {
  type: 'answer';
  key: string;
  /** Hora da caixa: a do último texto à vista ou, sem texto, a do último item. */
  at: string;
  /** Tudo o que a caixa representa, inclusive o que está guardado: o salto a uma mensagem guardada leva à caixa. */
  itemIds: string[];
  /** A tarefa que abriu a execução; ausente quando foi o dono quem pediu. */
  routine: RoutineRunCard | null;
  /** Os textos à vista, em ordem. O último é a resposta. */
  texts: TextMessageView[];
  steps: Step[];
  /** Tabelas e docs criados ou alterados, um por artefato: ordem da primeira vez, título do último fechamento. */
  artifacts: ArtifactRef[];
  files: ConversationAttachment[];
  /** Cartões que viram linha em "O que mudou". */
  changes: CardView[];
}

export type Entry =
  | { type: 'day'; key: string; at: string }
  | { type: 'user'; key: string; at: string; message: TextMessageView }
  | AnswerEntry
  /** Tarefas do dia que terminaram sem aviso (QUIET-01), numa linha só, no lugar da mais recente. */
  | { type: 'quiet'; key: string; at: string; itemIds: string[]; runs: { id: string; at: string; card: RoutineRunCard }[] }
  | { type: 'card'; key: string; at: string; message: CardView };

/** Texto do bot que o servidor ainda está gravando aos poucos (`streaming`): escondido até a etapa terminar. */
const isBeingWritten = (message: MessageView): boolean => message.kind === 'text' && message.role === 'assistant' && message.status === 'streaming';

/** As mensagens que a tela mostra: todas, menos o texto do bot ainda em escrita. Fonte única para as entradas e para o "tem novidade no fim". */
export const visibleItems = (items: readonly MessageView[]): MessageView[] => items.filter((message) => !isBeingWritten(message));

/** A última mensagem que a tela mostra (varre de trás para a frente, sem criar uma lista nova a cada renderização). */
export function lastVisibleItem(items: readonly MessageView[]): MessageView | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const message = items[index] as MessageView;
    if (!isBeingWritten(message)) return message;
  }
  return undefined;
}

/** Tamanho máximo de uma frase de andamento. A mais longa medida com o Haiku está em `timeline.test.ts`. */
const NARRATION_MAX_CHARS = 200;
/** Resposta final menor que isto ("Pronto.") pode depender do texto anterior: nesse caso ele fica à vista. */
const THIN_ANSWER_CHARS = 40;
/** O que anuncia um próximo passo, em português e em inglês (o idioma das respostas é escolha do dono). */
const NEXT_STEP = /(?<!\p{L})(vou|vamos|deixe-me|deixa eu|agora|i'll|i’ll|i will|let me|let's|let’s)(?!\p{L})/iu;
/**
 * Quebra de linha, lista, título, citação, tabela, código, link, pergunta, negrito, valor em dinheiro ou porcentagem: conteúdo para o dono, nunca andamento. Os três últimos vêm da
 * medição com o Haiku, que às vezes junta o resultado e o aviso ("18% de 2.350 é **R$ 423,00**. Agora vou guardar na memória").
 */
const CONTENT_MARK = /[\n|`?*%]|R\$|https?:|\]\(|^\s*([-+#>]|\d+[.)])\s/;

const isOneLiner = (text: string): boolean => text.trim().length <= NARRATION_MAX_CHARS && !CONTENT_MARK.test(text.trim());

/**
 * Se o texto é só andamento ("Vou olhar sua caixa de entrada.") e pode ficar guardado em "N ações" (C3 e C4). Na dúvida o texto aparece: é preciso ser uma frase curta sem
 * conteúdo, anunciar um próximo passo e ter um texto final que se sustente sozinho.
 */
export function isNarration(message: TextMessageView, answer: TextMessageView): boolean {
  return message.id !== answer.id && message.incomplete !== true && isOneLiner(message.content) && NEXT_STEP.test(message.content) && answer.content.trim().length >= THIN_ANSWER_CHARS;
}

/** Cartões que viram linha em "O que mudou" da resposta que os causou. A aprovação só depois de respondida. */
const isChange = ({ card }: CardView): boolean =>
  card.type === 'memory_updated' || card.type === 'soul_updated' || card.type === 'topic_noted' || card.type === 'follow_up_noted' || (card.type === 'approval' && card.status !== 'pending');

/** A execução de tarefa que deu certo, corre ou foi interrompida: vira a origem da caixa. A que falhou, estourou o limite ou expirou continua cartão. */
const originOf = (message: MessageView): RoutineRunCard | null =>
  message.kind === 'card' && message.card.type === 'routine_run' && ['running', 'completed', 'interrupted'].includes(message.card.state) ? message.card : null;

/** Monta a caixa com os itens de uma execução. Nula quando não há nada a mostrar além da origem. */
function answerOf(key: string, items: readonly MessageView[]): AnswerEntry | null {
  const texts = items.filter((item): item is TextMessageView => item.kind === 'text');
  const activities = items.filter((item): item is ActivityView => item.kind === 'activity');
  const changes = items.filter((item): item is CardView => item.kind === 'card' && isChange(item));
  if (texts.length + activities.length + changes.length === 0) return null;
  const answer = texts.at(-1);
  const steps: Step[] = [];
  const shown: TextMessageView[] = [];
  items.forEach((item, index) => {
    if (item.kind === 'activity') {
      steps.push({ type: 'action', activity: item, retried: item.status === 'failed' && activities.some((other) => other.tool === item.tool && items.indexOf(other) > index) });
    } else if (item.kind === 'text') {
      const actsLater = items.slice(index + 1).some((other) => other.kind === 'activity');
      if (answer !== undefined && actsLater && isNarration(item, answer)) steps.push({ type: 'say', message: item });
      else shown.push(item);
    }
  });
  // Um `Map.set` numa chave que já existe troca o valor e mantém a posição: é a regra "ordem da primeira vez, título do último".
  const artifacts = new Map<string, ArtifactRef>();
  for (const activity of activities) for (const ref of activity.artifacts ?? []) artifacts.set(artifactKey(ref), ref);
  return {
    type: 'answer',
    key,
    at: (shown.at(-1) ?? items.at(-1) ?? { createdAt: '' }).createdAt,
    itemIds: items.map((item) => item.id),
    routine: items.map(originOf).find((card) => card !== null) ?? null,
    texts: shown,
    steps,
    artifacts: [...artifacts.values()],
    files: activities.flatMap((activity) => (activity.attachments ?? []).filter((file) => file.kind === 'generated')),
    changes,
  };
}

/**
 * As entradas da conversa, em ordem. `runs` são as execuções abertas; `dayOf` dá o dia de calendário no fuso do dono. A caixa entra no lugar do primeiro item que a execução
 * produziu depois da última mensagem do dono nela, para o complemento lido no meio ficar acima da resposta que o considera.
 */
export function buildEntries(items: readonly MessageView[], runs: readonly RunView[], dayOf: (iso: string) => string): Entry[] {
  const visible = visibleItems(items);
  const open = new Set(runs.map((run) => run.id));
  const boxed = new Map<string, { item: MessageView; index: number }[]>();
  const lastOwner = new Map<string, number>();
  /** Posição do último pedido de aprovação de cada execução: com ela aberta, a caixa só vai até ali (o que vem depois é andamento e fica na linha ao vivo). */
  const askedApproval = new Map<string, number>();
  const isOwner = (item: MessageView): boolean => item.kind === 'text' && item.role === 'user';
  /** O item entra na caixa da execução dele. Sem execução só a mensagem que o agente começou, com a chave dela (abaixo). */
  const inBox = (item: MessageView): boolean => !isOwner(item) && (item.kind !== 'card' || isChange(item) || originOf(item) !== null);

  let loose: string | null = null;
  const boxOf = new Map<string, string>();
  visible.forEach((item, index) => {
    if (item.runId !== null && isOwner(item)) lastOwner.set(item.runId, index);
    if (item.runId !== null && item.kind === 'card' && item.card.type === 'approval') askedApproval.set(item.runId, index);
    // Sem execução (mensagem que o agente começou): o texto abre uma caixa e os cartões logo depois dele, como o assunto anotado, entram nela.
    if (item.runId === null) {
      const change = item.kind === 'card' && isChange(item);
      if (!isOwner(item) && item.kind !== 'card') loose = `item:${item.id}`;
      else if (!change) loose = null;
      if (loose === null) return;
      boxOf.set(item.id, loose);
    } else {
      loose = null;
      if (!inBox(item)) return;
      boxOf.set(item.id, `run:${item.runId}`);
    }
    const key = boxOf.get(item.id) as string;
    boxed.set(key, [...(boxed.get(key) ?? []), { item, index }]);
  });

  const entries: Entry[] = [];
  const done = new Set<string>();
  const quietByDay = new Map<string, Extract<Entry, { type: 'quiet' }>>();
  const emit = (key: string): void => {
    if (done.has(key)) return;
    done.add(key);
    const all = boxed.get(key) ?? [];
    const runId = all[0]?.item.runId ?? null;
    const until = runId === null || !open.has(runId) ? Infinity : (askedApproval.get(runId) ?? -1);
    const members = all.filter(({ index }) => index <= until).map(({ item }) => item);
    const built = answerOf(key, members);
    // Aberta e sem nada para ler ainda (só ações): a linha ao vivo já conta isso.
    const entry = until !== Infinity && built !== null && built.texts.length + built.changes.length === 0 ? null : built;
    const origin = members.find((item) => originOf(item) !== null) as CardView | undefined;
    const routine = origin === undefined ? null : originOf(origin);
    if (origin !== undefined && routine?.quietReason !== undefined && (entry === null || entry.changes.length + entry.artifacts.length === 0)) {
      const day = dayOf(origin.createdAt);
      const known = quietByDay.get(day);
      if (known !== undefined) entries.splice(entries.indexOf(known), 1);
      const line = known ?? { type: 'quiet' as const, key: `quiet:${origin.id}`, at: origin.createdAt, itemIds: [], runs: [] };
      line.at = origin.createdAt;
      line.itemIds.push(...members.map((item) => item.id));
      line.runs.push({ id: origin.id, at: origin.createdAt, card: routine });
      quietByDay.set(day, line);
      entries.push(line);
    } else if (entry !== null) entries.push(entry);
    else if (origin !== undefined && built === null) entries.push({ type: 'card', key: origin.id, at: origin.createdAt, message: origin });
  };

  visible.forEach((item, index) => {
    if (item.kind === 'text' && item.role === 'user') entries.push({ type: 'user', key: item.id, at: item.createdAt, message: item });
    const key = boxOf.get(item.id) ?? (item.runId === null || isOwner(item) ? null : `run:${item.runId}`);
    const owner = item.runId === null ? -1 : (lastOwner.get(item.runId) ?? -1);
    // Depois da última mensagem do dono na execução: o primeiro item dela traz a caixa. Execução que não produziu mais nada a mostra logo abaixo dessa mensagem.
    const nothingAfter = index === owner && !visible.slice(index + 1).some((other) => other.runId === item.runId);
    if (nothingAfter && item.runId !== null && boxed.has(`run:${item.runId}`)) emit(`run:${item.runId}`);
    else if (key !== null && index > owner && boxed.has(key)) emit(key);
    if (item.kind === 'card' && !boxOf.has(item.id)) entries.push({ type: 'card', key: item.id, at: item.createdAt, message: item });
  });

  // Separador de dia (C9), sem voltar no tempo quando a caixa traz a hora da resposta e o cartão ao lado é um pouco mais antigo.
  const dated: Entry[] = [];
  let current = '';
  for (const entry of entries) {
    const day = dayOf(entry.at);
    if (day > current) {
      dated.push({ type: 'day', key: `dia:${day}`, at: entry.at });
      current = day;
    }
    dated.push(entry);
  }
  return dated;
}

/** "3 ações", "1 ação". */
export const actionsLabel = (count: number): string => `${count} ${count === 1 ? 'ação' : 'ações'}`;

/**
 * A última frase que o agente escreveu na execução em curso, para a linha ao vivo (C5). Só a frase de uma linha: texto longo espera a caixa. Nula sem frase.
 */
export function liveSentence(items: readonly MessageView[], runId: string | undefined): string | null {
  const last = visibleItems(items).findLast((item): item is TextMessageView => item.kind === 'text' && item.role === 'assistant' && item.runId !== null && item.runId === runId);
  return last !== undefined && isOneLiner(last.content) ? last.content.trim() : null;
}

/**
 * Frase da linha da Faísca acima do composer quando o agente não escreveu nenhuma (ID-04): o que o bot está fazendo agora, em PT-BR e no presente. Fonte única das frases: a tela só as mostra.
 * Vem do que a execução ativa tem em curso (`activities` são as atividades dela): aprovação pendente vence; depois a ÚLTIMA ferramenta em andamento. O texto de `label` do
 * worker fica no passado ("Buscou e-mails") e o do Composio é o slug, então a frase sai de `activity.tool` (o slug da ação ou o alvo do `use_tool`) e dos argumentos.
 * Só há frase própria para o que o dono entende de relance (busca de e-mails no Gmail e leitura de doc); o resto é "Trabalhando…", que é também o que vale entre ferramentas.
 * `docTitleOf` resolve o título pela lista de docs que a web já lê; doc fora dela (sem acesso ou excluído) cai em "Trabalhando…", nunca em id nem em erro.
 */
export function workingPhrase(
  activities: readonly ActivityView[],
  waitingApproval: boolean,
  docTitleOf: (docId: string) => string | null,
): string {
  if (waitingApproval) return 'Aguardando sua aprovação';
  const current = runningActivity(activities);
  if (current !== undefined && EMAIL_SEARCH_TOOLS.has(current.tool)) return 'Procurando e-mails no Gmail…';
  const docId = workingDocId(activities);
  if (docId !== null) {
    const title = docTitleOf(docId);
    if (title !== null) return `Lendo o doc ${title}…`;
  }
  return 'Trabalhando…';
}

/** O bot parou esperando o dono: a execução está em `waiting_approval` ou uma das atividades em andamento espera a resposta (as duas marcas chegam por caminhos diferentes, snapshot e SSE). */
export const isWaitingApproval = (runStatus: string | undefined, activities: readonly ActivityView[]): boolean =>
  runStatus === 'waiting_approval' || activities.some((activity) => activity.status === 'running' && activity.awaitingApproval);

/** Ações do Composio que buscam e-mails no Gmail (o slug chega em `activity.tool`, também quando a chamada passou pela porta do conector). */
const EMAIL_SEARCH_TOOLS: ReadonlySet<string> = new Set(['GMAIL_FETCH_EMAILS', 'GMAIL_LIST_MESSAGES']);

/** A última atividade ainda em andamento (a que o bot está executando agora). */
const runningActivity = (activities: readonly ActivityView[]): ActivityView | undefined => activities.findLast((activity) => activity.status === 'running');

/**
 * O doc que a ferramenta em andamento está lendo (`doc_read`), pelo `docId` dos argumentos, ou nulo. A tela usa para buscar a lista de docs só quando precisa do título.
 * Argumento truncado ou que não é JSON (o servidor trunca o texto) não tem doc: devolve nulo em vez de lançar.
 */
export function workingDocId(activities: readonly ActivityView[]): string | null {
  const current = runningActivity(activities);
  if (current?.tool !== 'doc_read') return null;
  try {
    const docId = (JSON.parse(current.arguments) as { docId?: unknown } | null)?.docId;
    return typeof docId === 'string' ? docId : null;
  } catch {
    return null;
  }
}

/**
 * A conversa está trabalhando (a linha da Faísca aparece): há execução ativa (rodando ou aguardando aprovação). A execução na fila não conta: ela aparece como bolha ou
 * cartão "Na fila" e a linha esperaria o que ainda não começou.
 */
export const isWorking = (state: ConversationState): boolean => activeRunOf(state) !== null;
