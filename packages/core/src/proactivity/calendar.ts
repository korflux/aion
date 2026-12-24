// O compromisso de um assunto no Google Agenda (P14 de `docs/plano-proatividade.md`, SEC-03): o ÚNICO lugar em que o Aion cria ou apaga evento sem cartão de aprovação.
//
// Segurança: o modelo só dá título e horário. A ação, a agenda e os argumentos são montados aqui: sem convidados, sem link do Meet, sem aviso a ninguém, sem local nem
// descrição. Só cria com a fonte Agenda ligada, numa conta liberada ao agente (CONN-02) e se o dono não marcou "Perguntar" nem "Negar" para a ação. Nunca altera evento, e
// só apaga o que o Aion criou.
//
// O evento leva o id do assunto em `extendedProperties.private` (`TAG`). É por essa marca, relendo a agenda, que se sabe se a criação deu certo: a resposta do Composio não
// documenta o id, e uma queda no meio não pode criar o mesmo compromisso duas vezes.
// ponytail: agenda principal da conta, como em `news.ts`.
import { z } from 'zod';
import { createsWithoutAsking } from '../approvals/rules';
import { recordAudit } from '../audit';
import { ConnectorAccountService } from '../credentials/accounts';
import type { ConnectorAccountListing, ConnectorClient } from '../credentials/composio';
import type { CredentialService } from '../credentials/service';
import type { Pool } from '../db/pool';
import { DomainError } from '../errors';
import type { Logger } from '../logging';
import { ComposioToolSource, accountAudit } from '../runs/composio-tools';
import { readProactivity } from './service';
import { SAME_START_MS, shareWord } from './topics';

export const CREATE_EVENT_ACTION = 'GOOGLECALENDAR_CREATE_EVENT';
const DELETE_EVENT_ACTION = 'GOOGLECALENDAR_DELETE_EVENT';
const LIST_EVENTS_ACTION = 'GOOGLECALENDAR_EVENTS_LIST';
const TAG = 'aionTopic';
/** Quanto se olha em volta do horário para achar o compromisso que já existe. */
const AROUND_MS = 2 * 3_600_000;

export type CalendarChoice =
  | { state: 'ready'; accountId: string }
  /** Mais de uma agenda liberada (ou a conta pedida não é uma delas): o dono escolhe. */
  | { state: 'choose'; labels: string[] }
  | { state: 'off'; why: 'source' | 'rule' | 'account' | 'unavailable' };

export interface TopicEvent {
  topicId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  accountId: string;
}

const eventSchema = z.object({
  id: z.string(),
  status: z.string().nullish(),
  summary: z.string().nullish(),
  start: z.object({ dateTime: z.string().nullish() }),
  extendedProperties: z.object({ private: z.record(z.string(), z.unknown()).nullish() }).nullish(),
});
type CalendarEvent = z.infer<typeof eventSchema>;

/** O compromisso `event` é o mesmo que o assunto descreve? */
function sameEvent(event: CalendarEvent, title: string, startsAt: Date): boolean {
  return !!event.start.dateTime && Math.abs(new Date(event.start.dateTime).getTime() - startsAt.getTime()) <= SAME_START_MS && shareWord(event.summary ?? '', title);
}

/** A conta do compromisso e a chave do conector, lidas uma vez por operação. */
interface Connection {
  key: string;
  account: ConnectorAccountListing;
}

export interface TopicCalendarOptions {
  pool: Pool;
  credentials: Pick<CredentialService, 'requireKey' | 'revealKey'>;
  connector: ConnectorClient;
  logger: Logger;
  now?: () => Date;
}

export class TopicCalendar {
  private readonly options: TopicCalendarOptions;
  private readonly now: () => Date;
  private readonly accounts: ConnectorAccountService;
  private readonly source: ComposioToolSource;

  constructor(options: TopicCalendarOptions) {
    const { pool, credentials, connector, logger, now = () => new Date() } = options;
    this.options = options;
    this.now = now;
    this.accounts = new ConnectorAccountService({ pool, source: { listConnectorAccounts: async () => connector.listAccounts(await credentials.requireKey('connector')) }, now });
    this.source = new ComposioToolSource({ credentials, connector, accounts: this.accounts, logger, now: () => now().getTime() });
  }

  /** O agente pode pôr um compromisso na agenda agora, e em qual conta? `label` é o nome da conta escolhida pelo dono, quando há mais de uma. */
  async choose(botId: string, label?: string): Promise<CalendarChoice> {
    const { pool, logger } = this.options;
    if (!(await readProactivity(pool)).calendar) return { state: 'off', why: 'source' };
    if (!(await createsWithoutAsking(pool, botId, CREATE_EVENT_ACTION))) return { state: 'off', why: 'rule' };
    try {
      const live = new Set((await this.source.liveAccounts(botId, 'googlecalendar')).map((account) => account.id));
      const open = (await this.accounts.releasedTo(botId)).filter((account) => live.has(account.id));
      if (open.length === 0) return { state: 'off', why: 'account' };
      const wanted = label === undefined ? open : open.filter((account) => account.label.toLowerCase() === label.toLowerCase());
      return wanted.length === 1 ? { state: 'ready', accountId: wanted[0]!.id } : { state: 'choose', labels: open.map((account) => account.label) };
    } catch (error) {
      logger.warn({ err: error, botId }, 'agenda indisponível para o assunto');
      return { state: 'off', why: 'unavailable' };
    }
  }

