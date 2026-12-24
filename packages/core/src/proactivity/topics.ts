// Assuntos que o agente acompanha do começo ao fim (P13 e P14 de `docs/plano-proatividade.md`): um título, até quatro etapas e, quando há hora marcada, o compromisso na
// agenda. Cada etapa é um acompanhamento (`proactive_followups`), e quem decide falar quando a hora dela chega continua sendo `decisions.ts`.
//
// Ordem de `care`: grava assunto, etapas e cartão numa transação (com o compromisso em `creating`), chama a agenda FORA dela e grava o desfecho. Uma queda no meio deixa
// `creating`, e `resume` (no laço do worker) conclui relendo a agenda.
// ponytail: dois workers poderiam retomar o mesmo assunto juntos; hoje há um só. Reservar a linha se houver mais.
import { FOLLOW_UP_MAX_PENDING, type ProactivitySettings, type TopicCard, type TopicView } from '@aion/shared';
import { recordAudit } from '../audit';
import type { RequestOrigin } from '../auth/service';
import { cleanString, collapseLine } from '../connectors/result-shaping/generic';
import { recordConversationEvent } from '../conversation/events';
import { withTransaction, type Pool, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import { localDateTimeToInstant, localPartsOf } from '../routines/zoned-time';
import { readAppSettings } from '../settings/service';
import type { CalendarChoice, TopicCalendar, TopicEvent } from './calendar';
import { inQuietHours } from './quiet-hours';
import { readTopicCard, refreshTopicCard, resolveFollowUps } from './resolve-followups';
import { isProactive, readProactivity } from './service';

/** Compromisso em `creating` mais velho que isto é de um processo que caiu. */
const RESUME_AFTER_MS = 10 * 60_000;
/** Dois compromissos com palavra em comum no título e começo a até isto de distância são o mesmo. */
export const SAME_START_MS = 30 * 60_000;
/** Compromissos que os e-mails podem pôr na agenda por dia, somando os agentes: contém um e-mail falso (P14). */
export const EMAIL_EVENTS_PER_DAY = 5;
/** Etapa que cairia no silêncio antes do compromisso sai esta folga antes de ele começar. */
const BEFORE_QUIET_MS = 30 * 60_000;

export interface CareInput {
  botId: string;
  conversationId: string;
  /** Nulo quando o assunto nasceu numa olhada, sem execução. */
  runId: string | null;
  source: 'conversation' | 'email';
  title: string;
  steps: readonly { what: string; at: Date }[];
  event?: { startsAt: Date; endsAt: Date; accountId?: string };
}

/** Leva a etapa para fora do silêncio: a de antes do compromisso, para a véspera do silêncio; a de depois (ou a que já não caberia), para o fim dele. */
export function outsideQuiet(step: Date, startsAt: Date | null, now: Date, quiet: Pick<ProactivitySettings, 'quietFrom' | 'quietTo'>, timeZone: string): Date {
  if (!inQuietHours(quiet, step, timeZone)) return step;
  const day = (at: number) => new Date(at).toLocaleDateString('sv-SE', { timeZone });
  const { hour, minute } = localPartsOf(step.getTime(), timeZone);
  const clock = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const overnight = quiet.quietFrom > quiet.quietTo;
  const startDay = overnight && clock < quiet.quietTo ? day(step.getTime() - 86_400_000) : day(step.getTime());
  const endDay = overnight && clock >= quiet.quietFrom ? day(step.getTime() + 86_400_000) : day(step.getTime());
  const before = new Date(localDateTimeToInstant(`${startDay}T${quiet.quietFrom}`, timeZone) - BEFORE_QUIET_MS);
  const after = new Date(localDateTimeToInstant(`${endDay}T${quiet.quietTo}`, timeZone));
  return (startsAt !== null && step > startsAt) || before <= now ? after : before;
}

/** Título de assunto ou etapa numa linha, sem marcação nem endereço: vai para a agenda, a tela e o pedido da decisão. */
export const plainTitle = (text: string): string => collapseLine(cleanString(text)).replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').trim();

const words = (text: string): Set<string> => new Set(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
/** Os dois títulos têm alguma palavra de quatro letras ou mais em comum? */
export function shareWord(a: string, b: string): boolean {
  const known = words(a);
  return [...words(b)].some((word) => known.has(word));
}

export interface TopicServiceOptions {
  pool: Pool;
  /** Sem ela (conector fora da montagem) o assunto é acompanhado, sem compromisso. */
  calendar?: Pick<TopicCalendar, 'choose' | 'ensure' | 'remove'>;
  now?: () => Date;
}

interface TopicRow {
  id: string;
  bot_id: string;
  title: string;
  source: 'conversation' | 'email';
  status: 'active' | 'done' | 'cancelled';
  starts_at: Date | null;
  ends_at: Date | null;
  event_state: string;
  event_account_id: string | null;
  event_id: string | null;
}
const COLUMNS = 'id, bot_id, title, source, status, starts_at, ends_at, event_state, event_account_id, event_id';
const eventOf = (row: TopicRow): TopicEvent => ({ topicId: row.id, title: row.title, startsAt: row.starts_at!, endsAt: row.ends_at!, accountId: row.event_account_id! });

export class TopicService {
  private readonly pool: Pool;
  private readonly calendar: TopicServiceOptions['calendar'];
  private readonly now: () => Date;

  constructor({ pool, calendar, now = () => new Date() }: TopicServiceOptions) {
    this.pool = pool;
    this.calendar = calendar;
    this.now = now;
  }

  /** Os assuntos em andamento do agente, pela próxima etapa. */
  async list(botId: string, db: Queryable = this.pool): Promise<TopicView[]> {
    const found = await db.query<{ id: string }>(
      `SELECT t.id FROM proactive_topics t JOIN proactive_followups f ON f.topic_id = t.id AND f.status = 'pending'
        WHERE t.bot_id = $1 AND t.status = 'active' GROUP BY t.id ORDER BY min(f.due_at), t.id`,
      [botId],
    );
    const views: TopicView[] = [];
    for (const { id } of found.rows) {
      const { topicId, title, startsAt, calendar, source, steps } = await readTopicCard(db, id);
      views.push({ id: topicId, title, startsAt, calendar, source, steps });
    }
    return views;
  }

  /** Passa a cuidar do assunto. Repetir um título já em andamento devolve o que existe (`created: false`), sem mexer nele. Etapas no silêncio mudam de hora. */
  async care(input: CareInput, signal?: AbortSignal): Promise<{ card: TopicCard; created: boolean }> {
    const saved = await withTransaction(this.pool, (tx) => this.note(tx, input));
    if (saved.created) await this.settle(saved.id, signal);
    return { card: await readTopicCard(this.pool, saved.id), created: saved.created };
  }

  /** Em qual agenda o agente pode pôr o compromisso, ou nulo sem agenda na montagem. */
  async chooseCalendar(botId: string): Promise<CalendarChoice | null> {
    return this.calendar ? this.calendar.choose(botId) : null;
  }

  /** Algum agente já cuida disto? O mesmo título neste agente, ou o mesmo compromisso em qualquer um: dois agentes podem ler a mesma caixa. */
  async isKnown(db: Queryable, botId: string, title: string, startsAt: Date | null): Promise<boolean> {
    const active = await db.query<{ bot_id: string; title: string; starts_at: Date | null }>("SELECT bot_id, title, starts_at FROM proactive_topics WHERE status = 'active'");
    return active.rows.some((topic) =>
      (topic.bot_id === botId && topic.title.toLowerCase() === title.toLowerCase())
      || (startsAt !== null && topic.starts_at !== null && Math.abs(topic.starts_at.getTime() - startsAt.getTime()) <= SAME_START_MS && shareWord(topic.title, title)));
  }

  /** A parte de `care` que grava, na transação de quem chama. Depois do commit, `settle` cuida da agenda. */
  async note(tx: Queryable, input: CareInput): Promise<{ id: string; created: boolean }> {
    const { botId, conversationId, runId, source, title, steps, event } = input;
    const at = this.now();
    const { timeZone } = await readAppSettings(tx);
    const settings = await readProactivity(tx, { lock: true });
    if (settings.enabled !== true || !(await isProactive(tx, botId))) throw new DomainError('PROACTIVITY_DISABLED');
    const active = await tx.query<{ id: string; title: string }>("SELECT id, title FROM proactive_topics WHERE bot_id = $1 AND status = 'active'", [botId]);
    const same = active.rows.find((topic) => topic.title.toLowerCase() === title.toLowerCase());
    if (same) return { id: same.id, created: false };
    if (active.rows.length >= FOLLOW_UP_MAX_PENDING) throw new DomainError('FOLLOW_UP_LIMIT');
    let accountId = this.calendar ? event?.accountId : undefined;
    if (accountId !== undefined && source === 'email') {
      const midnight = new Date(localDateTimeToInstant(`${at.toLocaleDateString('sv-SE', { timeZone })}T00:00`, timeZone));
      const today = await tx.query<{ total: number }>("SELECT count(*)::int AS total FROM proactive_topics WHERE source = 'email' AND event_account_id IS NOT NULL AND created_at >= $1", [midnight]);
      if (today.rows[0]!.total >= EMAIL_EVENTS_PER_DAY) accountId = undefined;
    }
    const topic = await tx.query<{ id: string }>(
      `INSERT INTO proactive_topics (bot_id, title, source, starts_at, ends_at, event_state, event_account_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [botId, title, source, event?.startsAt ?? null, event?.endsAt ?? null, accountId === undefined ? 'none' : 'creating', accountId ?? null, at],
    );
    const id = topic.rows[0]!.id;
    const seen = new Set<number>();
    for (const step of [...steps].sort((a, b) => a.at.getTime() - b.at.getTime())) {
      const due = outsideQuiet(step.at, event?.startsAt ?? null, at, settings, timeZone);
      if (seen.has(due.getTime())) continue; // duas etapas empurradas para a mesma hora viram uma
      seen.add(due.getTime());
      await tx.query('INSERT INTO proactive_followups (bot_id, topic_id, subject, due_at, created_at) VALUES ($1, $2, $3, $4, $5)', [botId, id, step.what, due, at]);
    }
    const message = await tx.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, run_id, role, kind, status, content, data, created_at)
       VALUES ($1, $2, 'system', 'card', 'done', '', $3, $4) RETURNING id::text AS id`,
      [conversationId, runId, JSON.stringify(await readTopicCard(tx, id)), at],
    );
    await tx.query('UPDATE proactive_topics SET message_id = $2 WHERE id = $1', [id, message.rows[0]!.id]);
    await recordConversationEvent(tx, conversationId, 'message', message.rows[0]!.id, at);
    return { id, created: true };
  }

  /** Conclui o compromisso de um assunto recém-gravado e devolve o cartão. */
  async settle(id: string, signal?: AbortSignal): Promise<TopicCard> {
    await this.settleEvent(id, (await readAppSettings(this.pool)).timeZone, signal);
    return readTopicCard(this.pool, id);
  }

  /** Conclui o compromisso dos assuntos que ficaram no meio quando um processo caiu. */
  async resume(): Promise<void> {
    const stuck = await this.pool.query<{ id: string }>("SELECT id FROM proactive_topics WHERE event_state = 'creating' AND created_at < $1 ORDER BY created_at LIMIT 20", [new Date(this.now().getTime() - RESUME_AFTER_MS)]);
    if (stuck.rows.length === 0) return;
    const { timeZone } = await readAppSettings(this.pool);
    for (const { id } of stuck.rows) await this.settleEvent(id, timeZone);
  }

  private async settleEvent(id: string, timeZone: string, signal?: AbortSignal): Promise<void> {
    const found = await this.pool.query<TopicRow>(`SELECT ${COLUMNS} FROM proactive_topics WHERE id = $1 AND event_state = 'creating'`, [id]);
    const row = found.rows[0];
    if (!row || !this.calendar) return;
    const { state, eventId } = await this.calendar.ensure(row.bot_id, eventOf(row), timeZone, signal);
    const status = await withTransaction(this.pool, async (tx) => {
      const updated = await tx.query<{ status: string }>('UPDATE proactive_topics SET event_state = $2, event_id = $3 WHERE id = $1 RETURNING status', [id, state, eventId]);
      await refreshTopicCard(tx, id, this.now());
      return updated.rows[0]?.status;
    });
    // O dono desfez enquanto a agenda respondia: o que veio de e-mail sai dela.
    if (status === 'cancelled' && row.source === 'email' && state === 'created') await this.removeEvent({ ...row, event_state: state, event_id: eventId });
  }

  /** Cancelamento pedido ao agente na conversa: encerra o assunto e nunca mexe na agenda. `false` = não existe ou já encerrou. */
  async cancelAsBot(botId: string, id: string): Promise<boolean> {
    return withTransaction(this.pool, async (tx) => (await resolveFollowUps(tx, { status: 'cancelled', at: this.now(), topicId: id, botId })).length > 0);
  }

  /**
   * Desfazer ou "Parar de cuidar", do dono. No assunto que veio de e-mail, o compromisso que o Aion criou sai da agenda ANTES (P19): se o Composio não responde, nada muda e o
   * dono tenta de novo. No que o dono contou, o compromisso fica. Repetir não é erro.
   */
  async cancel(botId: string, id: string, origin: RequestOrigin): Promise<void> {
    const found = await this.pool.query<TopicRow>(`SELECT ${COLUMNS} FROM proactive_topics WHERE id = $1 AND bot_id = $2`, [id, botId]);
    const row = found.rows[0];
    if (!row || row.status === 'done') throw new DomainError('FOLLOW_UP_NOT_FOUND');
    if (row.source === 'email' && row.event_state === 'created') await this.removeEvent(row);
    const at = this.now();
    await withTransaction(this.pool, async (tx) => {
      if ((await resolveFollowUps(tx, { status: 'cancelled', at, topicId: id, botId })).length === 0) return;
      await recordAudit(tx, { action: 'proactivity.topic_cancel', outcome: 'success', actor: 'owner', ip: origin.ip, userAgent: origin.userAgent, target: id, details: { botId, source: row.source } }, at);
    });
  }

  private async removeEvent(row: TopicRow): Promise<void> {
    if (!this.calendar) throw new DomainError('CONNECTOR_UNAVAILABLE');
    if (!(await this.calendar.remove(row.bot_id, eventOf(row), row.event_id))) return;
    await withTransaction(this.pool, async (tx) => {
      await tx.query("UPDATE proactive_topics SET event_state = 'removed' WHERE id = $1", [row.id]);
      await refreshTopicCard(tx, row.id, this.now());
    });
  }
}
