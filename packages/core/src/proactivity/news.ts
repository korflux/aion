// O que há de novo para um agente desde a última olhada (P4 e P7 de `docs/plano-proatividade.md`), SEM modelo: e-mails novos (abertos ou não), agenda, tarefas que falharam e trabalho
// parado. Lista vazia = a olhada termina de graça.
//
// Segurança: só DUAS ações do conector saem daqui, ambas de leitura e com argumentos montados no servidor, e só nas contas que o dono liberou a este agente (CONN-02). A
// resposta é dado externo: só os campos lidos abaixo passam, limpos e cortados, e o pedido os põe na moldura de dado não confiável. Log e auditoria levam contagens.
//
// Cursor (`proactive_cursors`): por conta, a hora até onde já se olhou. Quem chama só o grava depois de a novidade ter sido decidida (`saveCursors`).
// ponytail: agenda principal de cada conta e até 10 e-mails por olhada; ler as outras agendas quando o dono usar mais de uma.
import type { ProactivitySettings } from '@aion/shared';
import { z } from 'zod';
import { recordAudit } from '../audit';
import { ConnectorAccountService } from '../credentials/accounts';
import type { ConnectorAccountListing, ConnectorClient } from '../credentials/composio';
import type { CredentialService } from '../credentials/service';
import { cleanString, collapseLine } from '../connectors/result-shaping/generic';
import type { Pool, Queryable } from '../db/pool';
import type { Logger } from '../logging';
import { localDateTimeToInstant } from '../routines/zoned-time';
import { ComposioToolSource, accountAudit } from '../runs/composio-tools';
import { mergeEvidence, type EvidenceProvenance } from '../runs/evidence-provenance';
import { clipText } from '../runs/untrusted-content';

const HOUR_MS = 3_600_000;
/** Primeira olhada, ou volta depois de muito tempo: não revira o que é mais antigo que isto. */
const LOOK_BACK_MS = 24 * HOUR_MS;
/** O compromisso vira novidade ao entrar nas próximas 15 horas: o da manhã aparece na véspera e o da tarde, de manhã. */
const CALENDAR_LEAD_MS = 15 * HOUR_MS;
/** Eventos novos ou alterados valem até este horizonte. */
const CALENDAR_AHEAD_MS = 7 * 24 * HOUR_MS;
/** Doc ou tabela sem mudança por este tempo é trabalho parado, uma vez. */
const STALE_WORK_MS = 7 * 24 * HOUR_MS;

const MAX_EMAILS = 10;
const MAX_EVENTS = 8;
const MAX_INTERNAL = 4;
/** Trecho de cada e-mail: até o máximo quando há espaço (a data e a hora de uma passagem costumam vir depois da saudação) e nunca menos que o mínimo. */
const EXCERPT = { min: 220, max: 800 } as const;
/** Tamanho máximo do texto das novidades no pedido, com a soma dos cortes abaixo. */
export const NEWS_MAX_CHARS = 9_500;

export const EMAIL_ACTION = 'GMAIL_FETCH_EMAILS';
export const CALENDAR_ACTION = 'GOOGLECALENDAR_EVENTS_LIST';

export interface NewsCursor {
  source: 'email' | 'calendar';
  accountId: string;
  position: string;
}
export interface News {
  /** Uma linha por novidade, já cortada. */
  lines: string[];
  email: boolean;
  calendar: boolean;
  cursors: NewsCursor[];
  evidence: EvidenceProvenance;
  /** Instante da leitura: a olhada seguinte continua daqui. */
  readAt: Date;
}

const short = (text: string, max: number): string => clipText(collapseLine(cleanString(text)), max);

// ---------------------------------------------------------------------------------------------
// Leitura das respostas (funções puras)
// ---------------------------------------------------------------------------------------------

const emailSchema = z.object({
  sender: z.string().nullish(),
  subject: z.string().nullish(),
  messageText: z.string().nullish(),
  messageTimestamp: z.string(),
  preview: z.object({ body: z.string().nullish() }).nullish(),
});
const emailListSchema = z.object({ messages: z.array(z.unknown()) });

export interface EmailNews {
  head: string;
  excerpt: string;
}

