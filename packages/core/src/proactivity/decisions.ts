// Laço da proatividade no worker (P2 a P8 e P12 de `docs/plano-proatividade.md`): quando chega a hora de um acompanhamento ou de uma olhada, decide se o agente fala ou
// cala e grava a mensagem na conversa com o aviso.
//
// Uma olhada (`look-schedule.ts`) confere primeiro os limites e depois o que há de novo (`news.ts`), sem modelo; sem novidade termina aí, menos a olhada livre do dia. Só
// então segue o mesmo fluxo de um acompanhamento vencido:
//   1. RESERVA (transação que trava `app_settings`, sem modelo): chave, silêncio, mensagens, decisões e gasto do dia, mensagens sem resposta (que não seguram a etapa de um assunto). Passou, grava a decisão
//      `pending` com o pior caso do custo. A trava é a mesma do desligamento e serializa dois workers: juntos não passam de nenhum teto.
//   2. DECISÃO: uma chamada curta ao Haiku (`decision-prompt.ts`), sem ferramentas e sem cache, que já traz a mensagem pronta. Ela pode pedir UMA pesquisa na web, feita pelo servidor, e aí uma segunda
//      chamada decide com o resultado. Com e-mail nas novidades não há pesquisa: o texto de um estranho não pode compor o que sai para a web.
//   3. ENTREGA (transação, mesma trava): confere tudo de novo e se a conversa não andou; só então grava mensagem, evento, aviso e o fim do acompanhamento.
//      Com e-mail nas novidades a decisão pode ser CUIDAR (P14 e P15): a mensagem sai com o assunto e as etapas na mesma transação, e o compromisso vai para a agenda depois dela.
//
// O que ainda não cabe (silêncio, teto, dono na conversa) espera, até `EXPIRE_AFTER_MS` depois da hora marcada; aí expira sem chamar o modelo.
// ponytail: uma olhada trata um assunto só e avança as fontes; com passagem e fatura novas na mesma olhada, a segunda se perde. Decidir por e-mail se isso aparecer no uso.
// Log e auditoria levam só ids, resultado e números; o motivo e o assunto ficam nas tabelas da proatividade.
// ponytail: o que já foi olhado sem novidade fica só na memória do processo; com mais de um worker, cada um leria as fontes (sem gastar modelo a mais). Gravar se houver mais de um.
import { FOLLOW_UP_MAX_PENDING, PROACTIVITY_DAILY_USD, PROACTIVITY_DECISIONS_PER_DAY, PROACTIVITY_MESSAGES_PER_DAY, proactivitySearchesPerDay, proactivityUnansweredLimit, type LanguageCode, type ProactivitySettings } from '@aion/shared';
import { recordAudit } from '../audit';
import { recordConversationEvent } from '../conversation/events';
import type { ProviderClient } from '../credentials/opencode-go';
import type { CredentialService } from '../credentials/service';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import type { Logger } from '../logging';
import { loadContextMemories } from '../memory/service';
import type { ChatUsage } from '../models/chat-protocols';
import { MODEL_PRICES } from '../models/prices';
import { hasLivePresence } from '../presence/service';
import { enqueueProactivePush } from '../push/outbox';
import { mergeEvidence, parseEvidence, validateEvidence, type EvidenceProvenance } from '../runs/evidence-provenance';
import { readAppSettings, readWebSearchEnabled } from '../settings/service';
import type { WebToolSource } from '../runs/web-tools';
import { DECISION_MAX_CHARS, DECISION_MAX_OUTPUT_TOKENS, SEARCH_MAX_CHARS, decisionTurns, parseDecision, type Decision, type DecisionInput, type DecisionMessage } from './decision-prompt';
import { lessMarks } from './feedback';
import { dueLook } from './look-schedule';
import { saveCursors, type News, type NewsReader } from './news';
import { inQuietHours } from './quiet-hours';
import { resolveFollowUps } from './resolve-followups';
import { readProactivity } from './service';
import type { CareInput, TopicService } from './topics';
import { localDateTimeToInstant } from '../routines/zoned-time';

/** A decisão roda sempre no Haiku, o modelo em que os textos e os tetos foram medidos (MODEL-01, P12), seja qual for o modelo da conversa. */
const DECISION_MODELS = [
  { credential: 'anthropic', model: 'anthropic/claude-haiku-5-5' },
  { credential: 'provider', model: 'opencode/claude-haiku-5-5' },
] as const;
type DecisionModel = (typeof DECISION_MODELS)[number]['model'];

