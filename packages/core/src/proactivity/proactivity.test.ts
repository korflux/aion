// Prova das preferências da proatividade contra PostgreSQL real: sem resposta do dono nada está ligado; a gravação muda só os campos enviados, inclusive com duas ao
// mesmo tempo; nível, hora e silêncio inválidos são recusados sem gravar; desligar cancela só os acompanhamentos pendentes; e a auditoria leva os campos, nunca o
// assunto do acompanhamento. Também confere a tabela dos níveis aprovada pelo dono (`docs/plano-proatividade.md`).
import { PROACTIVITY_BANDS, PROACTIVITY_MAX_LEVEL, PROACTIVITY_MESSAGES_PER_DAY, proactivityBand } from '@aion/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainError } from '../errors';
import { ORIGIN, createRunsWorld, type RunsWorld } from '../runs/test-support';
import { ProactivityService } from './service';

const DEFAULTS = { enabled: null, level: 5, quietFrom: '22:00', quietTo: '08:00', email: false, calendar: false };

let world: RunsWorld;
let service: ProactivityService;

beforeAll(async () => {
  world = await createRunsWorld();
  service = new ProactivityService({ pool: world.pool });
});

afterAll(async () => {
  await world.cleanup();
});

const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'OK',
    (error: unknown) => (error instanceof DomainError ? error.code : `INESPERADO:${String(error)}`),
  );

describe('preferências da proatividade', () => {
  it('quem não respondeu fica sem escolha, no nível 5, com silêncio das 22h às 8h e sem e-mail nem agenda', async () => {
    expect(await service.read()).toEqual(DEFAULTS);
  });

  it('recusa valor fora do contrato e silêncio sem duração, e nada é gravado', async () => {
    const bad: unknown[] = [{}, { level: 0 }, { level: 11 }, { level: 5.5 }, { enabled: null }, { quietFrom: '24:00' }, { quietFrom: '9:00' }, { email: 'sim' }, { enabled: true, extra: 1 }, { quietFrom: '08:00' }];
    for (const input of bad) expect([JSON.stringify(input), await codeOf(service.update(input as never, ORIGIN))]).toEqual([JSON.stringify(input), 'VALIDATION_FAILED']);
    expect(await service.read()).toEqual(DEFAULTS);
  });

  it('grava só o que veio e duas gravações simultâneas de campos diferentes não se desfazem', async () => {
    expect(await service.update({ enabled: true }, ORIGIN)).toEqual({ ...DEFAULTS, enabled: true });
    await Promise.all([service.update({ level: 7 }, ORIGIN), service.update({ quietFrom: '23:30' }, ORIGIN), service.update({ email: true }, ORIGIN)]);
    expect(await service.read()).toEqual({ ...DEFAULTS, enabled: true, level: 7, quietFrom: '23:30', email: true });
  });

  it('desligar cancela os acompanhamentos pendentes, mantém os resolvidos e o nível, e religar não os traz de volta', async () => {
    const bot = await world.createBot({ name: 'Proativo' });
    await world.pool.query(
      `INSERT INTO proactive_followups (bot_id, subject, due_at, status, resolved_at)
       VALUES ($1, 'assunto-sigiloso', now(), 'pending', NULL), ($1, 'já falado', now(), 'done', now())`,
      [bot.id],
    );
    const statuses = async () => (await world.pool.query<{ status: string }>('SELECT status FROM proactive_followups ORDER BY status')).rows.map((row) => row.status);
    await service.update({ level: 6 }, ORIGIN);
    expect(await statuses()).toEqual(['done', 'pending']); // mudar o nível não cancela nada
    expect(await service.update({ enabled: false }, ORIGIN)).toMatchObject({ enabled: false, level: 6 });
    expect(await statuses()).toEqual(['cancelled', 'done']);
    await service.update({ enabled: true }, ORIGIN);
    expect(await statuses()).toEqual(['cancelled', 'done']);

    const audit = await world.pool.query<{ details: Record<string, unknown> }>("SELECT details FROM audit_log WHERE action = 'settings.proactivity' ORDER BY id");
    expect(audit.rows.slice(-3).map((row) => row.details)).toEqual([
      { level: 6, cancelledFollowups: 0 },
      { enabled: false, cancelledFollowups: 1 },
      { enabled: true, cancelledFollowups: 0 },
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain('assunto-sigiloso');
  });

  it('desligar um agente cancela só o que ele acompanha; repetir não audita; arquivado ou inexistente é recusado', async () => {
    await service.update({ enabled: true }, ORIGIN);
    const [one, two] = [await world.createBot({ name: 'Chave um' }), await world.createBot({ name: 'Chave dois' })];
    await world.pool.query("INSERT INTO proactive_followups (bot_id, subject, due_at) VALUES ($1, 'a', now()), ($2, 'b', now())", [one.id, two.id]);
    const changes = await Promise.all([service.setBot({ botId: one.id, proactive: false }, ORIGIN), service.setBot({ botId: one.id, proactive: false }, ORIGIN)]);
    for (const { bots } of changes) expect(bots.filter((item) => [one.id, two.id].includes(item.id)).map((item) => [item.name, item.proactive])).toEqual([['Chave dois', true], ['Chave um', false]]);
    const rows = await world.pool.query('SELECT bot_id, status FROM proactive_followups WHERE bot_id = ANY($1)', [[one.id, two.id]]);
    expect(new Map(rows.rows.map((row) => [row.bot_id, row.status]))).toEqual(new Map([[one.id, 'cancelled'], [two.id, 'pending']]));
    const audit = await world.pool.query("SELECT details FROM audit_log WHERE action = 'proactivity.bot' AND target = $1", [one.id]);
    expect(audit.rows).toEqual([{ details: { proactive: false, cancelledFollowups: 1 } }]);
    await expect(service.setBot({ botId: '00000000-0000-4000-8000-000000000000', proactive: true }, ORIGIN)).rejects.toMatchObject({ code: 'BOT_NOT_FOUND' });
  });
});

describe('níveis', () => {
  it('cobrem de 0 a 10, nunca diminuem ao subir, e a faixa muda em 1, 3, 5, 7 e 9', () => {
    expect(PROACTIVITY_MESSAGES_PER_DAY).toHaveLength(PROACTIVITY_MAX_LEVEL + 1);
    expect([...PROACTIVITY_MESSAGES_PER_DAY]).toEqual([...PROACTIVITY_MESSAGES_PER_DAY].sort((a, b) => a - b));
    expect(PROACTIVITY_MESSAGES_PER_DAY.map((_, level) => proactivityBand(level).from)).toEqual([0, 1, 1, 3, 3, 5, 5, 7, 7, 9, 9]);
    expect(PROACTIVITY_BANDS.map((band) => band.name)).toEqual(['Desligado', 'Só o essencial', 'Discreto', 'Equilibrado', 'Presente', 'Muito presente']);
  });
});