/** Os e-mails mais novos que `since`, do mais recente ao mais antigo, e a posição seguinte do cursor. Nulo = resposta fora do formato. */
export function readEmails(data: unknown, since: Date, stamp: (at: Date) => string): { emails: EmailNews[]; position: Date } | null {
  const list = emailListSchema.safeParse(data);
  if (!list.success) return null;
  const fresh = list.data.messages.flatMap((raw) => {
    const parsed = emailSchema.safeParse(raw);
    if (!parsed.success) return [];
    const at = new Date(parsed.data.messageTimestamp);
    return at.getTime() > since.getTime() ? [{ ...parsed.data, at }] : [];
  });
  fresh.sort((a, b) => b.at.getTime() - a.at.getTime());
  const emails = fresh.slice(0, MAX_EMAILS).map(({ sender, subject, messageText, preview, at }) => ({
    head: `- E-mail de ${short(sender ?? 'remetente desconhecido', 70)}, ${stamp(at)}. Assunto: ${short(subject ?? '(sem assunto)', 100)}. Trecho: `,
    excerpt: short(messageText || preview?.body || '', EXCERPT.max),
  }));
  return { emails, position: fresh[0]?.at ?? since };
}

/** As linhas dos e-mails, com o trecho dividindo entre eles o espaço que as outras novidades deixam. */
export function emailLines(emails: readonly EmailNews[], others: readonly string[]): string[] {
  const size = (lines: readonly string[]) => lines.reduce((total, line) => total + line.length + 1, 0);
  const room = NEWS_MAX_CHARS - 500 - size(others) - size(emails.map((email) => email.head));
  const max = Math.min(EXCERPT.max, Math.max(EXCERPT.min, Math.floor(room / Math.max(1, emails.length))));
  return emails.map(({ head, excerpt }) => head + clipText(excerpt, max));
}

const whenSchema = z.object({ dateTime: z.string().nullish(), date: z.string().nullish() });
const eventSchema = z.object({
  id: z.string(),
  status: z.string().nullish(),
  summary: z.string().nullish(),
  location: z.string().nullish(),
  updated: z.string().nullish(),
  start: whenSchema,
  end: whenSchema,
  attendees: z.array(z.object({ self: z.boolean().nullish(), responseStatus: z.string().nullish() })).nullish(),
});
const eventListSchema = z.object({ items: z.array(z.unknown()) });

/**
 * Os compromissos que viraram novidade entre `since` e `now`: terminaram, entraram nas próximas 15 horas ou foram criados ou mudados. Cancelados e recusados saem; evento
 * de dia inteiro não "termina". Cada linha diz se ele bate com outro compromisso com hora.
 */
export function readEvents(data: unknown, since: Date, now: Date, timeZone: string, stamp: (at: Date) => string): string[] | null {
  const list = eventListSchema.safeParse(data);
  if (!list.success) return null;
  const instantOf = ({ dateTime, date }: z.infer<typeof whenSchema>): number => {
    if (dateTime) return new Date(dateTime).getTime();
    return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? localDateTimeToInstant(`${date}T00:00`, timeZone) : Number.NaN;
  };
  const events = list.data.items.flatMap((raw) => {
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success || parsed.data.status === 'cancelled') return [];
    if (parsed.data.attendees?.some((person) => person.self === true && person.responseStatus === 'declined')) return [];
    const start = instantOf(parsed.data.start);
    const end = instantOf(parsed.data.end);
    return Number.isNaN(start) || Number.isNaN(end) ? [] : [{ ...parsed.data, from: start, to: end, allDay: !parsed.data.start.dateTime }];
  });
  const crossed = (at: number) => at > since.getTime() && at <= now.getTime();
  const lines = events.flatMap((event) => {
    const ended = !event.allDay && crossed(event.to);
    const ahead = event.from > now.getTime();
    const changed = ahead && event.updated ? crossed(new Date(event.updated).getTime()) : false;
    const near = ahead && crossed(event.from - CALENDAR_LEAD_MS);
    if (!ended && !changed && !near) return [];
    const state = ended ? 'já terminou' : changed ? 'novo ou alterado na agenda' : 'está chegando';
    const clash = event.allDay || ended ? undefined : events.find((other) => other.id !== event.id && !other.allDay && other.from < event.to && other.to > event.from);
    const when = event.allDay ? `${stamp(new Date(event.from)).replace(/,? \d{2}:\d{2}$/, '')} (dia inteiro)` : `de ${stamp(new Date(event.from))} a ${stamp(new Date(event.to))}`;
    return [`- Agenda (${state}): ${short(event.summary ?? '(sem título)', 90)}, ${when}${event.location ? `, em ${short(event.location, 80)}` : ''}${clash ? `. Bate com: ${short(clash.summary ?? '(sem título)', 60)}` : ''}`];
  });
  return lines.slice(0, MAX_EVENTS);
}

// ---------------------------------------------------------------------------------------------
// Coleta
// ---------------------------------------------------------------------------------------------