  /** Garante o compromisso, sem duplicar: acha o que já existe ou cria. Repetir depois de uma queda devolve o que já foi criado. Sem conseguir ler a agenda, não cria. */
  async ensure(botId: string, event: TopicEvent, timeZone: string, signal?: AbortSignal): Promise<{ state: 'created' | 'existing' | 'failed'; eventId: string | null }> {
    const { title, startsAt, endsAt, accountId, topicId } = event;
    const failed = { state: 'failed', eventId: null } as const;
    const connection = await this.connect(accountId).catch((error: unknown) => {
      this.options.logger.warn({ err: error, botId }, 'agenda indisponível para o assunto');
      return null;
    });
    if (connection === null) return failed;
    const mine = (events: CalendarEvent[] | null) => events?.find((item) => item.extendedProperties?.private?.[TAG] === topicId);
    const before = await this.around(connection, startsAt, signal);
    if (before === null) return failed;
    const done = mine(before);
    if (done) return { state: 'created', eventId: done.id };
    const known = before.find((item) => sameEvent(item, title, startsAt));
    if (known) return { state: 'existing', eventId: known.id };
    // A liberação da conta é conferida de novo logo antes de escrever.
    if (!(await this.accounts.releasedTo(botId)).some((account) => account.id === accountId)) return failed;
    const local = (at: Date) => at.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T');
    const created = await this.run(CREATE_EVENT_ACTION, connection, {
      calendar_id: 'primary', summary: title, start_datetime: local(startsAt), end_datetime: local(endsAt), timezone: timeZone,
      send_updates: 'none', create_meeting_room: false, exclude_organizer: true, extended_properties: { private: { [TAG]: topicId } },
    }, botId, signal);
    const after = await this.around(connection, startsAt, signal);
    const found = mine(after) ?? (created ? after?.find((item) => sameEvent(item, title, startsAt)) : undefined);
    return found || created ? { state: 'created', eventId: found?.id ?? null } : failed;
  }

  /** Apaga o compromisso que o Aion criou. `false` = a conta não existe mais ou o id nunca foi conhecido, e nada pôde ser apagado. Lança `CONNECTOR_UNAVAILABLE` se não deu para confirmar. */
  async remove(botId: string, event: TopicEvent, eventId: string | null): Promise<boolean> {
    const connection = await this.connect(event.accountId);
    if (connection === null) return false;
    const mine = async () => {
      const events = await this.around(connection, event.startsAt);
      if (events === null) throw new DomainError('CONNECTOR_UNAVAILABLE');
      return events.find((item) => item.extendedProperties?.private?.[TAG] === event.topicId || item.id === eventId);
    };
    const found = await mine();
    if (!found) return eventId !== null;
    const removed = await this.run(DELETE_EVENT_ACTION, connection, { calendar_id: 'primary', event_id: found.id, send_updates: 'none' }, botId);
    if (!removed && (await mine())) throw new DomainError('CONNECTOR_UNAVAILABLE');
    return true;
  }

  /** Nulo = a conta não está mais ligada ao Composio. */
  private async connect(accountId: string): Promise<Connection | null> {
    const { credentials, connector } = this.options;
    const key = await credentials.requireKey('connector');
    const account = (await connector.listAccounts(key)).find((item) => item.id === accountId);
    return account ? { key, account } : null;
  }

  private async around(connection: Connection, startsAt: Date, signal?: AbortSignal): Promise<CalendarEvent[] | null> {
    const data = await this.call(LIST_EVENTS_ACTION, connection, {
      calendarId: 'primary', timeMin: new Date(startsAt.getTime() - AROUND_MS).toISOString(), timeMax: new Date(startsAt.getTime() + AROUND_MS).toISOString(),
      singleEvents: true, orderBy: 'startTime', maxResults: 50, fields: 'items(id,status,summary,start,extendedProperties)',
    }, signal);
    const list = z.object({ items: z.array(z.unknown()) }).safeParse(data);
    if (!list.success) return null;
    return list.data.items.flatMap((raw) => {
      const parsed = eventSchema.safeParse(raw);
      return parsed.success && parsed.data.status !== 'cancelled' ? [parsed.data] : [];
    });
  }

  /** Uma escrita, auditada sem título. */
  private async run(slug: string, connection: Connection, args: Record<string, unknown>, botId: string, signal?: AbortSignal): Promise<boolean> {
    const ok = (await this.call(slug, connection, args, signal)) !== undefined;
    const accountId = connection.account.id;
    const label = (await this.accounts.releasedTo(botId)).find((account) => account.id === accountId)?.label ?? '';
    await recordAudit(this.options.pool, { action: 'proactivity.calendar', outcome: ok ? 'success' : 'failure', actor: 'system', target: slug, details: { botId, ...accountAudit({ id: accountId, label }) } }, this.now());
    return ok;
  }

  private async call(slug: string, { key, account }: Connection, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const { connector, logger } = this.options;
    try {
      const result = await connector.executeAction(key, { slug, arguments: args, connectedAccountId: account.id, userId: account.userId }, signal);
      return result.ok ? (result.data ?? {}) : undefined;
    } catch (error) {
      if (signal?.aborted) throw error;
      logger.warn({ err: error, action: slug }, 'chamada à agenda falhou');
      return undefined;
    }
  }
}
