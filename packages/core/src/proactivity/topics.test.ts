// Prova dos assuntos com etapas contra PostgreSQL real, com uma agenda falsa que guarda os eventos: quando o Aion cria, quando só acompanha, o que nunca vai no evento, a queda
// no meio, o Desfazer por origem e a corrida.
import type { Bot } from '@aion/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActionRequest, ConnectorAccountListing, ConnectorClient } from '../credentials/composio';
import { DomainError } from '../errors';
import { ORIGIN, createRunsWorld, type RunsWorld } from '../runs/test-support';
import { CREATE_EVENT_ACTION, TopicCalendar } from './calendar';
import { FollowUpService } from './followups';
import { TopicService, outsideQuiet, plainTitle, type CareInput } from './topics';

const TZ = 'America/Sao_Paulo';
const at = (local: string) => new Date(`${local}:00-03:00`);
const code = (error: unknown) => (error instanceof DomainError ? error.code : error);

let world: RunsWorld;
let clock: Date;
let bot: Bot;
let conversationId: string;
interface FakeEvent { id: string; status?: string; summary: string; start: { dateTime: string }; extendedProperties?: unknown }
let events: FakeEvent[];
let calls: ActionRequest[];
/** O que a agenda falsa faz de errado: não lê, ou cria e perde a resposta. */
let fault: 'none' | 'offline' | 'lost-reply';

const account = (id: string): ConnectorAccountListing => ({ id, userId: 'u', toolkitSlug: 'googlecalendar', toolkitName: 'Google Calendar', status: 'active' });
let accounts: ConnectorAccountListing[];
const connector = {
  listAccounts: async () => accounts,
  executeAction: async (_key: string, request: ActionRequest) => {
    calls.push(request);
    const args = request.arguments as Record<string, string>;
    if (fault === 'offline') return { ok: false as const, error: 'fora do ar' };
    if (request.slug === CREATE_EVENT_ACTION) {
      events.push({ id: `evt_${events.length + 1}`, status: 'confirmed', summary: args.summary!, start: { dateTime: `${args.start_datetime}-03:00` }, extendedProperties: args.extended_properties });
      return fault === 'lost-reply' ? { ok: false as const, error: 'sem resposta' } : { ok: true as const, data: {} };
    }
    if (request.slug === 'GOOGLECALENDAR_DELETE_EVENT') {
      events = events.filter((event) => event.id !== args.event_id);
      return { ok: true as const, data: {} };
    }
    return { ok: true as const, data: { items: events } };
  },
} as unknown as ConnectorClient;

const calendar = () => new TopicCalendar({ pool: world.pool, credentials: world.credentials, connector, logger: world.logger, now: () => clock });
const service = () => new TopicService({ pool: world.pool, calendar: calendar(), now: () => clock });
const trip = (extra: Partial<CareInput> = {}): CareInput => ({
  botId: bot.id, conversationId, runId: null, source: 'conversation', title: 'Viagem para Londrina',
  steps: [{ what: 'Perguntar como foi', at: at('2026-12-31T10:00') }, { what: 'Preparar a mala', at: at('2026-12-28T19:00') }],
  event: { startsAt: at('2026-12-30T23:15'), endsAt: at('2026-12-31T00:15'), accountId: 'ca_1' },
  ...extra,
});
const slugs = () => calls.map((call) => call.slug.replace('GOOGLECALENDAR_', ''));
const cards = async () => (await world.timeline(bot)).filter((item) => item.data.type === 'topic_noted').map((item) => item.data);

beforeAll(async () => {
  clock = at('2026-12-24T12:00');
  world = await createRunsWorld({ now: () => clock });
  await world.credentials.save('connector', 'valid-key-2222', ORIGIN);
});
afterAll(async () => {
  await world.cleanup();
});
beforeEach(async () => {
  clock = at('2026-12-24T12:00');
  [events, calls, fault, accounts] = [[], [], 'none', [account('ca_1'), account('ca_2')]];
  for (const table of ['proactive_topics', 'bot_approval_rules', 'approval_actions', 'connector_account_bots']) await world.pool.query(`DELETE FROM ${table}`);
  await world.pool.query("UPDATE app_settings SET proactivity_enabled = true, proactivity_level = 5, proactivity_calendar = true, proactivity_quiet_from = '22:00', proactivity_quiet_to = '08:00'");
  bot = await world.createBot();
  conversationId = await world.conversations.conversationIdOf(bot.id);
  await calendar().choose(bot.id); // semeia as contas; a liberação do teste vale depois
  await world.pool.query('DELETE FROM connector_account_bots');
  await world.pool.query("INSERT INTO connector_account_bots (account_id, bot_id) VALUES ('ca_1', $1)", [bot.id]);
  calls = [];
});