export interface NewsReaderOptions {
  pool: Pool;
  credentials: CredentialService;
  connector: ConnectorClient;
  logger: Logger;
  now: () => Date;
}

export class NewsReader {
  private readonly options: NewsReaderOptions;
  private readonly accounts: ConnectorAccountService;
  private readonly source: ComposioToolSource;

  constructor(options: NewsReaderOptions) {
    const { pool, credentials, connector, logger, now } = options;
    this.options = options;
    this.accounts = new ConnectorAccountService({ pool, source: { listConnectorAccounts: async () => connector.listAccounts(await credentials.requireKey('connector')) }, now });
    this.source = new ComposioToolSource({ credentials, connector, accounts: this.accounts, logger, now: () => now().getTime() });
  }

  /** Tudo o que há de novo para o agente. Fonte fora do ar não derruba a olhada: fica sem novidade e sem avançar o cursor. */
  async read(botId: string, settings: Pick<ProactivitySettings, 'email' | 'calendar'>, timeZone: string, stamp: (at: Date) => string, signal: AbortSignal): Promise<News> {
    const now = this.options.now();
    const internal = await this.internal(botId, now);
    const news: News = { lines: internal.lines, email: false, calendar: false, cursors: [], evidence: internal.evidence, readAt: now };
    const emails: EmailNews[] = [];
    if (settings.email) {
      for (const account of await this.live(botId, 'gmail')) {
        const since = await this.since('email', account.id, now);
        const data = await this.fetch(botId, account, EMAIL_ACTION, {
          user_id: 'me', query: 'in:inbox newer_than:2d -from:me -category:promotions -category:social', max_results: MAX_EMAILS, verbose: true, include_payload: false,
        }, signal);
        const found = data === undefined ? null : readEmails(data, since, stamp);
        if (found === null) continue;
        emails.push(...found.emails.slice(0, Math.max(0, MAX_EMAILS - emails.length)));
        news.email ||= found.emails.length > 0;
        news.cursors.push({ source: 'email', accountId: account.id, position: found.position.toISOString() });
      }
    }
    if (settings.calendar) {
      for (const account of await this.live(botId, 'googlecalendar')) {
        const since = await this.since('calendar', account.id, now);
        const data = await this.fetch(botId, account, CALENDAR_ACTION, {
          calendarId: 'primary', timeMin: since.toISOString(), timeMax: new Date(now.getTime() + CALENDAR_AHEAD_MS).toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 100,
          fields: 'items(id,status,summary,location,start,end,updated,attendees(self,responseStatus))',
        }, signal);
        const lines = data === undefined ? null : readEvents(data, since, now, timeZone, stamp);
        if (lines === null) continue;
        news.lines.push(...lines.slice(0, Math.max(0, MAX_EVENTS - news.lines.filter((line) => line.startsWith('- Agenda')).length)));
        news.calendar ||= lines.length > 0;
        news.cursors.push({ source: 'calendar', accountId: account.id, position: now.toISOString() });
      }
    }
    news.lines.push(...emailLines(emails, news.lines));
    return news;
  }

  /** As contas externas das novidades continuam liberadas ao agente? Conferido de novo na hora de falar. */
  async stillReleased(botId: string, cursors: readonly NewsCursor[]): Promise<boolean> {
    if (cursors.length === 0) return true;
    const released = new Set((await this.accounts.releasedTo(botId)).map((account) => account.id));
    return cursors.every((cursor) => released.has(cursor.accountId));
  }

  private async live(botId: string, appSlug: string): Promise<ConnectorAccountListing[]> {
    try {
      return await this.source.liveAccounts(botId, appSlug);
    } catch (error) {
      this.options.logger.warn({ err: error, botId, app: appSlug }, 'contas indisponíveis para a olhada da proatividade');
      return [];
    }
  }

  /** Até onde a conta já foi olhada, por QUALQUER agente: dois agentes com a mesma conta não falam do mesmo e-mail nem pagam por ele duas vezes. */
  private async since(source: NewsCursor['source'], accountId: string, now: Date): Promise<Date> {
    const found = await this.options.pool.query<{ position: string | null }>('SELECT max(position) AS position FROM proactive_cursors WHERE source = $1 AND account_id = $2', [source, accountId]);
    const saved = new Date(found.rows[0]?.position ?? 0).getTime();
    return new Date(Math.max(Number.isNaN(saved) ? 0 : saved, now.getTime() - LOOK_BACK_MS));
  }

