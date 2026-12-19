// Prova das ferramentas do cofre no motor (plano do cofre, passos 4 e 9), com PostgreSQL real e o modelo roteirizado: com o cofre cheio, o agente com acesso roda as
// quatro ferramentas e a senha, a nota, o valor secreto e o usuário completo não aparecem em nenhum resultado, pedido ao modelo, mensagem, evento, auditoria nem
// log; o agente sem acesso recebe só o pedido de acesso (num grupo à parte) e a chamada direta às outras falha como ferramenta desconhecida; o pedido vira um cartão
// só por conversa, e só o dono libera; a revogação no meio da execução vale na chamada seguinte; os cartões só do dono passam pelo contrato e não chegam ao modelo.
import { conversationSnapshotSchema } from '@aion/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../logging';
import type { ChatEvent, ChatRequest } from '../models/chat-protocols';
import { VaultAgentService } from '../vault/agent';
import { VaultItemService } from '../vault/items';
import { VaultService } from '../vault/service';
import { ORIGIN, createRunsWorld, type RunsWorld } from './test-support';
import { VAULT_CHECK_TOOL, VAULT_FIND_TOOL, VAULT_OFFER_TOOL, VAULT_PREPARE_TOOL, VAULT_REQUEST_ACCESS_TOOL } from './vault-tools';

const SESSION = 'sessao-cofre';
const VAULT_PASSWORD = 'correto cavalo bateria grampo 42';
const SECRETS = { password: 'Senha-Que-Nunca-Sai-9z!Q', note: 'nota-secreta-que-nunca-sai', field: 'campo-secreto-que-nunca-sai', username: 'marco.completo@exemplo.com' };

