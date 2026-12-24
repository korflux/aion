// Prova do conteúdo do aviso (phase 16, passo 4; NOTIF-02, SEC-07; A3, A4, A5) contra PostgreSQL real, o motor de execução real, o provedor falso e o FCM falso:
// o texto só sai pela conferência do service worker (`PushService.checkEvents`), para evento VÁLIDO e com a chave "Mostrar conteúdo" ligada, e nunca vai ao
// FCM, ao log nem à auditoria. Cada tipo de evento tem título e corpo em texto puro de até 160 caracteres; chave desligada, evento inválido e conteúdo que não se monta
// ficam no genérico (sem título, corpo nem id de aprovação). Os casos de borda do corte em palavra são de `clipAtWord`, sem banco.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES, PUSH_CONTENT_MAX, PUSH_EVENT_LABELS, type PushEventCheck } from '@aion/shared';
import type { FcmServiceAccount } from '../config';
import { createLogger } from '../logging';
import { ORIGIN, createRunsWorld, type RunsWorld } from '../runs/test-support';
import { createLegacyChatSession, seedLegacyChatApproval } from '../testing/legacy-chat-approval';
import { generateKeyPairSync } from 'node:crypto';
import { clipAtWord, replyExcerpt } from './content';
import { createFcmClient } from './fcm';
import { PushDispatcher } from './dispatcher';
import { PushService } from './service';