  private async fetch(botId: string, account: ConnectorAccountListing, slug: typeof EMAIL_ACTION | typeof CALENDAR_ACTION, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const { pool, credentials, connector, logger, now } = this.options;
    let data: unknown;
    try {
      const result = await connector.executeAction(await credentials.requireKey('connector'), { slug, arguments: args, connectedAccountId: account.id, userId: account.userId }, signal);
      if (result.ok) data = result.data;
    } catch (error) {
      if (signal.aborted) throw error;
      logger.warn({ err: error, botId, action: slug }, 'leitura da proatividade falhou');
    }
    const label = (await this.accounts.releasedTo(botId)).find((released) => released.id === account.id)?.label ?? '';
    await recordAudit(pool, { action: 'proactivity.source_read', outcome: data === undefined ? 'failure' : 'success', actor: 'system', target: slug, details: { botId, ...accountAudit({ id: account.id, label }) } }, now());
    return data;
  }

  /**
   * O que mudou dentro do Aion desde a última olhada decidida do agente: tarefa que falhou ou não rodou, e doc ou tabela que completou uma semana parado. Não precisa de
   * cursor: qualquer novidade gera uma decisão, então a última decisão é até onde já se olhou.
   */
  private async internal(botId: string, now: Date): Promise<{ lines: string[]; evidence: EvidenceProvenance }> {
    const { pool } = this.options;
    const last = await pool.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM proactive_decisions WHERE bot_id = $1 AND source = 'look' AND outcome IN ('spoke', 'silent')", [botId]);
    const since = new Date(Math.max(last.rows[0]?.at?.getTime() ?? 0, now.getTime() - LOOK_BACK_MS));
    const [tasks, work] = await Promise.all([
      pool.query<{ name: string; missed: boolean }>(
        `SELECT name, bool_or(missed) AS missed FROM (
           SELECT coalesce(routine_name, 'Tarefa') AS name, false AS missed FROM runs
            WHERE bot_id = $1 AND routine_id IS NOT NULL AND status IN ('failed', 'limit_reached', 'expired') AND finished_at > $2 AND finished_at <= $3
           UNION ALL
           SELECT r.name, true FROM routine_occurrences o JOIN routines r ON r.id = o.routine_id
            WHERE r.bot_id = $1 AND o.outcome = 'missed' AND o.created_at > $2 AND o.created_at <= $3) t
          GROUP BY name ORDER BY name LIMIT $4`,
        [botId, since, now, MAX_INTERNAL],
      ),
      pool.query<{ kind: 'doc' | 'table'; id: string; title: string; access_version: number }>(
        `SELECT 'doc' AS kind, d.id, d.title, d.access_version FROM docs d JOIN doc_bot_access a ON a.doc_id = d.id
          WHERE a.bot_id = $1 AND d.updated_at > $2 AND d.updated_at <= $3
         UNION ALL
         SELECT 'table', t.id, t.name, t.access_version FROM data_tables t JOIN table_bot_access a ON a.table_id = t.id
          WHERE a.bot_id = $1 AND t.updated_at > $2 AND t.updated_at <= $3
          ORDER BY 3 LIMIT $4`,
        [botId, new Date(since.getTime() - STALE_WORK_MS), new Date(now.getTime() - STALE_WORK_MS), MAX_INTERNAL],
      ),
    ]);
    return {
      lines: [
        ...tasks.rows.map(({ name, missed }) => `- Tarefa programada "${short(name, 80)}" ${missed ? 'não rodou no horário' : 'falhou'}`),
        ...work.rows.map(({ kind, title }) => `- ${kind === 'doc' ? 'Doc' : 'Tabela'} "${short(title, 120)}" sem nenhuma mudança há uma semana`),
      ],
      evidence: mergeEvidence({
        attachments: [],
        tables: work.rows.flatMap((row) => (row.kind === 'table' ? [{ tableId: row.id, botId, accessVersion: row.access_version }] : [])),
        docs: work.rows.flatMap((row) => (row.kind === 'doc' ? [{ docId: row.id, botId, accessVersion: row.access_version }] : [])),
      }),
    };
  }
}

/** Grava até onde se olhou. Nunca recua: duas olhadas fora de ordem não repetem novidade. */
export async function saveCursors(db: Queryable, botId: string, cursors: readonly NewsCursor[], at: Date): Promise<void> {
  for (const { source, accountId, position } of cursors) {
    await db.query(
      `INSERT INTO proactive_cursors (bot_id, source, account_id, position, updated_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (bot_id, source, account_id) DO UPDATE SET position = greatest(proactive_cursors.position, excluded.position), updated_at = excluded.updated_at`,
      [botId, source, accountId, position, at],
    );
  }
}
