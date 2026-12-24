// Prova dos acompanhamentos contra PostgreSQL real, com o modelo roteirizado: o que não pode falar NÃO chama o modelo (chave, silêncio, tetos, conversa em andamento,
// mensagens ignoradas); a mensagem sai uma vez só, com origem e aviso; dois laços juntos não passam do teto; e o que muda durante a chamada segura a mensagem.
import { PROACTIVITY_DAILY_USD, PROACTIVITY_DECISIONS_PER_DAY, PROACTIVITY_MAX_LEVEL, PROACTIVITY_MESSAGES_PER_DAY, type Bot } from '@aion/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderClient } from '../credentials/opencode-go';
import { DomainError } from '../errors';
import type { ChatRequest } from '../models/chat-protocols';
import { ORIGIN, createRunsWorld, waitFor, type RunsWorld } from '../runs/test-support';
import { DECISION_MAX_CHARS, decisionTurns, parseDecision } from './decision-prompt';
import { ProactivityLoop } from './decisions';
import { ProactivityFeedbackService } from './feedback';
import { FollowUpService } from './followups';
import { inQuietHours } from './quiet-hours';
import { ProactivityService } from './service';

let world: RunsWorld;
let clock: Date;
let bot: Bot;
let requests: ChatRequest[];
/** O que o modelo faz na chamada: devolve o texto, e pode mexer no banco no meio dela. */
let answer: (request: ChatRequest) => string | Promise<string>;

const SPEAK = JSON.stringify({ action: 'speak', reason: 'A consulta já terminou', origin: 'Depois da consulta', message: 'Como foi a consulta?' });
const SILENT = JSON.stringify({ action: 'silent', reason: 'Você já contou como foi', origin: '', message: '' });
const minutes = (n: number) => new Date(clock.getTime() + n * 60_000);

const provider: Pick<ProviderClient, 'streamChat'> = {
  async *streamChat(_key, _protocol, request) {
    requests.push(request);
    yield { type: 'text', text: await answer(request) };
    yield { type: 'usage', usage: { inputTokens: 1_000, outputTokens: 100 } };
  },
};
const loop = () => new ProactivityLoop({ pool: world.pool, provider, credentials: world.credentials, logger: world.logger, now: () => clock });

const settings = (patch: string) => world.pool.query(`UPDATE app_settings SET ${patch}`);
async function followUp(dueInMinutes = -5, owner: Bot = bot, subject = 'Depois da consulta'): Promise<string> {
  const row = await world.pool.query<{ id: string }>('INSERT INTO proactive_followups (bot_id, subject, due_at, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [owner.id, subject, minutes(dueInMinutes), minutes(-600)]);
  return row.rows[0]!.id;
}
const statusOf = async (id: string) => (await world.pool.query<{ status: string }>('SELECT status FROM proactive_followups WHERE id = $1', [id])).rows[0]!.status;
const decisions = async () => (await world.pool.query<{ outcome: string; reason: string | null; cost: number | null; reserved: number }>('SELECT outcome, reason, cost_usd::float8 AS cost, reserved_usd::float8 AS reserved FROM proactive_decisions ORDER BY created_at, id')).rows;
/** Decisões passadas, para encher um teto: `spoke` leva a mensagem que ficou sem resposta. */
async function past(count: number, outcome: string, cost = 0): Promise<void> {
  await world.pool.query(
    `INSERT INTO proactive_decisions (bot_id, source, outcome, local_day, model, cost_usd, created_at, finished_at)
     SELECT $1, 'followup', $2, $3, 'anthropic/claude-haiku-5-5', $4, $5, $5 FROM generate_series(1, $6)`,
    [bot.id, outcome, clock.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), cost, minutes(-60), count],
  );
}

beforeAll(async () => {
  world = await createRunsWorld({ now: () => clock });
});
afterAll(async () => {
  await world.cleanup();
});
beforeEach(async () => {
  clock = new Date('2026-12-21T15:00:00Z'); // meio-dia em Brasília
  requests = [];
  answer = () => SPEAK;
  await world.pool.query('DELETE FROM proactive_decisions');
  await world.pool.query('DELETE FROM proactive_followups');
  await world.pool.query('DELETE FROM push_events');
  await settings("proactivity_enabled = true, proactivity_level = 5, proactivity_quiet_from = '22:00', proactivity_quiet_to = '08:00'");
  bot = await world.createBot();
});