const ACCOUNT: FcmServiceAccount = {
  projectId: 'aion-test',
  clientEmail: 'push@aion-test.iam.gserviceaccount.com',
  privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

let world: RunsWorld;
let push: PushService;

beforeAll(async () => {
  world = await createRunsWorld({ engine: { approvalSweepMs: 40 } });
  await world.connectComposio();
  push = new PushService({ pool: world.pool, config: { enabled: false } });
  world.engine.start();
});

afterAll(async () => {
  await world.cleanup();
});

/** Cada teste começa com os dois interruptores no padrão (ligados), um dispositivo e sem eventos nem mensagens anteriores no FCM falso. */
beforeEach(async () => {
  await world.pool.query('UPDATE app_settings SET push_content_bots = true, push_content_general_chat = true');
  await world.pool.query('DELETE FROM push_events');
  await world.pool.query('DELETE FROM push_devices');
  await world.pool.query('DELETE FROM app_opened');
  world.upstreams.fcmMessages.length = 0;
  await push.registerDevice('device-content', ORIGIN);
});

const eventOf = async (runId: string, kind: string): Promise<string> =>
  (await world.pool.query<{ id: string }>('SELECT id::text AS id FROM push_events WHERE run_id = $1 AND kind = $2 ORDER BY id DESC LIMIT 1', [runId, kind])).rows[0]!.id;

/** A conferência de UM evento, com uma sessão nova a cada chamada (o limite é por sessão). */
const checkOne = async (eventId: string): Promise<PushEventCheck['events'][number]> => (await push.checkEvents(randomUUID(), [eventId])).events[0]!;

/** Troca o texto da resposta final do bot: dá controle total do que o aviso deve resumir. */
const setReply = async (runId: string, content: string): Promise<void> => {
  await world.pool.query("UPDATE messages SET content = $2 WHERE id = (SELECT max(id) FROM messages WHERE run_id = $1 AND kind = 'text' AND status <> 'discarded')", [runId, content]);
};

/** O texto puro do aviso: sem marcação, sem quebra de linha nem caractere de controle, até o limite. */
function expectPlain(text: string | undefined): asserts text is string {
  expect(text).toBeTypeOf('string');
  expect(Array.from(text as string).length).toBeLessThanOrEqual(PUSH_CONTENT_MAX);
  expect(text).not.toMatch(/[*`[\]<>#~\n\r\t]/);
  expect(text).not.toMatch(/\p{Cc}/u);
}

describe('clipAtWord', () => {
  it('não mexe no que cabe, corta em palavra com reticências dentro do limite e nunca parte um ponto de código', () => {
    expect(clipAtWord('curto', 160)).toBe('curto');
    const exact = 'a'.repeat(160);
    expect(clipAtWord(exact, 160)).toBe(exact);

    const words = Array.from({ length: 80 }, (_, index) => `palavra${index}`).join(' ');
    const clipped = clipAtWord(words, 160);
    expect(Array.from(clipped).length).toBeLessThanOrEqual(160);
    expect(clipped.endsWith('…')).toBe(true);
    // Termina numa palavra inteira: o que precede as reticências é um prefixo do texto que acaba antes de um espaço.
    const body = clipped.slice(0, -1);
    expect(words.startsWith(body)).toBe(true);
    expect(words[body.length]).toBe(' ');
    expect(body.endsWith(' ')).toBe(false);

    // Uma palavra só maior que o limite: corte duro, ainda dentro do limite.
    const long = clipAtWord('x'.repeat(300), 160);
    expect(Array.from(long)).toHaveLength(160);
    expect(long.endsWith('…')).toBe(true);

    // Emoji (par substituto) na fronteira: nunca vira metade de caractere.
    const emoji = clipAtWord('😀'.repeat(200), 160);
    expect(Array.from(emoji)).toHaveLength(160);
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});

describe('replyExcerpt', () => {
  it('junta as linhas em texto puro e separa com " · " a que não termina em pontuação', () => {
    expect(replyExcerpt('As contas somam R$ 4.320.\n\nTrês vencem até sexta.')).toBe('As contas somam R$ 4.320. Três vencem até sexta.');
    expect(replyExcerpt('## Vencem hoje\n- **Luz**\n- Internet')).toBe('Vencem hoje · Luz · Internet');
  });

  it('tira a abertura curta só quando há texto depois, e nunca uma notícia mais longa nem o que está na mesma linha', () => {
    expect(replyExcerpt('Claro!\n\nAqui está o resumo:\n\nTrês contas vencem.')).toBe('Três contas vencem.');
    expect(replyExcerpt('Claro!')).toBe('Claro!');
    expect(replyExcerpt('O pagamento foi recusado!\nTente outro cartão.')).toBe('O pagamento foi recusado! Tente outro cartão.');
    expect(replyExcerpt('Pronto: relatório enviado.\nSão 12 linhas.')).toBe('Pronto: relatório enviado. São 12 linhas.');
    expect(replyExcerpt('```\n```')).toBe('');
  });
});

describe('A3: com a chave ligada, o aviso de cada tipo de evento traz título e corpo em texto puro de até 160 caracteres', () => {
  it('run_completed de um bot: o título é o nome do bot e o corpo é o começo da resposta sem Markdown, cortado em palavra com reticências', async () => {
    const bot = await world.createBot({ name: 'Bot do conteúdo' });
    const runId = await world.send(bot, 'pergunta qualquer');
    await world.waitForStatus(runId, 'completed');
    const filler = Array.from({ length: 60 }, (_, index) => `detalhe${index}`).join(' ');
    await setReply(runId, `**Pronto**: o [relatório de vendas](https://exemplo.test/x) ficou \`pronto\` e ${filler}\n\nLinha além do limite.`);

    const check = await checkOne(await eventOf(runId, 'run_completed'));
    expect(check.valid).toBe(true);
    expect(check.title).toBe('Bot do conteúdo');
    expectPlain(check.body);
    expect(check.body.startsWith('Pronto: o relatório de vendas ficou pronto e detalhe0 detalhe1')).toBe(true);
    expect(check.body.endsWith('…')).toBe(true);
    expect(check.body).not.toContain('Linha além');
    expect(check.approvalId).toBeUndefined();
    // A cor escolhe a Faísca do aviso e a hora é a do acontecimento, não a da conferência.
    const created = (await world.pool.query<{ created_at: Date }>('SELECT created_at FROM push_events WHERE id = $1', [check.id])).rows[0]!.created_at;
    expect(check).toMatchObject({ color: bot.color, at: created.toISOString() });
  });

  it('run_completed: uma resposta curta vai inteira, e sem texto aproveitável o corpo volta ao tipo do evento', async () => {
    const bot = await world.createBot();
    const runId = await world.send(bot, 'outra pergunta');
    await world.waitForStatus(runId, 'completed');
    await setReply(runId, 'Tudo certo por aqui.');
    expect((await checkOne(await eventOf(runId, 'run_completed'))).body).toBe('Tudo certo por aqui.');

    await setReply(runId, '```\n```');
    const bare = await checkOne(await eventOf(runId, 'run_completed'));
    expect(bare.body).toBe(PUSH_EVENT_LABELS.run_completed);
    expect(bare.title).toBe(bot.name);
  });

  it('run_failed e limite atingido: o título diz que não terminou e o corpo é o motivo seguro (o texto público do registro de erros, ou o limite)', async () => {
    const failing = await world.createBot({ name: 'Bot que falha' });
    const failedRun = await world.send(failing, '[falha] provedor fora');
    await world.waitForStatus(failedRun, 'failed');
    const failed = await checkOne(await eventOf(failedRun, 'run_failed'));
    expectPlain(failed.body);
    expect(failed.title).toBe('Bot que falha não conseguiu terminar');
    const code = (await world.pool.query<{ failure_code: string }>('SELECT failure_code FROM runs WHERE id = $1', [failedRun])).rows[0]!.failure_code as keyof typeof ERROR_CODES;
    expect(ERROR_CODES[code]).toBeDefined();
    expect(failed.body).toBe(clipAtWord(ERROR_CODES[code].message));

    const limited = await world.createBot({ stepLimit: 2 });
    const limitedRun = await world.send(limited, '[loop] sem parar');
    await world.waitForStatus(limitedRun, 'limit_reached');
    expect((await checkOne(await eventOf(limitedRun, 'run_failed')))).toMatchObject({ title: `${limited.name} não conseguiu terminar`, body: 'Atingiu o limite de etapas.' });
  });

  it('rotina: o título leva o agente e a tarefa; o corpo é a resposta, ou o motivo seguro na falha', async () => {
    const bot = await world.createBot({ name: 'Bot da rotina' });
    const routine = await world.routines.create(
      { name: 'Resumo', botId: bot.id, instruction: '[falha] rotina', schedule: { type: 'daily', times: ['07:00'] }, timezone: 'America/Sao_Paulo', startsAt: null, endsAt: null, maxRuns: null },
      ORIGIN,
    );
    const failedRun = (await world.routines.runNow(routine.id, ORIGIN)).id;
    await world.waitForStatus(failedRun, 'failed');
    const failed = await checkOne(await eventOf(failedRun, 'run_failed'));
    expectPlain(failed.body);
    expect(failed.title).toBe('Bot da rotina · Resumo falhou');
    expect(Object.values(ERROR_CODES).map((entry) => clipAtWord(entry.message))).toContain(failed.body);

    const good = await world.routines.create(
      { name: 'Bom dia', botId: bot.id, instruction: 'diga ok', schedule: { type: 'daily', times: ['07:00'] }, timezone: 'America/Sao_Paulo', startsAt: null, endsAt: null, maxRuns: null },
      ORIGIN,
    );
    const doneRun = (await world.routines.runNow(good.id, ORIGIN)).id;
    await world.waitForStatus(doneRun, 'completed');
    await setReply(doneRun, 'Bom dia, tudo em ordem.');
    expect(await checkOne(await eventOf(doneRun, 'run_completed'))).toMatchObject({ title: 'Bot da rotina · Bom dia', body: 'Bom dia, tudo em ordem.' });
  });

  it('approval_pending e approval_expired: o corpo é a ação e o nome da conta como no cartão, e só o pendente válido leva o id da aprovação', async () => {
    const bot = await world.createBot({ name: 'Bot que pede' });
    await world.releaseConnectorAccounts(bot);
    const runId = await world.send(bot, '[gmail] enviar');
    await world.waitForStatus(runId, 'waiting_approval');
    const approval = (await world.approvalOf(runId))!;
    const card = (await world.pool.query<{ data: { actionLabel: string; accountLabel?: string } }>("SELECT data FROM messages WHERE run_id = $1 AND data->>'type' = 'approval'", [runId])).rows[0]!.data;
    expect(card.accountLabel).toBeTruthy();
    const what = `${card.actionLabel}, na conta ${card.accountLabel}`;

    const pending = await checkOne(await eventOf(runId, 'approval_pending'));
    expect(pending).toMatchObject({ valid: true, title: 'Bot que pede precisa da sua aprovação', body: what, approvalId: String(approval.id) });
    expectPlain(pending.body);

    await world.pool.query("UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1", [approval.id]);
    await world.waitForStatus(runId, 'expired');
    const expired = await checkOne(await eventOf(runId, 'approval_expired'));
    expect(expired).toMatchObject({ valid: true, title: 'O pedido de Bot que pede expirou', body: what });
    expect(expired.approvalId).toBeUndefined();
    // O pedido que já não está pendente é inválido: sem texto e sem id, mesmo com a chave ligada.
    const stale = await checkOne(await eventOf(runId, 'approval_pending'));
    expect(stale).toEqual({ id: stale.id, valid: false });
  });

  it('evento antigo do Chat geral (sem agente, sem tela para abrir) é inválido: sem título, corpo nem id de aprovação', async () => {
    const session = await createLegacyChatSession(world.pool);
    const asking = (await seedLegacyChatApproval({ pool: world.pool, sessionId: session, input: '[gmail] enviar', queuePush: true })).runId;
    const pending = await eventOf(asking, 'approval_pending');
    expect(await checkOne(pending)).toEqual({ id: pending, valid: false });
  });
});

describe('A4: com a chave desligada, ou com o evento inválido, a conferência não devolve conteúdo', () => {
  it('a chave desligada não leva título, corpo nem id de aprovação, e religada volta a levar', async () => {
    const bot = await world.createBot({ name: 'Bot das chaves' });
    await world.releaseConnectorAccounts(bot);
    const runId = await world.send(bot, '[gmail] enviar');
    await world.waitForStatus(runId, 'waiting_approval');
    const botEvent = await eventOf(runId, 'approval_pending');

    await push.setContent(false, ORIGIN);
    expect(await checkOne(botEvent)).toEqual({ id: botEvent, valid: true });

    await push.setContent(true, ORIGIN);
    expect((await checkOne(botEvent)).approvalId).toBeTruthy();
  });

  it('o evento que não vale mais (conversa lida, silenciado) e o id desconhecido voltam só { id, valid: false }, sem conteúdo', async () => {
    const bot = await world.createBot();
    const runId = await world.send(bot, 'uma pergunta');
    await world.waitForStatus(runId, 'completed');
    const eventId = await eventOf(runId, 'run_completed');
    expect((await checkOne(eventId)).title).toBe(bot.name);

    await push.setMute(bot.id, 'run_completed', true, ORIGIN);
    expect(await checkOne(eventId)).toEqual({ id: eventId, valid: false });
    await push.setMute(bot.id, 'run_completed', false, ORIGIN);
    expect((await checkOne('999999999')).valid).toBe(false);
    expect(await checkOne('999999999')).toEqual({ id: '999999999', valid: false });
  });
});

describe('A5: o texto da conversa entregue num aviso não aparece no payload do FCM, nos logs nem na auditoria', () => {
  it('o texto chega só na resposta da conferência; o FCM, as linhas de log do envio e do servidor e toda a trilha de auditoria ficam sem ele', async () => {
    const marker = 'texto-secreto-da-resposta-A5-424242';
    const bot = await world.createBot({ name: 'Bot do A5' });
    const runId = await world.send(bot, 'pedido-secreto-do-dono-A5-737373');
    await world.waitForStatus(runId, 'completed');
    await setReply(runId, `${marker} e o resto da resposta`);

    const lines: string[] = [];
    const logger = createLogger({ level: 'debug', name: 'push-content', destination: { write: (line: string) => void lines.push(line) } });
    const fcm = createFcmClient({ serviceAccount: ACCOUNT, baseUrl: world.upstreams.fcmBaseUrl, tokenUrl: world.upstreams.fcmTokenUrl });
    expect(await new PushDispatcher({ pool: world.pool, fcm, logger }).tickOnce()).toBe(1);
    expect(world.upstreams.fcmMessages).toHaveLength(1);

    // A conferência (o único canal do texto) o traz de fato: a prova abaixo não é vazia.
    const check = await checkOne(await eventOf(runId, 'run_completed'));
    expect(check.body).toBe(`${marker} e o resto da resposta`);
    await push.setContent(false, ORIGIN);
    await push.setContent(true, ORIGIN);

    const fcmPayload = JSON.stringify(world.upstreams.fcmMessages.map((message) => message.message));
    const audit = JSON.stringify((await world.pool.query('SELECT * FROM audit_log')).rows);
    for (const secret of [marker, 'pedido-secreto-do-dono-A5-737373']) {
      expect(fcmPayload, `FCM com ${secret}`).not.toContain(secret);
      expect(lines.join(''), `log com ${secret}`).not.toContain(secret);
      expect(audit, `auditoria com ${secret}`).not.toContain(secret);
    }
    // O que o FCM leva continua sendo o genérico: nome do bot e tipo.
    expect(world.upstreams.fcmMessages[0]?.data).toMatchObject({ title: 'Bot do A5', body: PUSH_EVENT_LABELS.run_completed });
  });
});

describe('interruptor "Mostrar conteúdo"', () => {
  it('nasce ligado, é idempotente e só uma mudança real vai para a auditoria (com o booleano, nada mais)', async () => {
    expect(await push.contentSettings()).toEqual({ enabled: true });
    const audits = async () => (await world.pool.query<{ target: string; details: unknown; actor: string }>("SELECT target, details, actor FROM audit_log WHERE action = 'push.content_set' ORDER BY id")).rows;
    const before = (await audits()).length;

    expect(await push.setContent(false, ORIGIN)).toEqual({ enabled: false });
    expect(await push.setContent(false, ORIGIN)).toEqual({ enabled: false }); // repetir não muda nem audita de novo
    expect(await push.setContent(true, ORIGIN)).toEqual({ enabled: true });

    const rows = (await audits()).slice(before);
    expect(rows).toEqual([
      { target: 'bots', details: { enabled: false }, actor: 'owner' },
      { target: 'bots', details: { enabled: true }, actor: 'owner' },
    ]);
    // A coluna do antigo Chat geral fica no banco até a limpeza C4 e o interruptor nunca a toca.
    expect((await world.pool.query('SELECT push_content_general_chat FROM app_settings')).rows).toEqual([{ push_content_general_chat: true }]);
  });
});
