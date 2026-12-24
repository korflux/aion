// Pilha completa para o E2E da web, no formato de produção:
//   PostgreSQL embarcado -> API (bundle tsup) -> worker (bundle tsup, executa os bots) -> web (Next standalone) -> proxy reverso.
// Fora dela, os destinos falsos: OpenCode Go, Composio, Parallel e FCM (`startFakeUpstreams`) e o sandbox do Python (`e2e-sandbox.ts`, phase 4).
// O proxy imita o Traefik do Easypanel: `/api/*` vai à API, o resto à web, e o IP do cliente segue em
// X-Forwarded-For (o teste escolhe esse IP pelo cabeçalho x-e2e-client-ip, para não compartilhar bloqueios).
//
// Uso: o Playwright sobe este script como `webServer` e o encerra ao final. Com AION_E2E_SKIP_BUILD=1 pula os builds (o runner das pilhas paralelas,
// `e2e-run.ts`, já buildou em `E2E_BUILD_DIR`).
import { generateKeyPairSync } from 'node:crypto';
import { createServer, request } from 'node:http';
import { createPool } from '@aion/core';
import { createTestDatabase, startFakeUpstreams, startTestPostgres, type FakeSandbox } from '@aion/core/testing';
import {
  E2E_CLIENT_IP_HEADER,
  E2E_FIREBASE_WEB_CONFIG,
  E2E_MASTER_KEY,
  E2E_ORIGIN,
  E2E_OWNER,
  E2E_PORTS,
  E2E_VAPID_KEY,
} from './e2e-env';
import { ROOT, buildE2eStack, standaloneDir } from './e2e-build';
import { startE2eSandbox } from './e2e-sandbox';
import { spawnNode, waitUntil, type ManagedProcess } from './processes';

const children: ManagedProcess[] = [];
// AION_E2E_VERBOSE=1 espelha a saída de api e web no stdout do stack (o Playwright a mostra com DEBUG=pw:webserver).
const verbose = process.env.AION_E2E_VERBOSE === '1';
let stopPostgres: (() => Promise<void>) | null = null;
let stopUpstreams: (() => Promise<void>) | null = null;
let stopControl: (() => Promise<void>) | null = null;
let stopSandbox: (() => Promise<void>) | null = null;