describe('acompanhamento na hora marcada', () => {
  it('fala: grava a mensagem com origem e modelo, avisa, encerra o acompanhamento e registra o custo real', async () => {
    const id = await followUp();
    expect(await loop().tickOnce()).toBe(1);
    expect(await statusOf(id)).toBe('done');
    const [message] = await world.timeline(bot).then((items) => items.filter((item) => item.kind === 'text'));
    expect(message).toMatchObject({ role: 'assistant', runId: null, content: 'Como foi a consulta?' });
    const view = (await world.conversations.snapshot(bot.id)).items.at(-1);
    expect(view).toMatchObject({ kind: 'text', proactive: { origin: 'Depois da consulta' }, model: 'opencode/claude-haiku-5-5' });
    const [decision] = await decisions();
    expect(decision).toMatchObject({ outcome: 'spoke', reason: 'A consulta já terminou' });
    expect(decision!.cost).toBeCloseTo((1_000 * 0.1 + 100 * 0.5) / 1e6, 10);
    expect(requests[0]).toMatchObject({ cache: false, effort: 'low' });
    expect(requests[0]!.tools).toBeUndefined();
    const audit = await world.pool.query("SELECT details::text AS details FROM audit_log WHERE action = 'proactivity.decision' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0].details).not.toContain('consulta');
    expect(await loop().tickOnce()).toBe(0);
  });

  it('cala: nada aparece na conversa e o acompanhamento termina', async () => {
    answer = () => SILENT;
    const id = await followUp();
    expect(await loop().tickOnce()).toBe(1);
    expect(await statusOf(id)).toBe('done');
    expect((await world.timeline(bot)).filter((item) => item.kind === 'text')).toEqual([]);
    expect(await decisions()).toMatchObject([{ outcome: 'silent', reason: 'Você já contou como foi' }]);
  });

  it('a resposta do dono depois dela leva a mensagem no pedido do agente', async () => {
    world.engine.start();
    await world.waitForStatus(await world.send(bot, 'Tenho consulta hoje'), 'completed');
    clock = minutes(60);
    await followUp();
    expect(await loop().tickOnce()).toBe(1);
    await world.waitForStatus(await world.send(bot, 'Foi tudo bem!'), 'completed');
    expect(JSON.stringify(world.conversationRequests().at(-1)!.body)).toContain('Como foi a consulta?');
  });
});

describe('não chama o modelo', () => {
  beforeAll(() => world.engine.start());
  const quiet = async (prepare: () => Promise<unknown>) => {
    const id = await followUp();
    await prepare();
    expect(await loop().tickOnce()).toBe(0);
    expect(requests).toEqual([]);
    expect(await statusOf(id)).toBe('pending');
    return id;
  };

  it('desligada ou sem resposta do dono', async () => {
    await quiet(() => settings('proactivity_enabled = false'));
    await quiet(() => settings('proactivity_enabled = NULL'));
  });
  it('com a chave do agente desligada', async () => {
    await quiet(() => world.pool.query('UPDATE bots SET proactive = false WHERE id = $1', [bot.id]));
  });
  it('no silêncio, e volta a decidir de manhã', async () => {
    const id = await quiet(async () => { clock = new Date('2026-12-22T02:00:00Z'); });
    clock = new Date('2026-12-22T11:00:00Z');
    expect(await loop().tickOnce()).toBe(1);
    expect(await statusOf(id)).toBe('done');
  });
  it('no teto de mensagens, de decisões ou de gasto do dia', async () => {
    await quiet(() => past(PROACTIVITY_MESSAGES_PER_DAY[5]!, 'spoke'));
    await world.pool.query('DELETE FROM proactive_decisions');
    await quiet(() => past(PROACTIVITY_DECISIONS_PER_DAY[5]!, 'silent'));
    await world.pool.query('DELETE FROM proactive_decisions');
    await quiet(() => past(1, 'silent', PROACTIVITY_DAILY_USD[5]! - 0.0001));
  });
  it('com a conversa em andamento, execução na fila ou agente arquivado', async () => {
    const run = await world.send(bot, 'oi');
    await world.waitForStatus(run, 'completed');
    await quiet(async () => undefined);
    clock = minutes(60);
    await quiet(() => world.pool.query("UPDATE runs SET status = 'waiting_approval', finished_at = NULL WHERE id = $1", [run]));
    await world.pool.query("UPDATE runs SET status = 'completed', finished_at = now() WHERE id = $1", [run]);
    await quiet(() => world.pool.query('UPDATE bots SET archived_at = now() WHERE id = $1', [bot.id]));
  });
  it('depois de duas mensagens sem resposta, até o dono voltar a conversar com qualquer agente', async () => {
    await settings('proactivity_level = 6');
    for (let n = 0; n < 2; n += 1) {
      await followUp();
      expect(await loop().tickOnce()).toBe(1);
      clock = minutes(60);
    }
    requests = [];
    await quiet(async () => undefined);
    const other = await world.createBot();
    await world.waitForStatus(await world.send(other, 'voltei'), 'completed');
    expect(await loop().tickOnce()).toBe(1);
  });
  it('a etapa de um assunto segue depois das mensagens sem resposta, mas não passa do silêncio nem do teto do dia', async () => {
    const step = async (dueInMinutes: number) => {
      const id = await followUp(dueInMinutes, bot, 'Hora de sair');
      const topic = await world.pool.query<{ id: string }>("INSERT INTO proactive_topics (bot_id, title, source, created_at) VALUES ($1, $2, 'conversation', $3) RETURNING id", [bot.id, `Viagem ${id}`, clock]);
      await world.pool.query('UPDATE proactive_followups SET topic_id = $2 WHERE id = $1', [id, topic.rows[0]!.id]);
      return id;
    };
    for (let n = 0; n < 2; n += 1) {
      await followUp();
      expect(await loop().tickOnce()).toBe(1);
      clock = minutes(60);
    }
    const [plain, first] = [await followUp(-10), await step(-5)];
    expect(await loop().tickOnce()).toBe(1);
    expect([await statusOf(plain), await statusOf(first)]).toEqual(['pending', 'done']);
    await world.pool.query('DELETE FROM proactive_followups WHERE id = $1', [plain]);

    clock = minutes(60); // três mensagens hoje: o teto do nível 5
    const capped = await step(-5);
    requests = [];
    expect(await loop().tickOnce()).toBe(0);
    clock = new Date('2026-12-22T09:00:00Z'); // 6h do dia seguinte: teto zerado, ainda em silêncio
    expect(await loop().tickOnce()).toBe(0);
    expect([requests.length, await statusOf(capped)]).toEqual([0, 'pending']);
    clock = new Date('2026-12-22T11:30:00Z');
    expect(await loop().tickOnce()).toBe(1);
    expect(await statusOf(capped)).toBe('done');
  });
  it('um dia depois da hora marcada, quando expira', async () => {
    const id = await followUp(-25 * 60);
    expect(await loop().tickOnce()).toBe(0);
    expect([requests.length, await statusOf(id)]).toEqual([0, 'expired']);
  });
});

describe('corrida e falha', () => {
  it('dois laços ao mesmo tempo não repetem a mensagem nem passam do teto do dia', async () => {
    await settings('proactivity_level = 1');
    const bots = [bot, await world.createBot(), await world.createBot()];
    for (const owner of bots) await followUp(-5, owner);
    await Promise.all([loop().tickOnce(), loop().tickOnce()]);
    expect((await decisions()).filter((item) => item.outcome === 'spoke')).toHaveLength(1);
  });

  it('o dono escreve, desliga ou cancela durante a chamada: a mensagem não sai', async () => {
    const changes: (() => Promise<unknown>)[] = [
      () => world.send(bot, 'cheguei'),
      () => new ProactivityService({ pool: world.pool, now: () => clock }).update({ enabled: false }, ORIGIN),
      () => new ProactivityService({ pool: world.pool, now: () => clock }).setBot({ botId: bot.id, proactive: false }, ORIGIN),
      async () => world.pool.query("UPDATE proactive_followups SET status = 'cancelled', resolved_at = now() WHERE status = 'pending'"),
    ];
    for (const change of changes) {
      await settings('proactivity_enabled = true');
      bot = await world.createBot();
      await followUp();
      answer = async () => { await change(); return SPEAK; };
      expect(await loop().tickOnce()).toBe(1);
      expect((await world.timeline(bot)).filter((item) => item.role === 'assistant')).toEqual([]);
      await world.pool.query('DELETE FROM proactive_followups');
    }
  });

  it('erro do provedor ou resposta fora do formato: conta a reserva, espera 30 minutos e tenta de novo', async () => {
    const id = await followUp();
    answer = () => { throw new Error('fora do ar'); };
    expect(await loop().tickOnce()).toBe(1);
    const [failed] = await decisions();
    expect(failed).toMatchObject({ outcome: 'failed', cost: null });
    expect(failed!.reserved).toBeGreaterThan(0);
    expect([await loop().tickOnce(), await statusOf(id)]).toEqual([0, 'pending']);
    clock = minutes(31);
    answer = () => 'Claro! Vou perguntar.';
    expect(await loop().tickOnce()).toBe(1);
    clock = minutes(31);
    answer = () => SPEAK;
    expect(await loop().tickOnce()).toBe(1);
    expect(await statusOf(id)).toBe('done');
  });

  it('decisão de um worker que caiu vira falha', async () => {
    await world.pool.query("INSERT INTO proactive_decisions (bot_id, source, local_day, model, created_at) VALUES ($1, 'followup', '2026-12-21', 'm', $2)", [bot.id, minutes(-11)]);
    await loop().tickOnce();
    expect(await decisions()).toMatchObject([{ outcome: 'failed' }]);
  });
});

describe('"Menos mensagens assim" e últimas decisões', () => {
  const origin = { ip: '127.0.0.1', userAgent: 'teste' };
  const feedback = () => new ProactivityFeedbackService({ pool: world.pool, now: () => clock });
  const spokenId = async () => (await feedback().recent())[0]!.messageId!;
  const systemOf = (request: ChatRequest) => request.turns[0]!.text;

  it('a marca muda o pedido da decisão seguinte só do mesmo agente, sobrevive ao histórico de 30 dias e o Desfazer a tira', async () => {
    await followUp();
    await loop().tickOnce();
    const id = await spokenId();
    await feedback().setLess(bot.id, id, true, origin);
    await feedback().setLess(bot.id, id, true, origin); // repetir não muda nem audita de novo
    expect((await world.pool.query("SELECT details FROM audit_log WHERE action = 'proactivity.less_like_this' AND target = $1", [id])).rows).toEqual([{ details: { botId: bot.id, less: true } }]);

    const other = await world.createBot();
    const next = async (owner: Bot) => {
      await followUp(-5, owner, 'Depois da prova');
      answer = () => SILENT;
      await loop().tickOnce();
      return requests.at(-1)!;
    };
    clock = new Date('2027-01-25T15:00:00Z'); // o histórico de decisões já foi apagado; a conversa, não
    const marked = await next(bot);
    expect((await world.pool.query("SELECT 1 FROM proactive_decisions WHERE outcome = 'spoke'")).rowCount).toBe(0);
    expect(systemOf(marked)).toContain('O dono marcou algumas mensagens suas');
    expect(marked.turns[1]!.text).toContain('- Depois da consulta: Como foi a consulta?');
    expect(systemOf(await next(other))).not.toContain('O dono marcou');

    await feedback().setLess(bot.id, id, false, origin);
    clock = new Date('2027-01-25T17:00:00Z');
    expect(systemOf(await next(bot))).not.toContain('O dono marcou');
  });

  it('só alcança mensagem que o próprio agente começou', async () => {
    await followUp();
    await loop().tickOnce();
    const id = await spokenId();
    const other = await world.createBot();
    const plain = await world.pool.query<{ id: string }>("INSERT INTO messages (conversation_id, role, kind, status, step, content, created_at) SELECT id, 'assistant', 'text', 'done', 0, 'Oi', now() FROM conversations WHERE bot_id = $1 RETURNING id::text AS id", [bot.id]);
    for (const [owner, message] of [[other.id, id], [bot.id, plain.rows[0]!.id], [bot.id, '999999999']] as const) {
      await expect(feedback().setLess(owner, message, true, origin)).rejects.toMatchObject({ code: 'PROACTIVE_MESSAGE_NOT_FOUND' });
    }
  });

  it('lista falas e silêncios da mais nova para a mais antiga, sem as falhas, até 10', async () => {
    await settings('proactivity_level = 10'); // 13 decisões cabem no dia
    await past(12, 'silent');
    await past(1, 'failed');
    await followUp();
    await loop().tickOnce();
    const items = await feedback().recent();
    expect(items).toHaveLength(10);
    expect(items[0]).toMatchObject({ bot: { id: bot.id, name: bot.name }, outcome: 'spoke', reason: 'A consulta já terminou' });
    expect(items.slice(1).every((item) => item.outcome === 'silent' && item.messageId === null)).toBe(true);
  });
});

describe('acompanhamento solto e ferramentas', () => {
  it('o acompanhamento solto de antes dos assuntos segue na lista e só o próprio agente o cancela', async () => {
    const service = new FollowUpService({ pool: world.pool, now: () => clock });
    const id = await followUp(600);
    expect(await service.list(bot.id)).toMatchObject([{ id, subject: 'Depois da consulta' }]);
    const other = await world.createBot();
    const refused = await service.cancel(other.id, id, ORIGIN).catch((error: unknown) => (error instanceof DomainError ? error.code : error));
    expect([refused, await service.cancelAsBot(other.id, id)]).toEqual(['FOLLOW_UP_NOT_FOUND', false]);
    await service.cancel(bot.id, id, ORIGIN);
    await service.cancel(bot.id, id, ORIGIN);
    expect([await statusOf(id), await service.list(bot.id)]).toEqual(['cancelled', []]);
  });

  it('o agente só recebe as ferramentas com a proatividade ligada', async () => {
    world.engine.start();
    for (const [enabled, own, present] of [[false, true, false], [true, true, true], [true, false, false]] as const) {
      await settings(`proactivity_enabled = ${enabled}`);
      await world.pool.query('UPDATE bots SET proactive = $2 WHERE id = $1', [bot.id, own]);
      const text = `ligada=${enabled}, agente=${own}`;
      const run = await world.send(bot, text);
      await waitFor('fim', async () => (await world.runRow(run)).status === 'completed');
      // Pelo texto desta mensagem, e não pelo último pedido: a execução que o teste anterior deixou em curso, de outro agente, pode chegar depois.
      const request = world.conversationRequests().map((item) => JSON.stringify(item.body)).filter((body) => body.includes(text)).at(-1)!;
      expect(request.includes('ferramentas/acompanhamentos')).toBe(present);
    }
  });
});

describe('pedido e resposta', () => {
  it('o pedido cabe no tamanho reservado e o nível vira o que pode e o que não pode', () => {
    const long = '\u00e3'.repeat(20_000);
    const base = { botName: 'x'.repeat(60), language: 'pt-BR', now: 'agora', topic: { kind: 'look', news: Array.from({ length: 40 }, () => long), planned: [long] }, canSearch: true, less: Array.from({ length: 20 }, () => ({ origin: long, text: long })), global: long, soul: long, memory: long, messages: Array.from({ length: 40 }, () => ({ role: 'user' as const, at: 'segunda-feira, 21/12/2026, 12:00', text: long })) } as const;
    for (let level = 1; level <= PROACTIVITY_MAX_LEVEL; level += 1) {
      const turns = decisionTurns({ ...base, level });
      expect(turns.reduce((sum, turn) => sum + turn.text.length, 0)).toBeLessThanOrEqual(DECISION_MAX_CHARS);
      const [may, not = ''] = turns[0]!.text.split('# O dono pediu silêncio sobre');
      expect([may!.includes('Desfecho e pendência'), not.includes('Desfecho e pendência')]).toEqual([level >= 5, level < 5]);
    }
  });

  it('lê o JSON com ou sem moldura e recusa fala vazia ou texto solto', () => {
    expect(parseDecision('```json\n' + SPEAK + '\n```')).toMatchObject({ speak: true, message: 'Como foi a consulta?' });
    for (const bad of ['', 'Como foi?', '{"action":"speak","message":""}', '{"action":"talvez"}', '{x}']) expect(parseDecision(bad)).toBeNull();
  });

  it('o silêncio atravessa a meia-noite ou não', () => {
    const at = (hour: number) => new Date(Date.UTC(2026, 11, 21, hour + 3)); // hora de Brasília
    expect([21, 22, 23, 26, 31, 32].map((hour) => inQuietHours({ quietFrom: '22:00', quietTo: '08:00' }, at(hour), 'America/Sao_Paulo'))).toEqual([false, true, true, true, true, false]);
    expect([11, 12, 13, 14].map((hour) => inQuietHours({ quietFrom: '12:00', quietTo: '14:00' }, at(hour), 'America/Sao_Paulo'))).toEqual([false, true, true, false]);
  });
});