describe('cuidar de um assunto', () => {
  it('grava etapas em ordem e o cartão, e cria o compromisso só com título e horário', async () => {
    const { card, created } = await service().care(trip());
    expect(created).toBe(true);
    expect(card).toMatchObject({ title: 'Viagem para Londrina', status: 'active', calendar: 'created', source: 'conversation', steps: [{ what: 'Preparar a mala' }, { what: 'Perguntar como foi' }] });
    expect(await cards()).toEqual([card]);
    expect(slugs()).toEqual(['EVENTS_LIST', 'CREATE_EVENT', 'EVENTS_LIST']);
    expect(calls[1]!.arguments).toEqual({
      calendar_id: 'primary', summary: 'Viagem para Londrina', start_datetime: '2026-12-30T23:15:00', end_datetime: '2026-12-31T00:15:00', timezone: TZ,
      send_updates: 'none', create_meeting_room: false, exclude_organizer: true, extended_properties: { private: { aionTopic: card.topicId } },
    });
    const audit = await world.pool.query("SELECT details::text AS details FROM audit_log WHERE action = 'proactivity.calendar' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0].details).not.toMatch(/Londrina|ca_1"/);
    expect(await service().list(bot.id)).toMatchObject([{ id: card.topicId, title: 'Viagem para Londrina' }]);
    expect(await new FollowUpService({ pool: world.pool }).list(bot.id)).toEqual([]);
  });

  it('dois pedidos iguais ao mesmo tempo dão um assunto e um compromisso', async () => {
    const both = await Promise.all([service().care(trip()), service().care(trip())]);
    expect(both.map((item) => item.created).sort()).toEqual([false, true]);
    expect([events.length, (await cards()).length]).toEqual([1, 1]);
  });

  it('compromisso que já existe não é duplicado nem apagado no Desfazer', async () => {
    events = [{ id: 'dono', summary: 'viagem Londrina', start: { dateTime: '2026-12-30T23:30:00-03:00' } }];
    const { card } = await service().care(trip({ source: 'email' }));
    expect(card.calendar).toBe('existing');
    await service().cancel(bot.id, card.topicId, ORIGIN);
    expect(events.map((event) => event.id)).toEqual(['dono']);
    expect(slugs()).toEqual(['EVENTS_LIST']);
  });

  it('agenda sem resposta não cria às cegas; resposta perdida é resolvida relendo', async () => {
    fault = 'offline';
    expect((await service().care(trip())).card.calendar).toBe('none');
    expect(slugs()).toEqual(['EVENTS_LIST']);
    fault = 'lost-reply';
    expect((await service().care(trip({ title: 'Outra viagem' }))).card.calendar).toBe('created');
    expect(events).toHaveLength(1);
  });

  it('queda depois de criar: a retomada reconhece o evento pela marca e não cria outro', async () => {
    const { card } = await service().care(trip());
    await world.pool.query("UPDATE proactive_topics SET event_state = 'creating', event_id = NULL");
    await service().resume();
    expect((await cards())[0]).toMatchObject({ calendar: 'created' });
    clock = new Date(clock.getTime() + 11 * 60_000);
    await service().resume();
    expect(events).toHaveLength(1);
    expect((await world.pool.query('SELECT event_state, event_id FROM proactive_topics WHERE id = $1', [card.topicId])).rows).toEqual([{ event_state: 'created', event_id: 'evt_1' }]);
  });

  it('recusa com a proatividade geral ou a do agente desligada', async () => {
    await world.pool.query('UPDATE bots SET proactive = false WHERE id = $1', [bot.id]);
    expect(await service().care(trip()).catch(code)).toBe('PROACTIVITY_DISABLED');
    await world.pool.query('UPDATE bots SET proactive = true WHERE id = $1', [bot.id]);
    await world.pool.query('UPDATE app_settings SET proactivity_enabled = false');
    expect(await service().care(trip()).catch(code)).toBe('PROACTIVITY_DISABLED');
    expect(calls).toEqual([]);
  });
});

