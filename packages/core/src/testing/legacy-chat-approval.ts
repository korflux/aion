// Semeador do estado que o antigo Chat geral deixa no banco (removido no passo 8 do plano de agentes; as tabelas e as linhas ficam até a migration destrutiva C4), compartilhado pelos testes
// do núcleo, da API e pelo controle da pilha do E2E (import de `@aion/core/testing`).
//
// Por que existe: nenhum código cria mais uma sessão sem bot, mas as que o banco de produção guarda continuam lá, e os testes que provam que o servidor as ignora (o motor não as reivindica,
// Atividades e "Aguardando você" não as listam, o push as descarta, a resposta à aprovação é recusada) e o rollback das migrations precisam do banco nesse estado exato. Esta é a fonte única
// da forma dessas linhas: uma mudança no esquema de `conversations`, `runs`, `messages` ou `approvals` se corrige aqui, uma vez, e não em cada teste.
//
// `createLegacyChatSession` grava a conversa sem bot como o antigo serviço a criava. `seedLegacyChatApproval` deixa nela a pendência de ação do conector como a phase 12 a deixava: execução em
// `waiting_approval` (com `tool_calls = 1`), a mensagem do dono que abriu a rodada (encadeada à rodada anterior por `parent_run_id`), a atividade "aguardando" da chamada pela "porta"
// `composio_execute_action`, a ação "vista" e o pedido com o cartão (as mesmas colunas e o mesmo cartão de `ApprovalService.createPending`, que hoje só aceita pedido de agente). Tudo numa
// transação: a sessão nunca fica com a execução sem o pedido.
import { APPROVAL_TTL_MS } from '@aion/shared';
import { summarizeArguments } from '../approvals/summary';
import { withTransaction, type Pool } from '../db/pool';
import { enqueuePushEvent } from '../push/outbox';

export interface SeedLegacyChatApprovalInput {
  pool: Pool;
  /** Sessão antiga do Chat geral (conversa sem bot, `createLegacyChatSession`) onde a pendência nasce. */
  sessionId: string;
  /** Texto da mensagem do dono que abriu a rodada (vira `runs.input`). Padrão: um pedido de e-mail com o marcador `[gmail]` do modelo falso. */
  input?: string;
  /**
   * Grava a proveniência da atividade (`evidence_provenance`) vazia e válida. Sem ela (o padrão), o conteúdo da atividade sai do pedido ao modelo, e a recusa de A7 é uma das saídas que o
   * modelo lê mesmo assim; com ela, a atividade volta ao pedido como a de qualquer ferramenta com proveniência conhecida.
   */
  withProvenance?: boolean;
  /** Enfileira o aviso push `approval_pending` na mesma transação, como a pausa do executor (`pauseForApproval`); só tem efeito com dispositivo registrado. */
  queuePush?: boolean;
}

/** Ação do conector (Gmail) que a pendência semeada pede: fixa, porque o que os testes provam não depende de qual ação pediu. */
const SEEDED_CALL = {
  id: 'call_antiga',
  name: 'GMAIL_SEND_EMAIL',
  arguments: JSON.stringify({ to: 'dono@example.com', subject: 'Relatório', body: 'Olá, segue o relatório.' }),
  via: 'composio_execute_action',
};
const SEEDED_ACTION = { slug: 'GMAIL_SEND_EMAIL', label: 'Send Email · Gmail', appSlug: 'gmail', appName: 'Gmail' };

/** Grava uma sessão do antigo Chat geral (conversa sem bot), como o serviço removido a criava, e devolve o id da conversa. */
export async function createLegacyChatSession(pool: Pool): Promise<string> {
  return (await pool.query<{ id: string }>('INSERT INTO conversations (created_at) VALUES (now()) RETURNING id')).rows[0]!.id;
}