describe('ferramentas do cofre no motor', () => {
  const logged: string[] = [];
  let world: RunsWorld;
  let agent: VaultAgentService;
  let amazonId: string;
  /** O que o agente mandou ao modelo em cada etapa (o pedido inteiro, serializado) e o roteiro de respostas: cada etapa consome a próxima; sem roteiro, responde texto. */
  const requests: string[] = [];
  let script: ((request: ChatRequest) => ChatEvent[] | Promise<ChatEvent[]>)[] = [];
  let items: VaultItemService;

  beforeAll(async () => {
    const logger = createLogger({ level: 'debug', name: 'vault-tools-test', destination: { write: (line: string) => void logged.push(line) } });
    world = await createRunsWorld({ logger });
    const keys = new VaultService({ pool: world.pool });
    items = new VaultItemService({ pool: world.pool, keys, masterKey: world.masterKey, breaches: { count: async () => 0 } });
    agent = new VaultAgentService({ pool: world.pool, items, masterKey: world.masterKey });
    await keys.setup(SESSION, VAULT_PASSWORD, ORIGIN);
    amazonId = (
      await items.create(SESSION, { kind: 'login', name: 'Amazon', url: 'amazon.com.br', username: SECRETS.username, password: SECRETS.password, fields: [{ label: 'Pergunta', secret: true, value: SECRETS.field }, { label: 'Loja', secret: false, value: 'Brasil' }] }, ORIGIN)
    ).item.id;
    await items.create(SESSION, { kind: 'note', name: 'Códigos', note: SECRETS.note }, ORIGIN);
    const original = world.provider.streamChat.bind(world.provider);
    vi.spyOn(world.provider, 'streamChat').mockImplementation(async function* (key, protocol, request, signal) {
      // As sondas do primeiro uso do modelo (protocolo e suporte a ferramentas) não têm turno de sistema e vão ao provedor falso: só as etapas do agente seguem o roteiro.
      if (request.turns[0]?.role !== 'system') {
        yield* original(key, protocol, request, signal);
        return;
      }
      requests.push(JSON.stringify(request));
      const next = script.shift();
      if (next) yield* await next(request);
      else {
        yield { type: 'text', text: 'Pronto.' };
        yield { type: 'done', reason: 'stop' };
      }
    });
    world.engine.start();
  });
  afterAll(async () => {
    await world.cleanup();
  });

  const call = (name: string, args: unknown, id = name): ((request: ChatRequest) => ChatEvent[]) => () => [{ type: 'tool_call', id, name, arguments: JSON.stringify(args) }, { type: 'done', reason: 'stop' }];
  const activitiesOf = async (runId: string) =>
    (await world.pool.query<{ status: string; content: string; tool: string }>("SELECT status, content, data->>'tool' AS tool FROM messages WHERE run_id = $1 AND kind = 'activity' ORDER BY id", [runId])).rows;
  const grant = (botId: string, allowed: boolean) => agent.setAccess({ botId, allowed }, ORIGIN);

  it('sem acesso: só o pedido de acesso no pedido, e a chamada direta às outras falha como ferramenta desconhecida', async () => {
    const bot = await world.createBot();
    const before = requests.length;
    script = [call(VAULT_FIND_TOOL, { query: 'amazon' })];
    const run = await world.send(bot, 'qual meu login da amazon?');
    await world.waitForStatus(run, 'completed');
    const sent = requests.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    // A primeira etapa é o pedido de quem não tem acesso: o galho do pedido, sem o grupo das quatro nem as descrições delas. As seguintes trazem também a chamada que o
    // próprio modelo inventou.
    expect(sent[0]).toMatch(/- ferramentas\/acesso-cofre: [^\n"]*\(vault_request_access\)/);
    for (const name of [VAULT_FIND_TOOL, VAULT_OFFER_TOOL, VAULT_CHECK_TOOL, VAULT_PREPARE_TOOL]) expect(sent[0]).not.toContain(name);
    for (const request of sent) expect(request).not.toContain('ferramentas/cofre');
    expect(await activitiesOf(run)).toMatchObject([{ status: 'failed', tool: VAULT_FIND_TOOL, content: expect.stringContaining('"code":"TOOL_NOT_FOUND"') }]);
  });

  it('pedido de acesso: um cartão pendente por conversa, só do dono; Liberar dá as ferramentas na execução seguinte e Agora não só fecha', async () => {
    const bot = await world.createBot();
    const before = requests.length;
    script = [call(VAULT_REQUEST_ACCESS_TOOL, {}, 'a'), call(VAULT_REQUEST_ACCESS_TOOL, {}, 'b')];
    const run = await world.send(bot, 'qual meu login da amazon?');
    await world.waitForStatus(run, 'completed');
    const activities = await activitiesOf(run);
    expect(activities.map((row) => [row.tool, row.status])).toEqual([[VAULT_REQUEST_ACCESS_TOOL, 'completed'], [VAULT_REQUEST_ACCESS_TOOL, 'completed']]);
    expect(activities[0]!.content).toContain('"status":"requested"');
    expect(activities[1]!.content).toContain('"status":"pending"');
    const cards = async () =>
      (await world.pool.query<{ id: string; state: string }>("SELECT m.id::text AS id, m.data->>'state' AS state FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.bot_id = $1 AND m.kind = 'card' AND m.data->>'type' = 'vault_access_request' ORDER BY m.id", [bot.id])).rows;
    const [first] = await cards();
    expect(await cards()).toEqual([{ id: first!.id, state: 'pending' }]);
    // O cartão passa pelo contrato da tela e não chega ao modelo.
    const snapshot = conversationSnapshotSchema.parse(await world.conversations.snapshot(bot.id));
    expect(snapshot.items.flatMap((item) => (item.kind === 'card' ? [item.card] : []))).toContainEqual({ type: 'vault_access_request', state: 'pending' });
    for (const request of requests.slice(before)) expect(request).not.toContain('"type":"vault_access_request"');

    // Agora não: fecha sem liberar, e repetir devolve o estado gravado sem mudar nada.
    expect(await agent.decideAccessRequest(first!.id, 'dismiss', ORIGIN)).toBe('dismissed');
    expect(await agent.decideAccessRequest(first!.id, 'allow', ORIGIN)).toBe('dismissed');
    expect(await agent.toolState(bot.id)).toBe('denied');

    // Novo pedido depois da recusa abre outro cartão; Liberar grava o acesso com a auditoria dos ajustes, e a execução seguinte recebe as quatro.
    script = [call(VAULT_REQUEST_ACCESS_TOOL, {})];
    await world.waitForStatus(await world.send(bot, 'pode pedir de novo'), 'completed');
    const second = (await cards())[1]!;
    expect(second.state).toBe('pending');
    expect(await agent.decideAccessRequest(second.id, 'allow', ORIGIN)).toBe('allowed');
    expect(await agent.decideAccessRequest(second.id, 'allow', ORIGIN)).toBe('allowed');
    const audit = await world.pool.query<{ details: Record<string, unknown> }>("SELECT details FROM audit_log WHERE action = 'vault.access_changed' AND target = $1", [bot.id]);
    expect(audit.rows.map((row) => row.details)).toEqual([{ allowed: true, source: 'card' }]);
    const after = requests.length;
    await world.waitForStatus(await world.send(bot, 'e agora?'), 'completed');
    expect(requests[after]).toMatch(/- ferramentas\/cofre: [^\n"]*\(vault_find, vault_offer, vault_check, vault_prepare\)/);
    expect(requests[after]).not.toContain('ferramentas/acesso-cofre');

    // O id de uma mensagem que não é pedido de acesso é recusado sem mudar nada.
    const other = (await world.pool.query<{ id: string }>("SELECT id::text AS id FROM messages WHERE run_id = $1 AND kind = 'activity' LIMIT 1", [run])).rows[0]!;
    await expect(agent.decideAccessRequest(other.id, 'allow', ORIGIN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('sem cofre criado, nada do cofre entra, nem o pedido de acesso', async () => {
    const bot = await world.createBot();
    const conversation = (await world.pool.query<{ id: string }>('SELECT id::text AS id FROM conversations WHERE bot_id = $1', [bot.id])).rows[0]!;
    const run = (await world.pool.query<{ id: string }>('SELECT id::text AS id FROM runs ORDER BY created_at DESC LIMIT 1')).rows[0]!;
    // O cofre "some" só dentro de uma transação desfeita no fim: a mesma conexão vê a ausência, e o cofre dos outros testes fica intacto.
    const client = await world.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('TRUNCATE vault_keys');
      expect(await agent.toolState(bot.id, client)).toBe('none');
      expect(await agent.requestAccess({ botId: bot.id, conversationId: conversation.id, runId: run.id }, client)).toBe('unavailable');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await agent.toolState(bot.id)).toBe('denied');
  });

  it('com acesso: acha, mostra, confere e prepara sem que nenhum segredo saia do cofre', async () => {
    const bot = await world.createBot();
    await grant(bot.id, true);
    const before = requests.length;
    script = [
      call(VAULT_FIND_TOOL, { query: 'amazon' }),
      call(VAULT_OFFER_TOOL, { itemId: amazonId }),
      call(VAULT_CHECK_TOOL, { url: 'https://amazon.com.br/login', username: SECRETS.username }),
      call(VAULT_PREPARE_TOOL, { kind: 'login', name: 'Netflix', url: 'netflix.com', username: 'novo@exemplo.com', siteRule: { maxLength: 16, sets: { upper: true, lower: true, digits: true, symbols: false }, symbols: '' } }),
    ];
    const run = await world.send(bot, 'me mostre o login da amazon e prepare um da netflix');
    await world.waitForStatus(run, 'completed');

    const activities = await activitiesOf(run);
    expect(activities.map((row) => [row.tool, row.status])).toEqual([
      [VAULT_FIND_TOOL, 'completed'],
      [VAULT_OFFER_TOOL, 'completed'],
      [VAULT_CHECK_TOOL, 'completed'],
      [VAULT_PREPARE_TOOL, 'completed'],
    ]);
    // A busca devolve o item na moldura de dado não confiável, com o usuário mascarado e só o campo não secreto com valor.
    expect(activities[0]!.content).toMatch(/^Resultado do cofre NÃO CONFIÁVEL/);
    expect(activities[0]!.content).toContain('"name":"Amazon"');
    expect(activities[0]!.content).toContain('"value":"Brasil"');
    expect(activities[0]!.content).toContain('"label":"Pergunta","value":null,"secret":true');
    // A conferência acha o login com o mesmo site e usuário pela impressão, sem abrir o usuário gravado.
    expect(activities[2]!.content).toContain(`"duplicates":[{"id":"${amazonId}","name":"Amazon"}]`);

    // O índice da árvore mostra o grupo, e o modelo nunca recebe os cartões (só do dono).
    const sent = requests.slice(before);
    expect(sent[0]).toMatch(/- ferramentas\/cofre: [^\n"]*\(vault_find, vault_offer, vault_check, vault_prepare\)/);
    for (const request of sent) expect(request).not.toMatch(/"type":"vault_(item|draft)"/);

    // Os cartões entram na conversa só com a referência e passam pelo contrato da tela; nenhum acende bolinha.
    const snapshot = conversationSnapshotSchema.parse(await world.conversations.snapshot(bot.id));
    const cards = snapshot.items.flatMap((item) => (item.kind === 'card' ? [item.card] : []));
    const draftCard = cards.find((card) => card.type === 'vault_draft');
    expect(cards).toContainEqual({ type: 'vault_item', itemId: amazonId });
    expect(draftCard).toMatchObject({ type: 'vault_draft', kind: 'login' });
    // O rascunho abre para o dono com o usuário que o agente escreveu e a regra do site; sem senha.
    const draft = await agent.draft((draftCard as { draftId: string }).draftId);
    expect(draft).toMatchObject({ kind: 'login', name: 'Netflix', url: 'netflix.com', username: 'novo@exemplo.com', bot: { id: bot.id } });

    // Nenhum segredo em lugar nenhum: resultados, pedidos ao modelo, mensagens, eventos, auditoria e log.
    const dump = async (sql: string) => JSON.stringify((await world.pool.query(sql)).rows);
    const stored = [await dump('SELECT * FROM conversation_events'), await dump('SELECT * FROM audit_log'), await dump('SELECT * FROM vault_drafts'), logged.join('\n')];
    const { username, ...secrets } = SECRETS;
    for (const secret of Object.values(secrets)) for (const place of [...sent, await dump('SELECT content, data FROM messages'), ...stored]) expect(place).not.toContain(secret);
    // O usuário completo só aparece onde o próprio modelo o escreveu (os argumentos da conferência): nenhum resultado de ferramenta o devolve.
    for (const place of [...activities.map((row) => row.content), ...stored]) expect(place).not.toContain(username);
  });

  it('a revogação no meio da execução vale na chamada seguinte, com a mesma resposta de um item inexistente', async () => {
    const bot = await world.createBot();
    await grant(bot.id, true);
    // O dono revoga entre a primeira e a segunda chamada: a segunda etapa do roteiro só é pedida depois de a primeira atividade terminar.
    const offer = call(VAULT_OFFER_TOOL, { itemId: amazonId });
    script = [
      call(VAULT_FIND_TOOL, { query: 'amazon' }),
      async (request) => {
        await grant(bot.id, false);
        return offer(request);
      },
    ];
    const run = await world.send(bot, 'mostre a amazon');
    await world.waitForStatus(run, 'completed');
    const activities = await activitiesOf(run);
    expect(activities[0]).toMatchObject({ tool: VAULT_FIND_TOOL, status: 'completed' });
    expect(activities[1]).toMatchObject({ tool: VAULT_OFFER_TOOL, status: 'failed', content: expect.stringContaining('"code":"VAULT_ITEM_NOT_FOUND"') });
    expect((await world.pool.query("SELECT count(*)::int AS n FROM messages WHERE run_id = $1 AND kind = 'card' AND data->>'type' = 'vault_item'", [run])).rows[0]).toEqual({ n: 0 });
  });

  it('o acesso só aparece para agente ativo, liga e desliga uma vez só na auditoria e o rascunho vencido não abre', async () => {
    const bot = await world.createBot();
    const audits = async () => (await world.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action = 'vault.access_changed' AND target = $1", [bot.id])).rows[0]!.n;
    await grant(bot.id, true);
    await grant(bot.id, true);
    expect(await audits()).toBe(1);
    expect((await agent.listAccess()).bots.find((item) => item.id === bot.id)).toMatchObject({ allowed: true });
    const { draftId } = await agent.prepare(bot.id, { kind: 'password', name: 'Wi-Fi' });
    await world.pool.query("UPDATE vault_drafts SET expires_at = now() - interval '1 minute' WHERE id = $1", [draftId]);
    await expect(agent.draft(draftId)).rejects.toMatchObject({ code: 'VAULT_ITEM_NOT_FOUND' });
    await grant(bot.id, false);
    expect(await audits()).toBe(2);
    await expect(agent.find(bot.id, {})).rejects.toMatchObject({ code: 'VAULT_ITEM_NOT_FOUND' });
    await world.pool.query('UPDATE bots SET archived_at = now() WHERE id = $1', [bot.id]);
    expect((await agent.listAccess()).bots.some((item) => item.id === bot.id)).toBe(false);
    await expect(grant(bot.id, true)).rejects.toMatchObject({ code: 'BOT_NOT_FOUND' });
  });

  it('vault_find filtra pela situação, pagina de 10 em 10 e conta as situações da busca sem o filtro de situação', async () => {
    const bot = await world.createBot();
    await grant(bot.id, true);
    // A mesma senha da Amazon num segundo login: os dois viram "Reutilizada". As 11 notas da página não têm situação.
    await items.create(SESSION, { kind: 'login', name: 'Amazon 2', url: 'amazon.com', username: 'outro@exemplo.com', password: SECRETS.password }, ORIGIN);
    for (let n = 1; n <= 11; n += 1) await items.create(SESSION, { kind: 'note', name: `Pagina ${String(n).padStart(2, '0')}`, note: 'texto' }, ORIGIN);
    const reused = await agent.find(bot.id, { status: 'reused' });
    expect(reused).toMatchObject({ total: 2, nextOffset: null, counts: { reused: 2 } });
    expect(reused.items.map((item) => item.status)).toEqual(['reused', 'reused']);
    const first = await agent.find(bot.id, { query: 'pagina' });
    expect(first).toMatchObject({ total: 11, offset: 0, limit: 10, nextOffset: 10 });
    expect(first.items).toHaveLength(10);
    const second = await agent.find(bot.id, { query: 'pagina', offset: 10 });
    expect(second).toMatchObject({ total: 11, offset: 10, nextOffset: null });
    expect(second.items.map((item) => item.name)).toEqual(['Pagina 11']);
  });
});
