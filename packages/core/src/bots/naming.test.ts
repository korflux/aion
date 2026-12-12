// Nome no primeiro contato (AGENT-01, plano "agentes com perfil" passo 2): o agente nasce sem nome com o cartão da pergunta, o dono responde e o aviso
// "Nome definido" abre a primeira rodada, que o modelo responde se apresentando. Motor, PostgreSQL e provedor falso reais.
import type { Bot } from '@aion/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainError } from '../errors';
import { createRunsWorld, type RunsWorld } from '../runs/test-support';
import { UNNAMED_NAME, namedNotice } from './service';

const ORIGIN = { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 (teste)' };

const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};

describe('nome no primeiro contato (AGENT-01)', () => {
  let world: RunsWorld;
  beforeAll(async () => {
    world = await createRunsWorld();
    await world.models.test('opencode/glm-5.1');
  });
  afterAll(async () => world.cleanup());

  const namingCard = async (bot: Bot) => (await world.timeline(bot)).find((entry) => (entry.data as { type?: string }).type === 'agent_naming')!;

  it('cadastros simultâneos ganham nomes provisórios distintos, sem nome definido, com Alma vazia e o cartão pendente como única mensagem', async () => {
    const [first, second] = await Promise.all([world.bots.create({ color: '#60A5FA' }, ORIGIN), world.bots.create({ color: '#F87171' }, ORIGIN)]);
    expect([first!.name, second!.name].sort()).toEqual([UNNAMED_NAME, `${UNNAMED_NAME} 2`]);
    for (const bot of [first!, second!]) {
      expect(bot.namedAt).toBeNull();
      const timeline = await world.timeline(bot);
      expect(timeline).toHaveLength(1);
      expect(timeline[0]).toMatchObject({ role: 'system', kind: 'card', content: '', data: { type: 'agent_naming', status: 'pending' } });
      expect((await world.pool.query('SELECT content, version FROM bot_souls WHERE bot_id = $1', [bot.id])).rows[0]).toEqual({ content: '', version: 0 });
    }
    // Com o nome no cadastro, nasce nomeado, sem o cartão da pergunta e com a Alma vazia.
    const named = await world.bots.create({ name: 'Nomeado no cadastro', color: '#60A5FA' }, ORIGIN);
    expect(named.namedAt).not.toBeNull();
    expect(await world.timeline(named)).toEqual([]);
    expect((await world.pool.query('SELECT content, version FROM bot_souls WHERE bot_id = $1', [named.id])).rows[0]).toEqual({ content: '', version: 0 });
  });

  it('responder grava o nome, fecha o cartão e abre a primeira rodada com o aviso; o modelo lê o aviso e nunca o cartão da pergunta', async () => {
    const bot = await world.bots.create({ color: '#60A5FA' }, ORIGIN);
    await world.bots.update(bot.id, { model: 'opencode/glm-5.1' }, ORIGIN);
    const card = await namingCard(bot);
    const before = world.conversationRequests().length;
    world.engine.start();
    const named = await world.bots.nameAgent(bot.id, card.id, 'Nina', ORIGIN);
    expect(named).toMatchObject({ name: 'Nina', namedAt: expect.any(String) });

    const timeline = await world.timeline(bot);
    expect(timeline[0]!.data).toEqual({ type: 'agent_naming', status: 'answered', name: 'Nina' });
    const notice = timeline.find((entry) => (entry.data as { type?: string }).type === 'agent_named')!;
    expect(notice).toMatchObject({ kind: 'card', content: namedNotice('Nina'), data: { type: 'agent_named', name: 'Nina' } });
    const run = (await world.pool.query<{ run_id: string }>('SELECT run_id::text FROM messages WHERE id = $1', [notice.id])).rows[0]!.run_id;
    await world.waitForStatus(run, 'completed');

    const request = JSON.stringify(world.conversationRequests().slice(before)[0]!.body);
    expect(request).toContain(`[Sistema] ${namedNotice('Nina')}`.replace(/"/g, '\\"'));
    expect(request).not.toContain('agent_naming');

    // Repetir o mesmo nome é inofensivo e não abre outra rodada; outro nome no cartão respondido é recusado.
    expect((await world.bots.nameAgent(bot.id, card.id, 'Nina', ORIGIN)).name).toBe('Nina');
    expect((await world.timeline(bot)).filter((entry) => (entry.data as { type?: string }).type === 'agent_named')).toHaveLength(1);
    expect(await codeOf(world.bots.nameAgent(bot.id, card.id, 'Outra', ORIGIN))).toBe('AGENT_ALREADY_NAMED');
  });

  it('nome já usado, cartão de outro agente ou inexistente são recusados e nada muda', async () => {
    const taken = await world.createBot({ name: 'Ocupado' });
    const bot = await world.bots.create({ color: '#60A5FA' }, ORIGIN);
    const other = await world.bots.create({ color: '#60A5FA' }, ORIGIN);
    const card = await namingCard(bot);
    expect(await codeOf(world.bots.nameAgent(bot.id, card.id, 'ocupado', ORIGIN))).toBe('BOT_NAME_TAKEN');
    expect(await codeOf(world.bots.nameAgent(other.id, card.id, 'Livre', ORIGIN))).toBe('NOT_FOUND');
    expect(await codeOf(world.bots.nameAgent(bot.id, '999999999', 'Livre', ORIGIN))).toBe('NOT_FOUND');
    expect(await codeOf(world.bots.nameAgent('00000000-0000-4000-8000-000000000000', card.id, 'Livre', ORIGIN))).toBe('BOT_NOT_FOUND');
    expect((await world.timeline(bot)).map((entry) => entry.data)).toEqual([{ type: 'agent_naming', status: 'pending' }]);
    expect((await world.pool.query('SELECT name, named_at FROM bots WHERE id = $1', [bot.id])).rows[0]).toEqual({ name: bot.name, named_at: null });
    expect(taken.name).toBe('Ocupado');
  });
});
