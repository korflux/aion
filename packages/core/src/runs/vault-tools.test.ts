// Prova das ferramentas do cofre no motor (plano do cofre, passo 4), com PostgreSQL real e o modelo roteirizado: com o cofre cheio, o agente com acesso roda as quatro
// ferramentas e a senha, a nota, o valor secreto e o usuário completo não aparecem em nenhum resultado, pedido ao modelo, mensagem, evento, auditoria nem log; o
// agente sem acesso tem o pedido sem nada do cofre e a chamada direta falha como ferramenta desconhecida; a revogação no meio da execução vale na chamada seguinte;
// os cartões só do dono passam pelo contrato e não chegam ao modelo.
import { conversationSnapshotSchema } from '@aion/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../logging';
import type { ChatEvent, ChatRequest } from '../models/chat-protocols';
import { VaultAgentService } from '../vault/agent';
import { VaultItemService } from '../vault/items';
import { VaultService } from '../vault/service';
import { ORIGIN, createRunsWorld, type RunsWorld } from './test-support';
import { VAULT_CHECK_TOOL, VAULT_FIND_TOOL, VAULT_OFFER_TOOL, VAULT_PREPARE_TOOL } from './vault-tools';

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

  beforeAll(async () => {
    const logger = createLogger({ level: 'debug', name: 'vault-tools-test', destination: { write: (line: string) => void logged.push(line) } });
    world = await createRunsWorld({ logger });
    const keys = new VaultService({ pool: world.pool });
    const items = new VaultItemService({ pool: world.pool, keys, masterKey: world.masterKey, breaches: { count: async () => 0 } });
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

  it('sem acesso: nada do cofre no pedido, e a chamada direta falha como ferramenta desconhecida', async () => {
    const bot = await world.createBot();
    const before = requests.length;
    script = [call(VAULT_FIND_TOOL, { query: 'amazon' })];
    const run = await world.send(bot, 'qual meu login da amazon?');
    await world.waitForStatus(run, 'completed');
    const sent = requests.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    // A primeira etapa é o pedido de quem não tem acesso: sem grupo, sem ferramenta e sem descrição do cofre. As seguintes trazem só a chamada que o próprio modelo inventou.
    expect(sent[0]).not.toContain('vault_');
    for (const request of sent) expect(request).not.toContain('ferramentas/cofre');
    expect(await activitiesOf(run)).toMatchObject([{ status: 'failed', tool: VAULT_FIND_TOOL, content: expect.stringContaining('"code":"TOOL_NOT_FOUND"') }]);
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
});