/** Deixa a aprovação pendente antiga na sessão e devolve a execução (já em `waiting_approval`) e o id do pedido. */
export async function seedLegacyChatApproval({
  pool,
  sessionId,
  input = '[gmail] envie o relatório',
  withProvenance = false,
  queuePush = false,
}: SeedLegacyChatApprovalInput): Promise<{ runId: string; approvalId: string }> {
  return withTransaction(pool, async (tx) => {
    const id = async (sql: string, params: unknown[]): Promise<string> => (await tx.query<{ id: string }>(sql, params)).rows[0]!.id;
    // A rodada anterior da sessão, se houver, é o pai da nova mensagem, como o motor encadeia.
    const parent = (await tx.query<{ id: string }>('SELECT id::text AS id FROM runs WHERE conversation_id = $1 ORDER BY id DESC LIMIT 1', [sessionId])).rows[0]?.id ?? null;
    const runId = await id("INSERT INTO runs (conversation_id, status, input, created_at, started_at) VALUES ($1, 'waiting_approval', $2, now(), now()) RETURNING id::text AS id", [sessionId, input]);
    const opener = await id(
      "INSERT INTO messages (conversation_id, run_id, role, kind, status, opens_round, content, parent_run_id, created_at) VALUES ($1, $2, 'user', 'text', 'done', true, $3, $4, now()) RETURNING id::text AS id",
      [sessionId, runId, input, parent],
    );
    await tx.query('UPDATE runs SET trigger_message_id = $2, tool_calls = 1 WHERE id = $1', [runId, opener]);
    const data = {
      callId: SEEDED_CALL.id,
      tool: SEEDED_CALL.name,
      label: SEEDED_ACTION.label,
      arguments: SEEDED_CALL.arguments,
      detail: null,
      via: SEEDED_CALL.via,
      external: true,
      awaitingApproval: true,
    };
    const provenance = withProvenance ? JSON.stringify({ attachments: [], tables: [], docs: [] }) : null;
    const activityId = await id(
      "INSERT INTO messages (conversation_id, run_id, role, kind, status, step, data, created_at, tool_arguments, evidence_provenance) VALUES ($1, $2, 'assistant', 'activity', 'running', 1, $3, now(), $4, $5::jsonb) RETURNING id::text AS id",
      [sessionId, runId, JSON.stringify(data), SEEDED_CALL.arguments, provenance],
    );
    // A ação "vista" que o pedido referencia, como `ApprovalService.resolve` a registra.
    await tx.query(
      'INSERT INTO approval_actions (slug, app_slug, app_name, label, first_seen_at, last_seen_at) VALUES ($1, $2, $3, $4, now(), now()) ON CONFLICT (slug) DO NOTHING',
      [SEEDED_ACTION.slug, SEEDED_ACTION.appSlug, SEEDED_ACTION.appName, SEEDED_ACTION.label],
    );
    const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
    const approvalId = await id(
      `INSERT INTO approvals (run_id, bot_id, conversation_id, action_slug, step, activity_id, call, remaining, created_at, expires_at)
       VALUES ($1, NULL, $2, $3, 1, $4, $5, '[]', now(), $6) RETURNING id::text AS id`,
      [runId, sessionId, SEEDED_ACTION.slug, activityId, JSON.stringify(SEEDED_CALL), expiresAt],
    );
    const card = { type: 'approval', approvalId, status: 'pending', decision: null, action: SEEDED_ACTION.slug, actionLabel: SEEDED_ACTION.label, appName: SEEDED_ACTION.appName, ...summarizeArguments(SEEDED_CALL.arguments), expiresAt: expiresAt.toISOString() };
    const cardId = await id("INSERT INTO messages (conversation_id, run_id, role, kind, status, content, data, created_at) VALUES ($1, $2, 'system', 'card', 'done', '', $3, now()) RETURNING id::text AS id", [sessionId, runId, JSON.stringify(card)]);
    await tx.query('UPDATE approvals SET card_id = $2 WHERE id = $1', [approvalId, cardId]);
    if (queuePush) await enqueuePushEvent(tx, 'approval_pending', runId, new Date());
    return { runId, approvalId };
  });
}