/** Encaminha a requisição ao serviço certo, acrescentando o IP do cliente como faria o Traefik. */
function startProxy(): Promise<ReturnType<typeof createServer>> {
  const server = createServer((req, res) => {
    const toApi = req.url === '/api' || req.url?.startsWith('/api/');
    const headers = { ...req.headers };
    headers['x-forwarded-for'] = String(headers[E2E_CLIENT_IP_HEADER] ?? req.socket.remoteAddress ?? '');
    delete headers[E2E_CLIENT_IP_HEADER];
    const upstream = request(
      { host: '127.0.0.1', port: toApi ? E2E_PORTS.api : E2E_PORTS.web, method: req.method, path: req.url, headers },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  return new Promise((resolve) => server.listen(E2E_PORTS.proxy, '127.0.0.1', () => resolve(server)));
}

/** Formato de uuid que as ações de controle aceitam como identificador (nada vindo da query vai ao SQL fora de parâmetro). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Controle de teste, só desta pilha descartável (escuta só em 127.0.0.1):
 * - `POST /reset-bots` apaga TODOS os bots e tudo o que depende deles (conversas, execuções, aprovações, rotinas, memórias, avisos). O
 *   produto já tem exclusão definitiva, provada pelos próprios testes; este reset prepara o cenário sem atravessar autenticação ou limites
 *   de exclusão da API. Permite repetir o spec que parte da lista vazia com `--repeat-each` no mesmo banco (E29). O `TRUNCATE ... CASCADE` leva junto, por inteiro, o que
 *   referencia bots (inclusive as versões da memória global), por isso só se chama NO COMEÇO do spec de bots, que
 *   roda antes dos demais que criam esse estado e quando nada está em execução no worker.
 *   ponytail: reset amplo exclusivo de testes, isolar por banco ou cenário se os specs passarem a compartilhar esta pilha em paralelo.
 * - `GET /push-events?botId=<uuid>` (phase 3, T4) lê, para o spec de notificações, o desfecho dos avisos do bot na caixa de saída (`push_events`:
 *   id, tipo, situação e motivo do descarte) e a posição de leitura da conversa dele. É o que prova, pelo banco, que um aviso terminou descartado
 *   por presença e que abrir o app não marca a conversa como lida; a API não expõe nenhum dos dois. Só ids, códigos e situação: nada da conversa.
 * - `POST /mark-all-read` (phase 3, T5) leva a leitura de TODAS as conversas até a mensagem mais recente de cada uma, pela mesma regra monotônica
 *   da presença (GREATEST). É o ponto de partida "sem novidade" da prova da bolinha: os specs anteriores deixam conversas com respostas nunca
 *   abertas, e ler cada uma pela tela ou pela presença custaria dezenas de escritas. A leitura que a prova exercita (presença do navegador) não
 *   passa por aqui.
 * - `POST /sandbox-health?status=200|503` (phase 4, T8) troca a resposta da saúde do sandbox falso do Python: 503 é o sandbox configurado que não
 *   respondeu pronto ("Indisponível agora" em Configurações → Python), 200 o devolve a "Disponível". É a única forma de o E2E ver o estado sem
 *   derrubar o sandbox, que o worker da pilha usa nos outros specs. O spec sempre o devolve a 200.
 * - `POST /ask-proactivity` volta a escolha da proatividade a "sem resposta". A pilha nasce com ela respondida (desligada), porque a pergunta abre sobre o Início e
 *   bloquearia todos os outros specs; a API nunca desfaz uma escolha, então só daqui o E2E vê a pergunta.
 * - `POST /proactive-scene?bot=<id>` liga a proatividade e grava na conversa do agente o que ele faria: um acompanhamento solto (daqui a 3 dias), um assunto com quatro etapas e uma mensagem
 *   que ele começou. A decisão do modelo é provada em `proactivity/decisions.test.ts`; aqui interessam a tela e o cancelamento pela API.
 */
async function startControl(databaseUrl: string, sandbox: FakeSandbox): Promise<{ stop: () => Promise<void> }> {
  const pool = createPool(databaseUrl, { applicationName: 'e2e-control', max: 2 });
  const actions: Record<string, (query: URLSearchParams) => Promise<unknown>> = {
    'POST /reset-bots': async () => {
      await pool.query('TRUNCATE bots CASCADE');
      return { reset: true };
    },
    'POST /ask-proactivity': async () => {
      await pool.query('UPDATE app_settings SET proactivity_enabled = NULL');
      return { asked: true };
    },
    'POST /proactive-scene': async (query) => {
      await pool.query('UPDATE app_settings SET proactivity_enabled = true');
      await pool.query('DELETE FROM proactive_decisions'); // a lista de Ajustes soma os agentes: só as desta cena
      const botId = query.get('bot');
      const noted = await pool.query<{ id: string; due_at: Date }>("INSERT INTO proactive_followups (bot_id, subject, due_at) VALUES ($1, 'Depois da consulta', now() + interval '3 days') RETURNING id, due_at", [botId]);
      const topic = (await pool.query<{ id: string }>(
        "INSERT INTO proactive_topics (bot_id, title, source, starts_at, ends_at, event_state, event_account_id, event_id) VALUES ($1, 'Viagem para Londrina', 'conversation', now() + interval '6 days', now() + interval '6 days 1 hour', 'created', 'ca_e2e', 'evt_e2e') RETURNING id", [botId])).rows[0]!.id;
      const steps = await pool.query<{ id: string; subject: string; due_at: Date }>(
        `INSERT INTO proactive_followups (bot_id, topic_id, subject, due_at) SELECT $1, $2, what, now() + days * interval '1 day'
           FROM (VALUES ('Preparar a mala, com a previsão do tempo', 4), ('Conferir documento, reserva e carona', 5), ('Lembrar da hora de sair', 6), ('Perguntar se chegou bem', 7)) AS s (what, days) RETURNING id, subject, due_at`, [botId, topic]);
      const { id, due_at: dueAt } = noted.rows[0]!;
      const insert = (role: string, kind: string, content: string, data: unknown) => pool.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, role, kind, status, step, content, data, created_at) SELECT id, $2, $3, 'done', CASE WHEN $2 = 'assistant' THEN 0 END, $4, $5, now() FROM conversations WHERE bot_id = $1 RETURNING id::text`,
        [botId, role, kind, content, JSON.stringify(data)]);
      const card = await insert('system', 'card', '', { type: 'follow_up_noted', followUpId: id, subject: 'Depois da consulta', dueAt: dueAt.toISOString(), status: 'pending' });
      await pool.query('UPDATE proactive_followups SET message_id = $2 WHERE id = $1', [id, card.rows[0]!.id]);
      const care = await insert('system', 'card', '', {
        type: 'topic_noted', topicId: topic, title: 'Viagem para Londrina', status: 'active', startsAt: new Date(Date.now() + 6 * 86_400_000).toISOString(), calendar: 'created', source: 'conversation',
        steps: steps.rows.map((step) => ({ id: step.id, what: step.subject, dueAt: step.due_at.toISOString(), status: 'pending' })),
      });
      await pool.query('UPDATE proactive_topics SET message_id = $2 WHERE id = $1', [topic, care.rows[0]!.id]);
      await insert('assistant', 'text', 'O Carlos pediu o contrato até amanhã. Quer que eu separe os pontos principais?', { proactive: { origin: 'E-mail de Carlos', email: true, model: 'anthropic/claude-haiku-5-5' } });
      const spoke = await insert('assistant', 'text', 'A Ana ainda espera a proposta. Conseguiu terminar?', { proactive: { origin: 'Proposta para a Ana', model: 'anthropic/claude-haiku-5-5' } });
      await pool.query(
        `INSERT INTO proactive_decisions (bot_id, message_id, source, outcome, reason, local_day, model, created_at, finished_at)
         VALUES ($1, $2, 'look', 'spoke', 'Pendência com a Ana', current_date, 'anthropic/claude-haiku-5-5', now(), now()),
                ($1, NULL, 'look', 'silent', 'Nada que precisasse de você', current_date, 'anthropic/claude-haiku-5-5', now(), now() - interval '3 hours')`,
        [botId, spoke.rows[0]!.id]);
      return { noted: true };
    },
    'POST /mark-all-read': async () => {
      const updated = await pool.query(
        `UPDATE conversations c SET read_through_message_id = GREATEST(c.read_through_message_id, last.id)
           FROM (SELECT conversation_id, max(id) AS id FROM messages GROUP BY conversation_id) last
          WHERE last.conversation_id = c.id`,
      );
      return { updated: updated.rowCount };
    },
    'POST /sandbox-health': async (query) => {
      const status = Number(query.get('status'));
      if (status !== 200 && status !== 503) throw new Error('status inválido');
      sandbox.healthStatus = status;
      return { healthStatus: status };
    },
    'GET /push-events': async (query) => {
      const botId = query.get('botId') ?? '';
      if (!UUID.test(botId)) throw new Error('botId inválido');
      const events = await pool.query(
        `SELECT id::text AS id, kind, status, drop_reason AS "dropReason" FROM push_events WHERE bot_id = $1 ORDER BY id`,
        [botId],
      );
      const read = await pool.query<{ readThrough: string | null }>(
        'SELECT read_through_message_id::text AS "readThrough" FROM conversations WHERE bot_id = $1',
        [botId],
      );
      return { events: events.rows, readThrough: read.rows[0]?.readThrough ?? null };
    },
  };
  await pool.query('UPDATE app_settings SET proactivity_enabled = false');
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const action = actions[`${req.method} ${url.pathname}`];
    if (!action) {
      res.writeHead(404).end();
      return;
    }
    action(url.searchParams).then(
      (body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body)),
      (error: unknown) => res.writeHead(500).end(String(error)),
    );
  });
  return new Promise((resolve) =>
    server.listen(E2E_PORTS.control, '127.0.0.1', () =>
      resolve({
        stop: async () => {
          server.close();
          await pool.end();
        },
      }),
    ),
  );
}

async function shutdown(code: number): Promise<never> {
  await Promise.all(children.map((child) => child.stop().catch(() => undefined)));
  await stopControl?.().catch(() => undefined);
  await stopSandbox?.().catch(() => undefined);
  await stopUpstreams?.().catch(() => undefined);
  await stopPostgres?.().catch(() => undefined);
  process.exit(code);
}

async function main(): Promise<void> {
  if (process.env.AION_E2E_SKIP_BUILD !== '1') buildE2eStack();
  const standalone = standaloneDir();

  const postgres = await startTestPostgres();
  stopPostgres = postgres.stop;
  const database = await createTestDatabase(postgres.adminUrl);
  // OpenCode Go, Composio, Parallel e FCM falsos: o comportamento depende do prefixo da chave (ou do token de push) digitada (ver fake-upstreams.ts).
  // Porta fixa: os specs de notificações leem as mensagens que o FCM falso recebeu.
  const upstreams = await startFakeUpstreams({ port: E2E_PORTS.fakes });
  stopUpstreams = upstreams.stop;
  // Sandbox do Python falso (phase 4, T8): endereço e token de TESTE vão à API (estado em Configurações) e ao worker (a ferramenta `run_python`).
  const sandbox = await startE2eSandbox();
  stopSandbox = sandbox.stop;

  const api = spawnNode(['dist/main.js'], {
    echoPrefix: verbose ? '[api] ' : undefined,
    cwd: `${ROOT}apps/api`,
    env: {
      NODE_ENV: 'production',
      PORT: String(E2E_PORTS.api),
      DATABASE_URL: database.url,
      AION_OWNER_EMAIL: E2E_OWNER.email,
      AION_OWNER_PASSWORD: E2E_OWNER.password,
      AION_MASTER_KEY: E2E_MASTER_KEY,
      AION_PUBLIC_ORIGIN: E2E_ORIGIN,
      // Banco descartável precisa do schema final: liga a permissão da migration destrutiva 0028 (remove `bots.mascot`). O padrão de produção continua `false`.
      AION_ALLOW_DESTRUCTIVE_MIGRATIONS: 'true',
      AION_OPENCODE_GO_BASE_URL: upstreams.opencodeGoBaseUrl,
      AION_ANTHROPIC_BASE_URL: upstreams.anthropicBaseUrl,
      AION_COMPOSIO_BASE_URL: upstreams.composioBaseUrl,
      // Pesquisa na web (phase 1, T8): a API só valida a chave opcional da Parallel falsa ao salvá-la.
      AION_PARALLEL_BASE_URL: upstreams.parallelBaseUrl,
      // Cofre (plano do cofre, passo 2): a consulta de senhas vazadas vai ao Have I Been Pwned falso, nunca ao real.
      AION_HIBP_BASE_URL: upstreams.hibpBaseUrl,
      // Web push (T10): a API só entrega ao navegador a configuração PÚBLICA do Firebase e a chave VAPID.
      AION_FCM_WEB_CONFIG: JSON.stringify(E2E_FIREBASE_WEB_CONFIG),
      AION_FCM_VAPID_KEY: E2E_VAPID_KEY,
      AION_SANDBOX_URL: sandbox.url,
      AION_SANDBOX_TOKEN: sandbox.token,
    },
  });
  // O worker executa os bots (T6). Só recebe o que precisa: banco, chave mestra e os destinos de saída (o provedor falso).
  const worker = spawnNode(['dist/main.js'], {
    echoPrefix: verbose ? '[worker] ' : undefined,
    cwd: `${ROOT}apps/worker`,
    env: {
      NODE_ENV: 'production',
      DATABASE_URL: database.url,
      AION_MASTER_KEY: E2E_MASTER_KEY,
      AION_OPENCODE_GO_BASE_URL: upstreams.opencodeGoBaseUrl,
      AION_ANTHROPIC_BASE_URL: upstreams.anthropicBaseUrl,
      AION_COMPOSIO_BASE_URL: upstreams.composioBaseUrl,
      AION_PARALLEL_BASE_URL: upstreams.parallelBaseUrl,
      // Web push (T10): conta de serviço de TESTE (chave RSA gerada agora, nunca gravada) e o FCM falso como destino.
      AION_FCM_SERVICE_ACCOUNT: JSON.stringify({
        project_id: E2E_FIREBASE_WEB_CONFIG.projectId,
        client_email: 'push@aion-e2e.iam.gserviceaccount.com',
        private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      }),
      AION_FCM_BASE_URL: upstreams.fcmBaseUrl,
      AION_FCM_TOKEN_URL: upstreams.fcmTokenUrl,
      AION_SANDBOX_URL: sandbox.url,
      AION_SANDBOX_TOKEN: sandbox.token,
    },
  });
  const web = spawnNode(['server.js'], {
    echoPrefix: verbose ? '[web] ' : undefined,
    cwd: standalone,
    env: {
      NODE_ENV: 'production',
      PORT: String(E2E_PORTS.web),
      HOSTNAME: '127.0.0.1',
      AION_API_INTERNAL_URL: `http://127.0.0.1:${E2E_PORTS.api}`,
      AION_PUBLIC_ORIGIN: E2E_ORIGIN,
    },
  });
  children.push(api, worker, web);
  void worker.exited.then((code) => {
    process.stderr.write(`[e2e-stack] worker encerrou (${code}):\n${worker.output()}\n`);
    return shutdown(1);
  });
  void api.exited.then((code) => {
    process.stderr.write(`[e2e-stack] api encerrou (${code}):\n${api.output()}\n`);
    return shutdown(1);
  });
  void web.exited.then((code) => {
    process.stderr.write(`[e2e-stack] web encerrou (${code}):\n${web.output()}\n`);
    return shutdown(1);
  });

  await api.waitForOutput(/api no ar/, 60_000);
  await worker.waitForOutput(/worker conectado à fila/, 60_000);
  await startProxy();
  stopControl = (await startControl(database.url, sandbox)).stop;
  await waitUntil(async () => (await fetch(`http://127.0.0.1:${E2E_PORTS.proxy}/login`)).ok, {
    description: 'a web responder em /login',
    timeoutMs: 60_000,
  });
  process.stdout.write(`E2E_STACK_READY ${E2E_ORIGIN}\n`);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
main().catch((error: unknown) => {
  process.stderr.write(`[e2e-stack] falha ao subir: ${String(error)}\n`);
  void shutdown(1);
});