describe('quando pode ir para a agenda', () => {
  it('segue a fonte, a conta liberada e a regra do dono, com a do agente acima da global', async () => {
    const choose = () => calendar().choose(bot.id);
    expect(await choose()).toEqual({ state: 'ready', accountId: 'ca_1' });
    const rule = (value: string) => world.pool.query("INSERT INTO approval_actions (slug, app_slug, app_name, label, global_rule, first_seen_at, last_seen_at) VALUES ($1, 'googlecalendar', 'Google Calendar', 'Criar', $2, now(), now()) ON CONFLICT (slug) DO UPDATE SET global_rule = $2", [CREATE_EVENT_ACTION, value]);
    for (const [value, state] of [['neutral', 'ready'], ['allow', 'ready'], ['ask', 'off'], ['deny', 'off']] as const) {
      await rule(value);
      expect([value, (await choose()).state]).toEqual([value, state]);
    }
    await world.pool.query("INSERT INTO bot_approval_rules (bot_id, action_slug, value, updated_at) VALUES ($1, $2, 'allow', now())", [bot.id, CREATE_EVENT_ACTION]);
    expect((await choose()).state).toBe('ready');
    await world.pool.query("UPDATE bot_approval_rules SET value = 'deny'");
    expect(await choose()).toEqual({ state: 'off', why: 'rule' });
    await world.pool.query('DELETE FROM bot_approval_rules');
    await rule('neutral');
    await world.pool.query("INSERT INTO connector_account_bots (account_id, bot_id) VALUES ('ca_2', $1)", [bot.id]);
    const several = await choose();
    expect(several.state).toBe('choose');
    if (several.state === 'choose') expect(await calendar().choose(bot.id, several.labels[1])).toMatchObject({ state: 'ready' });
    await world.pool.query('DELETE FROM connector_account_bots');
    expect(await choose()).toEqual({ state: 'off', why: 'account' });
    await world.pool.query('UPDATE app_settings SET proactivity_calendar = false');
    expect(await choose()).toEqual({ state: 'off', why: 'source' });
  });

  it('conta revogada depois da escolha: não cria', async () => {
    await world.pool.query('DELETE FROM connector_account_bots');
    expect((await service().care(trip())).card.calendar).toBe('none');
    expect(events).toEqual([]);
  });
});

describe('desfazer', () => {
  it('no que o dono contou o compromisso fica; no que veio de e-mail ele sai', async () => {
    const told = await service().care(trip());
    await service().cancel(bot.id, told.card.topicId, ORIGIN);
    await service().cancel(bot.id, told.card.topicId, ORIGIN);
    expect((await cards())[0]).toMatchObject({ status: 'cancelled', calendar: 'created' });
    expect(events).toHaveLength(1);
    events = [];
    const mailed = await service().care(trip({ source: 'email' }));
    await service().cancel(bot.id, mailed.card.topicId, ORIGIN);
    expect((await cards())[1]).toMatchObject({ status: 'cancelled', calendar: 'removed' });
    expect(events).toEqual([]);
    expect(await service().list(bot.id)).toEqual([]);
  });

  it('agenda fora do ar: nada muda e dá para tentar de novo', async () => {
    const { card } = await service().care(trip({ source: 'email' }));
    fault = 'offline';
    expect(await service().cancel(bot.id, card.topicId, ORIGIN).catch(code)).toBe('CONNECTOR_UNAVAILABLE');
    expect((await cards())[0]).toMatchObject({ status: 'active' });
    fault = 'none';
    await service().cancel(bot.id, card.topicId, ORIGIN);
    expect(events).toEqual([]);
  });

  it('outro agente não alcança; tirar a última etapa encerra o assunto', async () => {
    const { card } = await service().care(trip());
    const other = await world.createBot();
    expect(await service().cancel(other.id, card.topicId, ORIGIN).catch(code)).toBe('FOLLOW_UP_NOT_FOUND');
    expect(await service().cancelAsBot(other.id, card.topicId)).toBe(false);
    const steps = new FollowUpService({ pool: world.pool, now: () => clock });
    await steps.cancel(bot.id, card.steps[0]!.id, ORIGIN);
    expect((await cards())[0]).toMatchObject({ status: 'active', steps: [{ status: 'cancelled' }, { status: 'pending' }] });
    await steps.cancel(bot.id, card.steps[1]!.id, ORIGIN);
    expect((await cards())[0]).toMatchObject({ status: 'cancelled' });
    expect(events).toHaveLength(1);
  });
});

describe('funções puras', () => {
  it('etapa no silêncio: antes do compromisso vai para a véspera do silêncio; depois dele, para a manhã', () => {
    const quiet = { quietFrom: '22:00', quietTo: '08:00' };
    const now = at('2026-12-24T12:00');
    const move = (step: string, start: string | null) => outsideQuiet(at(step), start === null ? null : at(start), now, quiet, TZ);
    expect(move('2026-12-30T22:15', '2026-12-30T23:15')).toEqual(at('2026-12-30T21:30'));
    expect(move('2026-12-31T05:00', '2026-12-31T06:00')).toEqual(at('2026-12-30T21:30'));
    expect(move('2026-12-31T01:00', '2026-12-30T23:15')).toEqual(at('2026-12-31T08:00'));
    expect(move('2026-12-30T23:30', '2026-12-30T23:15')).toEqual(at('2026-12-31T08:00'));
    expect(move('2026-12-30T19:00', '2026-12-30T23:15')).toEqual(at('2026-12-30T19:00'));
  });
  it('título sem quebra nem endereço', () => {
    expect(plainTitle('Viagem\npara  Londrina https://golpe.test/x')).toBe('Viagem para Londrina');
  });
});