/** Compromisso de e-mail sem hora de fim. */
const EVENT_DEFAULT_MS = 3_600_000;
const MAX_AHEAD_MS = 366 * 86_400_000;
/** O fim da mensagem de quem passa a cuidar de um assunto: escrito pelo servidor, que sabe o que houve com a agenda. */
const CARE_CLOSING: Record<LanguageCode, { plain: string; created: string; existing: string; which: (labels: string) => string }> = {
  'pt-BR': { plain: 'Vou cuidando disso.', created: 'Já coloquei na agenda e vou cuidando dos preparativos.', existing: 'Já está na sua agenda, e vou cuidando dos preparativos.', which: (labels) => `Vou cuidando disso. Em qual agenda coloco: ${labels}?` },
  en: { plain: "I'll take care of it.", created: "I've put it on your calendar and I'll handle the preparations.", existing: "It's already on your calendar, and I'll handle the preparations.", which: (labels) => `I'll take care of it. Which calendar should I use: ${labels}?` },
  es: { plain: 'Me encargo de esto.', created: 'Ya lo puse en tu agenda y me encargo de los preparativos.', existing: 'Ya está en tu agenda, y me encargo de los preparativos.', which: (labels) => `Me encargo de esto. ¿En qué agenda lo pongo: ${labels}?` },
};

const EXPIRE_AFTER_MS = 24 * 3_600_000;
/** Conversa parada há menos que isto ainda está em andamento: o agente não a interrompe. */
const CONVERSATION_GAP_MS = 10 * 60_000;
/** Espera antes de decidir de novo o mesmo acompanhamento, depois de falha ou de o momento ter passado. */
const RETRY_AFTER_MS = 30 * 60_000;
/** Decisão `pending` mais velha que isto é de um worker que caiu. Fica acima do prazo da chamada. */
const STALE_AFTER_MS = 10 * 60_000;
const CALL_TIMEOUT_MS = 90_000;
const KEEP_DECISIONS_DAYS = 30;
/** Menos caracteres por token do que o português mede: a reserva erra para mais. */
const MIN_CHARS_PER_TOKEN = 2;

const priceOf = (model: DecisionModel) => MODEL_PRICES[model]!;
const worstCaseUsd = (model: DecisionModel, extraChars = 0): number => (((DECISION_MAX_CHARS + extraChars) / MIN_CHARS_PER_TOKEN) * priceOf(model).input + DECISION_MAX_OUTPUT_TOKENS * priceOf(model).output) / 1e6;

/** Custo da chamada, ou nulo quando o provedor não informou o uso (vale então a reserva). */
function costUsd(model: DecisionModel, { inputTokens, cachedTokens = 0, cacheWriteTokens = 0, outputTokens }: ChatUsage): number | null {
  if (inputTokens === undefined || outputTokens === undefined) return null;
  const price = priceOf(model);
  const fresh = Math.max(0, inputTokens - cachedTokens - cacheWriteTokens);
  return (fresh * price.input + cachedTokens * price.cached + cacheWriteTokens * (price.cacheWrite ?? price.input) + outputTokens * price.output) / 1e6;
}

const localDay = (at: Date, timeZone: string): string => at.toLocaleDateString('sv-SE', { timeZone });
const stamp = (at: Date, timeZone: string): string => at.toLocaleString('pt-BR', { timeZone, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

type Topic = { kind: 'followup'; id: string; subject: string; dueAt: Date; notedAt: Date; /** A etapa pertence a um assunto que o dono vê na tela. */ care: { title: string; startsAt: Date | null } | null } | { kind: 'look'; news: News };

/** O agente e a conversa em que ele falaria. */
interface Target {
  botId: string;
  botName: string;
  conversationId: string;
}
interface Reserved extends Target {
  decisionId: string;
  topic: Topic;
  level: number;
}
/** Um assunto de e-mail pronto para gravar, com o fim da mensagem antes e depois de a agenda responder. */
interface Care {
  input: CareInput;
  closing: string;
  done: { created: string; existing: string };
}
interface NotedCare {
  topicId: string;
  messageId: string;
}
interface Access {
  apiKey: string;
  model: DecisionModel;
}

export interface ProactivityLoopOptions {
  pool: Pool;
  provider: Pick<ProviderClient, 'streamChat'>;
  credentials: Pick<CredentialService, 'revealKey'>;
  logger: Logger;
  now?: () => Date;
  config?: Partial<ProactivityLoopConfig>;
  /** De onde vêm as novidades das olhadas. Sem ele só os acompanhamentos decidem. */
  news?: Pick<NewsReader, 'read' | 'stillReleased'>;
  /** A pesquisa antes de falar, que ainda depende da chave "Pesquisa na web" do dono. */
  web?: Pick<WebToolSource, 'lookup'>;
  /** Os assuntos com etapas: cuidar do que chegou por e-mail e concluir o compromisso que ficou no meio de uma queda. */
  topics?: Pick<TopicService, 'resume' | 'chooseCalendar' | 'isKnown' | 'note' | 'settle'>;
}
export interface ProactivityLoopConfig {
  pollMs: number;
}

export class ProactivityLoop {
  private readonly pool: Pool;
  private readonly provider: Pick<ProviderClient, 'streamChat'>;
  private readonly credentials: Pick<CredentialService, 'revealKey'>;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly pollMs: number;
  private readonly news: ProactivityLoopOptions['news'];
  private readonly web: ProactivityLoopOptions['web'];
  private readonly topics: ProactivityLoopOptions['topics'];
  /** O horário da última olhada já encerrada de cada agente, para não reler as fontes a cada ciclo. */
  private readonly looked = new Map<string, number>();
  private readonly abort = new AbortController();
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<unknown> = Promise.resolve();

  constructor({ pool, provider, credentials, logger, now = () => new Date(), config = {}, news, web, topics }: ProactivityLoopOptions) {
    this.pool = pool;
    this.provider = provider;
    this.credentials = credentials;
    this.logger = logger;
    this.now = now;
    this.pollMs = config.pollMs ?? 60_000;
    this.news = news;
    this.web = web;
    this.topics = topics;
  }

  start(): void {
    if (this.timer !== null || this.abort.signal.aborted) return;
    const tick = () => {
      this.ticking = this.tickOnce()
        .catch((error: unknown) => this.logger.error({ err: error }, 'falha no ciclo da proatividade'))
        .finally(() => {
          if (!this.abort.signal.aborted) this.timer = setTimeout(tick, this.pollMs);
        });
    };
    this.timer = setTimeout(tick, 0);
  }

  /** Para o laço e aborta a chamada em curso; a decisão interrompida fica como falha e o acompanhamento volta a ser tentado depois. */
  async stop(): Promise<void> {
    this.abort.abort();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    await this.ticking;
  }

  /** Trata os acompanhamentos e as olhadas que podem ser decididos agora, um por vez. Devolve quantos decidiu. Exposto para os testes. */
  async tickOnce(): Promise<number> {
    if ((await readProactivity(this.pool)).enabled !== true) return 0;
    await this.sweep();
    await this.topics?.resume();
    const access = await this.modelAccess();
    if (access === null) return 0;
    let decided = 0;
    while (!this.abort.signal.aborted) {
      const reserved = await this.reserveFollowUp(access.model);
      if (reserved === null) break;
      await this.decide(reserved, access);
      decided += 1;
    }
    return decided + (await this.looks(access));
  }

  /** As olhadas que valem agora. O que não pode falar nem chega a ler as fontes. */
  private async looks(access: Access): Promise<number> {
    if (this.news === undefined) return 0;
    const { timeZone } = await readAppSettings(this.pool);
    const settings = await readProactivity(this.pool);
    const bots = await this.pool.query<{ id: string; name: string; conversation_id: string }>(
      'SELECT b.id, b.name, c.id AS conversation_id FROM bots b JOIN conversations c ON c.bot_id = b.id WHERE b.archived_at IS NULL AND b.proactive ORDER BY b.id',
    );
    const ids = bots.rows.map((row) => row.id);
    let decided = 0;
    for (const { id, name, conversation_id } of bots.rows) {
      if (this.abort.signal.aborted) break;
      const look = dueLook(id, ids, this.now(), settings, timeZone);
      if (look === null || this.looked.get(id) === look.at) continue;
      const target: Target = { botId: id, botName: name, conversationId: conversation_id };
      try {
        const open = await withTransaction(this.pool, async (tx) => (await this.budget(tx, this.now(), timeZone, access.model)) !== null && (await this.canLook(tx, target, look.at)));
        if (!open) continue;
        const news = await this.news.read(id, settings, timeZone, (at) => stamp(at, timeZone), AbortSignal.any([this.abort.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]));
        if (news.lines.length === 0 && !look.free) {
          this.looked.set(id, look.at);
          await saveCursors(this.pool, id, news.cursors, news.readAt);
          continue;
        }
        const reserved = await this.reserveLook(target, look.at, news, access.model);
        if (reserved === null) continue;
        this.looked.set(id, look.at);
        await this.decide(reserved, access);
        decided += 1;
      } catch (error) {
        // Uma olhada com defeito não impede as dos outros agentes; a próxima cobre a novidade.
        this.looked.set(id, look.at);
        this.logger.error({ err: error, botId: id }, 'olhada da proatividade falhou');
      }
    }
    return decided;
  }

  private async modelAccess(): Promise<Access | null> {
    for (const { credential, model } of DECISION_MODELS) {
      const apiKey = await this.credentials.revealKey(credential);
      if (apiKey !== null) return { apiKey, model };
    }
    return null;
  }

  /** Encerra o que ficou para trás: decisão de worker que caiu, acompanhamento velho demais e o histórico além de 30 dias. */
  private async sweep(): Promise<void> {
    const at = this.now();
    const ago = (ms: number) => new Date(at.getTime() - ms);
    await this.pool.query("UPDATE proactive_decisions SET outcome = 'failed', finished_at = $1 WHERE outcome = 'pending' AND created_at < $2", [at, ago(STALE_AFTER_MS)]);
    await this.pool.query('DELETE FROM proactive_decisions WHERE created_at < $1', [ago(KEEP_DECISIONS_DAYS * 86_400_000)]);
    const old = await this.pool.query<{ id: string }>("SELECT id FROM proactive_followups WHERE status = 'pending' AND due_at < $1", [ago(EXPIRE_AFTER_MS)]);
    for (const { id } of old.rows) await withTransaction(this.pool, (tx) => resolveFollowUps(tx, { status: 'expired', at, id }));
  }

  /** O dono aceita uma mensagem agora? Chave, silêncio, teto de mensagens do dia e, menos para a etapa de um assunto, mensagens sem resposta. Devolve as preferências, ou nulo. Exige a trava de `app_settings`. */
  private async canSpeak(tx: Queryable, at: Date, timeZone: string, step = false): Promise<ProactivitySettings | null> {
    const settings = await readProactivity(tx, { lock: true });
    if (settings.enabled !== true || inQuietHours(settings, at, timeZone)) return null;
    const today = await tx.query<{ total: number }>("SELECT count(*)::int AS total FROM proactive_decisions WHERE local_day = $1 AND outcome = 'spoke'", [localDay(at, timeZone)]);
    if (today.rows[0]!.total >= PROACTIVITY_MESSAGES_PER_DAY[settings.level]!) return null;
    return !step && (await this.isIgnored(tx, settings.level)) ? null : settings;
  }

  /** As últimas mensagens ficaram sem resposta até o limite do nível? Sem resposta = nenhuma mensagem do dono, a nenhum agente, depois dela. As etapas contam aqui, mas não param por isto. */
  private async isIgnored(tx: Queryable, level: number): Promise<boolean> {
    const limit = proactivityUnansweredLimit(level);
    const ignored = await tx.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM (SELECT message_id FROM proactive_decisions WHERE outcome = 'spoke' ORDER BY finished_at DESC LIMIT $1) d
        WHERE d.message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id > d.message_id AND m.role = 'user')`,
      [limit],
    );
    return ignored.rows[0]!.total >= limit;
  }

  /** `canSpeak` mais o que a chamada consome: decisões e gasto do dia. Nulo = o modelo não pode ser chamado. */
  private async budget(tx: Queryable, at: Date, timeZone: string, model: DecisionModel, step = false): Promise<ProactivitySettings | null> {
    const settings = await this.canSpeak(tx, at, timeZone, step);
    if (settings === null) return null;
    const spent = await tx.query<{ decisions: number; usd: number }>(
      'SELECT count(*)::int AS decisions, coalesce(sum(coalesce(cost_usd, reserved_usd)), 0)::float8 AS usd FROM proactive_decisions WHERE local_day = $1',
      [localDay(at, timeZone)],
    );
    const { decisions, usd } = spent.rows[0]!;
    return decisions >= PROACTIVITY_DECISIONS_PER_DAY[settings.level]! || usd + worstCaseUsd(model) > PROACTIVITY_DAILY_USD[settings.level]! ? null : settings;
  }

  /** O agente está livre e ninguém está na conversa, e esta olhada ainda não gerou decisão? */
  private async canLook(tx: Queryable, { botId, conversationId }: Target, lookAt: number): Promise<boolean> {
    const at = this.now();
    const open = await tx.query(
      `SELECT 1 FROM bots b WHERE b.id = $1 AND b.archived_at IS NULL AND b.proactive
          AND NOT EXISTS (SELECT 1 FROM proactive_decisions d WHERE d.bot_id = b.id AND (d.outcome = 'pending' OR (d.source = 'look' AND d.created_at >= $3)))
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = $2 AND m.created_at > $4)
          AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.conversation_id = $2 AND r.status IN ('queued', 'running', 'waiting_approval'))`,
      [botId, conversationId, new Date(lookAt), new Date(at.getTime() - CONVERSATION_GAP_MS)],
    );
    return (open.rowCount ?? 0) > 0 && !(await hasLivePresence(tx, conversationId, at));
  }

  /** Passo 1 de uma olhada com o que dizer: confere tudo de novo, agora com a novidade em mãos, e reserva. */
  private async reserveLook(target: Target, lookAt: number, news: News, model: DecisionModel): Promise<Reserved | null> {
    return withTransaction(this.pool, async (tx) => {
      const at = this.now();
      const { timeZone } = await readAppSettings(tx);
      const settings = await this.budget(tx, at, timeZone, model);
      if (settings === null || !(await this.canLook(tx, target, lookAt))) return null;
      const decision = await tx.query<{ id: string }>(
        "INSERT INTO proactive_decisions (bot_id, source, local_day, model, reserved_usd, created_at) VALUES ($1, 'look', $2, $3, $4, $5) RETURNING id",
        [target.botId, localDay(at, timeZone), model, worstCaseUsd(model), news.readAt],
      );
      return { ...target, decisionId: decision.rows[0]!.id, topic: { kind: 'look', news }, level: settings.level };
    });
  }

  /** Passo 1 de um acompanhamento: escolhe o próximo e reserva a decisão. Nulo = nada pode ser decidido agora. */
  private async reserveFollowUp(model: DecisionModel): Promise<Reserved | null> {
    return withTransaction(this.pool, async (tx) => {
      const at = this.now();
      const { timeZone } = await readAppSettings(tx);
      const settings = await this.budget(tx, at, timeZone, model, true);
      if (settings === null) return null;
      // O dono não respondeu às últimas: só as etapas de um assunto, que ele vê e pode parar, seguem.
      const onlySteps = await this.isIgnored(tx, settings.level);

      const due = await tx.query<{ id: string; subject: string; due_at: Date; created_at: Date; bot_id: string; name: string; conversation_id: string; title: string | null; starts_at: Date | null }>(
        `SELECT f.id, f.subject, f.due_at, f.created_at, f.bot_id, b.name, c.id AS conversation_id, t.title, t.starts_at
           FROM proactive_followups f LEFT JOIN proactive_topics t ON t.id = f.topic_id JOIN bots b ON b.id = f.bot_id JOIN conversations c ON c.bot_id = b.id
          WHERE f.status = 'pending' AND f.due_at <= $1 AND b.archived_at IS NULL AND b.proactive AND (NOT $4 OR f.topic_id IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM proactive_decisions d WHERE d.followup_id = f.id AND (d.outcome = 'pending' OR d.finished_at > $2))
            AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.created_at > $3)
            AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.conversation_id = c.id AND r.status IN ('queued', 'running', 'waiting_approval'))
          ORDER BY f.due_at, f.id`,
        [at, new Date(at.getTime() - RETRY_AFTER_MS), new Date(at.getTime() - CONVERSATION_GAP_MS), onlySteps],
      );
      for (const row of due.rows) {
        if (await hasLivePresence(tx, row.conversation_id, at)) continue;
        const decision = await tx.query<{ id: string }>(
          "INSERT INTO proactive_decisions (bot_id, followup_id, source, local_day, model, reserved_usd, created_at) VALUES ($1, $2, 'followup', $3, $4, $5, $6) RETURNING id",
          [row.bot_id, row.id, localDay(at, timeZone), model, worstCaseUsd(model), at],
        );
        return {
          decisionId: decision.rows[0]!.id, topic: { kind: 'followup', id: row.id, subject: row.subject, dueAt: row.due_at, notedAt: row.created_at, care: row.title === null ? null : { title: row.title, startsAt: row.starts_at } },
          botId: row.bot_id, botName: row.name, conversationId: row.conversation_id, level: settings.level,
        };
      }
      return null;
    });
  }

  /** Uma chamada ao modelo: o texto e o uso dela somado ao que a decisão já gastou. */
  private async ask(input: DecisionInput, reserved: Reserved, { apiKey, model }: Access, usage: ChatUsage): Promise<Decision | null> {
    let text = '';
    let last: ChatUsage = {};
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]);
    const request = { model, sessionId: reserved.decisionId, turns: decisionTurns(input), effort: 'low', maxTokens: DECISION_MAX_OUTPUT_TOKENS, retryOnRateLimit: true, cache: false };
    try {
      for await (const event of this.provider.streamChat(apiKey, 'messages', request, signal)) {
        if (event.type === 'text') text += event.text;
        else if (event.type === 'usage') last = { ...last, ...event.usage };
      }
    } finally {
      for (const key of ['inputTokens', 'cachedTokens', 'cacheWriteTokens', 'outputTokens'] as const) {
        if (last[key] !== undefined) usage[key] = (usage[key] ?? 0) + last[key];
      }
    }
    return parseDecision(text);
  }

  /** Esta decisão pode pesquisar? Exige a pesquisa ligada pelo dono, nenhum e-mail nas novidades e vaga no dia. */
  private async canSearch({ topic, level }: Reserved): Promise<boolean> {
    if (this.web === undefined || (topic.kind === 'look' && topic.news.email) || !(await readWebSearchEnabled(this.pool))) return false;
    const { timeZone } = await readAppSettings(this.pool);
    const used = await this.pool.query<{ total: number }>('SELECT count(*)::int AS total FROM proactive_decisions WHERE local_day = $1 AND searched', [localDay(this.now(), timeZone)]);
    return used.rows[0]!.total < proactivitySearchesPerDay(level);
  }

  /** Reserva a pesquisa e a segunda chamada, sob a mesma trava dos tetos. */
  private async reserveSearch({ decisionId, level }: Reserved, model: DecisionModel): Promise<boolean> {
    return withTransaction(this.pool, async (tx) => {
      await readProactivity(tx, { lock: true });
      const extra = worstCaseUsd(model, SEARCH_MAX_CHARS);
      const updated = await tx.query(
        `UPDATE proactive_decisions d SET searched = true, reserved_usd = d.reserved_usd + $2
          WHERE d.id = $1 AND d.outcome = 'pending'
            AND (SELECT count(*) FROM proactive_decisions o WHERE o.local_day = d.local_day AND o.searched) < $3
            AND (SELECT coalesce(sum(coalesce(o.cost_usd, o.reserved_usd)), 0) FROM proactive_decisions o WHERE o.local_day = d.local_day) + $2 <= $4`,
        [decisionId, extra, proactivitySearchesPerDay(level), PROACTIVITY_DAILY_USD[level]!],
      );
      return updated.rowCount === 1;
    });
  }

  /** Passos 2 e 3. Nunca lança por causa do modelo: a falha fica na decisão e o acompanhamento é tentado de novo depois de `RETRY_AFTER_MS`. */
  private async decide(reserved: Reserved, access: Access): Promise<void> {
    const { model } = access;
    const usage: ChatUsage = {};
    let decision: Decision | null = null;
    let context: Awaited<ReturnType<ProactivityLoop['context']>> | null = null;
    try {
      context = await this.context(reserved);
      const input = { ...context.input, canSearch: await this.canSearch(reserved), canCare: this.topics !== undefined && reserved.topic.kind === 'look' && reserved.topic.news.email };
      decision = await this.ask(input, reserved, access, usage);
      if (decision?.query !== undefined) {
        const query = decision.query;
        decision = null;
        // Sem vaga, sem dinheiro ou sem resultado, a segunda chamada não sai: a decisão fica como falha e nada é dito.
        if (input.canSearch && this.web && (await this.reserveSearch(reserved, model))) {
          const result = await this.web.lookup(query, { decisionId: reserved.decisionId, botId: reserved.botId, signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]) });
          decision = await this.ask({ ...input, canSearch: false, search: { query, result } }, reserved, access, usage);
          if (decision?.query !== undefined) decision = null;
        }
      }
    } catch (error) {
      decision = null;
      this.logger.warn({ decisionId: reserved.decisionId, botId: reserved.botId, err: error }, 'decisão da proatividade falhou');
    }
    let care: Care | null = null;
    try {
      care = await this.planCare(reserved, decision);
    } catch (error) {
      decision = null;
      this.logger.warn({ decisionId: reserved.decisionId, botId: reserved.botId, err: error }, 'assunto da olhada não pôde ser montado');
    }
    const { outcome, noted } = await this.finish(reserved, { model, usage, decision, care, evidence: context?.evidence ?? mergeEvidence(), lastMessageId: context?.lastMessageId ?? '0' });
    if (noted && care) await this.settleCare(reserved, care, noted);
    this.logger.info({ decisionId: reserved.decisionId, botId: reserved.botId, outcome, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }, 'decisão da proatividade');
  }

  /** O assunto que a decisão quer cuidar, com as datas conferidas. Nulo = não há, ou nada dele ainda está por vir, e a decisão vale como mensagem comum. */
  private async planCare({ botId, conversationId, topic }: Reserved, decision: Decision | null): Promise<Care | null> {
    if (!decision?.speak || !decision.topic || !this.topics || topic.kind !== 'look' || !topic.news.email) return null;
    const { timeZone, language } = await readAppSettings(this.pool);
    const now = this.now().getTime();
    const instant = (local: string) => new Date(localDateTimeToInstant(local, timeZone));
    const ahead = (at: Date) => at.getTime() > now && at.getTime() - now <= MAX_AHEAD_MS;
    const { title, start, end, steps } = decision.topic;
    const startsAt = start ? instant(start) : null;
    const planned = steps.map((step) => ({ what: step.what, at: instant(step.at) })).filter((step) => ahead(step.at));
    if (planned.length === 0 || (startsAt && !ahead(startsAt))) return null;
    const endsAt = end ? instant(end) : null;
    const choice = startsAt ? await this.topics.chooseCalendar(botId) : null;
    const closing = CARE_CLOSING[language];
    return {
      input: {
        botId, conversationId, runId: null, source: 'email', title, steps: planned,
        ...(startsAt ? { event: { startsAt, endsAt: endsAt && endsAt > startsAt ? endsAt : new Date(startsAt.getTime() + EVENT_DEFAULT_MS), ...(choice?.state === 'ready' ? { accountId: choice.accountId } : {}) } } : {}),
      },
      closing: choice?.state === 'choose' ? closing.which(choice.labels.join(', ')) : closing.plain,
      done: { created: closing.created, existing: closing.existing },
    };
  }

  /** Depois do commit: põe o compromisso na agenda e troca o fim da mensagem pelo que aconteceu. Uma falha deixa a mensagem neutra, e `resume` conclui a agenda. */
  private async settleCare({ botId, conversationId, decisionId }: Reserved, { closing, done }: Care, { topicId, messageId }: NotedCare): Promise<void> {
    try {
      const { calendar } = await this.topics!.settle(topicId, AbortSignal.any([this.abort.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]));
      if (calendar !== 'created' && calendar !== 'existing') return;
      await withTransaction(this.pool, async (tx) => {
        await tx.query('UPDATE messages SET content = left(content, -length($2::text)) || $3 WHERE id = $1 AND right(content, length($2::text)) = $2', [messageId, closing, done[calendar]]);
        await recordConversationEvent(tx, conversationId, 'message', messageId, this.now());
      });
    } catch (error) {
      this.logger.warn({ decisionId, botId, topicId, err: error }, 'compromisso do assunto ficou para a retomada');
    }
  }

  /** O pedido curto: preferências, Alma, memória, o que o dono marcou com "Menos mensagens assim" e as últimas mensagens cuja origem o agente ainda pode ver. A mensagem que sair herda a origem delas. */
  private async context(reserved: Reserved) {
    const at = this.now();
    const [{ language, timeZone }, memories, marks, found] = await Promise.all([
      readAppSettings(this.pool),
      loadContextMemories(this.pool, reserved.botId),
      lessMarks(this.pool, reserved.conversationId),
      this.pool.query<{ id: string; role: 'user' | 'assistant'; content: string; created_at: Date; evidence_provenance: unknown }>(
        `SELECT id::text AS id, role, content, created_at, evidence_provenance FROM messages
          WHERE conversation_id = $1 AND kind = 'text' AND status = 'done' ORDER BY messages.id DESC LIMIT 12`,
        [reserved.conversationId],
      ),
    ]);
    const messages: DecisionMessage[] = [];
    const sources: EvidenceProvenance[] = [];
    for (const row of found.rows.reverse()) {
      if (row.role === 'assistant') {
        const source = parseEvidence(row.evidence_provenance);
        if (source === null || !(await validateEvidence(this.pool, reserved.conversationId, reserved.botId, source))) continue;
        sources.push(source);
      }
      messages.push({ role: row.role, at: stamp(row.created_at, timeZone), text: row.content });
    }
    const less: { origin: string; text: string }[] = [];
    for (const mark of marks) {
      const source = parseEvidence(mark.evidence);
      if (source === null || !(await validateEvidence(this.pool, reserved.conversationId, reserved.botId, source))) continue;
      sources.push(source);
      less.push({ origin: mark.origin, text: mark.content });
    }
    const { topic } = reserved;
    let subject: DecisionInput['topic'];
    if (topic.kind === 'followup') subject = {
      kind: 'followup', subject: topic.subject, dueAt: stamp(topic.dueAt, timeZone), notedAt: stamp(topic.notedAt, timeZone),
      ...(topic.care ? { care: { title: topic.care.title, startsAt: topic.care.startsAt && stamp(topic.care.startsAt, timeZone) } } : {}),
    };
    else {
      sources.push(topic.news.evidence);
      const planned = await this.pool.query<{ subject: string; due_at: Date }>("SELECT concat_ws(': ', t.title, f.subject) AS subject, f.due_at FROM proactive_followups f LEFT JOIN proactive_topics t ON t.id = f.topic_id WHERE f.bot_id = $1 AND f.status = 'pending' ORDER BY f.due_at LIMIT 8", [reserved.botId]);
      subject = { kind: 'look', news: topic.news.lines, planned: planned.rows.map((row) => `${row.subject} (${stamp(row.due_at, timeZone)})`) };
    }
    const input: Omit<DecisionInput, 'canSearch'> = {
      botName: reserved.botName, level: reserved.level, language, now: stamp(at, timeZone), topic: subject, less,
      global: memories.global, soul: memories.soul, memory: memories.bot, messages,
    };
    return { input, evidence: mergeEvidence(...sources), lastMessageId: found.rows.at(-1)?.id ?? '0' };
  }

  /** Passo 3: grava o desfecho. A mensagem só sai se tudo ainda vale; senão o acompanhamento ou a novidade espera a próxima vez. */
  private async finish(
    reserved: Reserved,
    { model, usage, decision, care, evidence, lastMessageId }: { model: DecisionModel; usage: ChatUsage; decision: Decision | null; care: Care | null; evidence: EvidenceProvenance; lastMessageId: string },
  ): Promise<{ outcome: 'spoke' | 'silent' | 'failed'; noted: NotedCare | null }> {
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      const { timeZone } = await readAppSettings(tx);
      let outcome: 'spoke' | 'silent' | 'failed' = decision === null ? 'failed' : 'silent';
      let reason = decision?.reason ?? '';
      let messageId: string | null = null;
      const { topic } = reserved;
      const step = topic.kind === 'followup' ? topic.care : null;
      let noted: NotedCare | null = null;
      const allowed = (await this.canSpeak(tx, at, timeZone, step !== null)) !== null;
      const origin = step?.title ?? (decision?.origin || (topic.kind === 'followup' ? topic.subject : 'Olhada do dia'));
      /** O assunto está decidido: o acompanhamento termina, ou as fontes avançam. */
      const settle = () => (topic.kind === 'followup' ? resolveFollowUps(tx, { status: 'done', at, id: topic.id }) : saveCursors(tx, reserved.botId, topic.news.cursors, at));
      if (decision?.speak === false) await settle();
      if (decision?.speak === true && care && (await this.topics!.isKnown(tx, reserved.botId, care.input.title, care.input.event?.startsAt ?? null))) {
        // O dono já contou isto, ou outro agente leu o mesmo e-mail antes: nada a dizer.
        reason = 'Já estou cuidando disso';
        await settle();
      } else if (decision?.speak === true) {
        if (allowed && (await this.stillOpen(tx, reserved, lastMessageId, at))) {
          outcome = 'spoke';
          // Sem vaga para mais um assunto, a mensagem sai sozinha.
          const roomy = care !== null && (await tx.query("SELECT 1 FROM proactive_topics WHERE bot_id = $1 AND status = 'active'", [reserved.botId])).rowCount! < FOLLOW_UP_MAX_PENDING;
          const inserted = await tx.query<{ id: string }>(
            `INSERT INTO messages (conversation_id, role, kind, status, step, content, data, evidence_provenance, created_at)
             VALUES ($1, 'assistant', 'text', 'done', 0, $2, $3, $4, $5) RETURNING id::text AS id`,
            [reserved.conversationId, care && roomy ? `${decision.message} ${care.closing}` : decision.message, JSON.stringify({ proactive: { origin, model, ...(topic.kind === 'look' && topic.news.email && (care || /^e-?mail/i.test(origin)) ? { email: true } : {}) } }), JSON.stringify(evidence), at],
          );
          messageId = inserted.rows[0]!.id;
          await recordConversationEvent(tx, reserved.conversationId, 'message', messageId, at);
          await enqueueProactivePush(tx, { botId: reserved.botId, messageId, at });
          if (care && roomy) noted = { topicId: (await this.topics!.note(tx, care.input)).id, messageId };
          await settle();
        } else {
          reason = 'O momento passou antes de falar';
          // A novidade não foi dita: como falha, a próxima olhada a relê (`NewsReader.internal` parte da última decisão concluída).
          if (topic.kind === 'look') outcome = 'failed';
        }
      }
      await tx.query(
        `UPDATE proactive_decisions SET outcome = $2, reason = $3, origin = $4, message_id = $5, input_tokens = $6, cached_tokens = $7, output_tokens = $8, cost_usd = $9, finished_at = $10
          WHERE id = $1`,
        [reserved.decisionId, outcome, reason || null, origin, messageId, usage.inputTokens ?? null, usage.cachedTokens ?? null, usage.outputTokens ?? null, costUsd(model, usage), at],
      );
      await recordAudit(tx, { action: 'proactivity.decision', outcome: outcome === 'failed' ? 'failure' : 'success', actor: 'system', target: reserved.decisionId, details: { botId: reserved.botId, source: topic.kind, result: outcome, ...(noted ? { topicId: noted.topicId } : {}) } }, at);
      return { outcome, noted };
    });
  }

  /** Entre a reserva e a entrega: o acompanhamento segue pendente (ou as contas e fontes da olhada seguem liberadas), o agente ativo e livre, o dono fora da conversa e nenhuma mensagem nova nela. */
  private async stillOpen(tx: Queryable, { topic, conversationId, botId }: Reserved, lastMessageId: string, at: Date): Promise<boolean> {
    const open = await tx.query(
      `SELECT 1 FROM bots b WHERE b.id = $1 AND b.archived_at IS NULL AND b.proactive
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = $2 AND m.id > $3::bigint AND m.kind = 'text')
          AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.conversation_id = $2 AND r.status IN ('queued', 'running', 'waiting_approval'))`,
      [botId, conversationId, lastMessageId],
    );
    if (topic.kind === 'followup') {
      const pending = await tx.query("SELECT 1 FROM proactive_followups WHERE id = $1 AND status = 'pending' FOR UPDATE", [topic.id]);
      if (pending.rowCount === 0) return false;
    } else {
      const { email, calendar } = await readProactivity(tx);
      const allowed = topic.news.cursors.every((cursor) => (cursor.source === 'email' ? email : calendar));
      if (!allowed || !(await this.news!.stillReleased(botId, topic.news.cursors)) || !(await validateEvidence(tx, conversationId, botId, topic.news.evidence))) return false;
    }
    return (open.rowCount ?? 0) > 0 && !(await hasLivePresence(tx, conversationId, at));
  }
}
