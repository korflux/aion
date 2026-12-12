// Serviço da conversa (F6, F7; T6): o que a API expõe sobre a conversa única de cada agente.
// Fonte única dessas regras; a API só traduz HTTP <-> chamadas daqui, e o trabalho pesado (chamar o modelo) é do motor de execução, no
// worker.
//
// Dono da conversa: todo método recebe o id do agente (a conversa única dele, linear: CONV-02); `conversationOf` resolve a conversa e o arquivamento.
//
// Decisões:
// - Enviar uma mensagem NÃO toca a linha do tempo: cria uma execução `queued` com o texto. A mensagem só vira linha de
//   `messages` quando o worker começa a execução (ver `RunEngine`). Por isso a fila de um bot é só a tabela `runs`, a
//   tela mostra a mensagem como "Na fila" a partir da execução, e a linha do tempo nunca intercala uma pergunta ainda
//   sem resposta no meio da resposta de outra.
// - O teto de 20 mensagens na fila e a criação da execução rodam sob trava do bot (`SELECT ... FOR UPDATE`): dois envios
//   simultâneos não furam o limite.
// - Enviar com execução ativa COMPLEMENTA (phase 4, CONV-03): a mensagem vira complemento pendente da execução, sob a trava DELA, e as
//   transições seguintes (absorção, promoção, devolução) moram em `complements.ts`.
// - O rate limit de 60 mensagens por minuto é o primeiro portão, antes de qualquer consulta (abuso custa o menos possível).
// - "Tentar novamente" cria uma NOVA execução sobre a mesma mensagem (não repete a bolha do dono), só para a última
//   execução da conversa e só se ela falhou: repetir uma falha antiga reexecutaria um pedido que já ficou para trás.
// - O estado que a tela precisa para começar (`snapshot`) é lido com o id do último evento ANTES das linhas: tudo o que
//   mudar depois volta pelo SSE, e como o SSE reenvia o estado atual da linha, a sobreposição é inofensiva.
import {
  CONVERSATION_PAGE_MAX_ITEMS,
  CONVERSATION_PAGE_ROUNDS,
  MESSAGES_PER_MINUTE,
  OPEN_RUN_STATUSES,
  type ConversationPage,
  type ConversationSnapshot,
  type DraftView,
  type ModelChoiceView,
  type RunView,
  type SendResult,
  type EffortLevel,
  type ContextState,
  type ContextMaintenanceRequest,
  contextMaintenanceRequestSchema,
  hasModelProvider,
} from '@aion/shared';
import { readContextState, readContextRevision } from './context-state';
import type { CredentialService } from '../credentials/service';
import { KeyedSlidingWindowLimiter, SlidingWindowLimiter } from '../credentials/rate-limit';
import { withTransaction, type Pool, type PoolClient, type Queryable } from '../db/pool';
import { DomainError } from '../errors';
import type { ModelService } from '../models/service';
import { consumeDraft, createComplement, readDraft, returnComplements } from './complements';
import { lastConversationEventId, readConversationUpdates, recordConversationEvent, type ConversationUpdate } from './events';
import { resolveModelChoice } from './model-choice';
import { queueContextMaintenance, queueRun, summarizeBlocker } from './run-queue';
import { MESSAGE_COLUMNS, RUN_COLUMNS, readMessageViews, readRunViews, type MessageRow, type RunRow } from './views';

export interface ConversationServiceOptions {
  pool: Pool;
  credentials: Pick<CredentialService, 'overview'>;
  models: Pick<ModelService, 'validateSelection'>;
  /** Relógio injetável: os testes fixam o tempo (datas e limite de taxa). */
  now?: () => Date;
}

interface ConversationRow {
  id: string;
  bot_id: string;
  archived_at: Date | null;
}

/** Desfecho vigente: o status e o cartão mais recente são relidos juntos, sem reutilizar limites antigos da mesma execução. */
async function readCurrentRunLimit(db: Queryable, conversationId: string, runId: string) {
  const result = await db.query<{ status: string; limit: string | null; limit_message_id: string | null }>(
    `SELECT r.status, (SELECT m.id::text FROM messages m WHERE m.run_id=r.id AND m.kind='card' AND m.data->>'type'='run_limit' AND coalesce(m.data->'continuation'->>'automatic','false') <> 'true' ORDER BY m.id DESC LIMIT 1) AS limit_message_id, (SELECT m.data->>'limit' FROM messages m WHERE m.run_id=r.id AND m.kind='card'
      AND m.data->>'type'='run_limit' AND coalesce(m.data->'continuation'->>'automatic','false') <> 'true' ORDER BY m.id DESC LIMIT 1) AS limit
     FROM runs r WHERE r.id=$1 AND r.conversation_id=$2`, [runId, conversationId],
  );
  return result.rows[0];
}

export class ConversationService {
  /** Reutiliza limite por sessão; replay confirmado não consome nova tentativa. */
  private readonly maintenanceLimiter:KeyedSlidingWindowLimiter;
  private readonly pool: Pool;
  private readonly credentials: Pick<CredentialService, 'overview'>;
  private readonly models: Pick<ModelService, 'validateSelection'>;
  private readonly now: () => Date;
  private readonly sendLimiter: SlidingWindowLimiter;
  /** Cancelar complemento, usar o rascunho devolvido e continuar após o limite: 60 por minuto (spec, por conversa), na mesma janela. */
  private readonly controlLimiter: KeyedSlidingWindowLimiter;

  constructor({ pool, credentials, models, now = () => new Date() }: ConversationServiceOptions) {
    this.pool = pool;
    this.credentials = credentials;
    this.models = models;
    this.now = now;
    this.maintenanceLimiter=new KeyedSlidingWindowLimiter({max:5,windowMs:60000,now});
    this.sendLimiter = new SlidingWindowLimiter({ max: MESSAGES_PER_MINUTE, windowMs: 60_000, now });
    this.controlLimiter = new KeyedSlidingWindowLimiter({ max: MESSAGES_PER_MINUTE, windowMs: 60_000, now });
  }

  /** Conta controles antes do banco; normaliza o UUID como o PostgreSQL, para maiúsculas não abrirem outra janela. */
  private consumeControl(botId: string): void {
    this.controlLimiter.consume(`bot:${botId.toLowerCase()}`);
  }

  /** Resolve a conversa do agente. Lança BOT_NOT_FOUND. */
  private async conversationOf(db: Pool | PoolClient, botId: string): Promise<ConversationRow> {
    const found = await db.query<ConversationRow>(
      'SELECT c.id, c.bot_id, b.archived_at FROM conversations c JOIN bots b ON b.id = c.bot_id WHERE c.bot_id = $1',
      [botId],
    );
    const row = found.rows[0];
    if (!row) throw new DomainError('BOT_NOT_FOUND');
    return row;
  }

  // ---------------------------------------------------------------------------------------------
  // Leitura
  // ---------------------------------------------------------------------------------------------

  /**
   * Uma página da linha do tempo, da mais antiga para a mais nova, medida em RODADAS (as mesmas do contexto do modelo, ver `loadContextRows`):
   * uma rodada começa numa linha `opens_round` (mensagem do dono ou cartão que inicia uma execução) e vai até a linha anterior à próxima
   * abertura, então leva junto tudo o que o bot fez em resposta. A página são as `rounds` últimas rodadas anteriores a `before` (o id da
   * mensagem mais antiga que a tela já tem; sem ele, as mais recentes) e começa sempre na abertura de uma rodada: o `before` seguinte (a
   * primeira linha desta página) cai na fronteira e a próxima página traz rodadas inteiras. Linhas descartadas não contam. Sem `rounds`
   * aberturas antes de `before`, a página vai até o começo da conversa (inclusive linhas anteriores à primeira abertura, como um aviso).
   *
   * ponytail: o teto de itens corta no meio da rodada mais antiga quando as rodadas pedidas passam dele (o `before` seguinte retoma dali e a
   * página seguinte completa a rodada cortada), trocar por cortar só em fronteira de rodada se esse corte no meio confundir a leitura.
   */
  private async readPage(conversation: ConversationRow, before: string | undefined, rounds: number): Promise<ConversationPage> {
    const conversationId = conversation.id;
    const cap = CONVERSATION_PAGE_MAX_ITEMS;
    const found = await this.pool.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages
       WHERE conversation_id = $1 AND status <> 'discarded' AND ($2::bigint IS NULL OR id < $2::bigint)
         AND id >= (SELECT CASE WHEN count(*) < $3 THEN 0 ELSE min(id) END FROM (
              SELECT id FROM messages
              WHERE conversation_id = $1 AND opens_round AND status <> 'discarded' AND ($2::bigint IS NULL OR id < $2::bigint)
              ORDER BY id DESC LIMIT $3
            ) window_rounds)
       ORDER BY id DESC LIMIT $4`,
      [conversationId, before ?? null, rounds, cap + 1],
    );
    const items = found.rows.slice(0, cap).reverse();
    const oldest = items[0];
    // Mais para trás: o teto cortou a página, ou há linha visível anterior à primeira devolvida (a janela terminou na abertura de uma rodada).
    const hasMore = found.rows.length > cap || (oldest !== undefined && (await this.hasVisibleBefore(conversationId, oldest.id)));
    return { items: await readMessageViews(this.pool, items), hasMore };
  }

  /** Existe alguma linha visível (não descartada) da conversa anterior a `messageId`? Responde o `hasMore` de uma página que terminou na fronteira de uma rodada. */
  private async hasVisibleBefore(conversationId: string, messageId: string): Promise<boolean> {
    const found = await this.pool.query<{ older: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM messages WHERE conversation_id = $1 AND status <> 'discarded' AND id < $2::bigint) AS older",
      [conversationId, messageId],
    );
    return found.rows[0]?.older === true;
  }

  /**
   * Estado inicial da tela: a última página (as últimas rodadas), as execuções abertas (a ativa com os complementos pendentes), o rascunho
   * devolvido ainda não entregue, o modelo em uso e o ponto de retomada do SSE.
   */
  async snapshot(botId: string): Promise<ConversationSnapshot> {
    const conversation = await this.conversationOf(this.pool, botId);
    // O id do último evento vem ANTES das linhas (ver o cabeçalho): o que mudar depois é completado pelo SSE.
    const lastEventId = await lastConversationEventId(this.pool, conversation.id);
    const [page, runs, model, overview, draft] = await Promise.all([
      this.readPage(conversation, undefined, CONVERSATION_PAGE_ROUNDS),
      this.pool.query<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM runs WHERE conversation_id = $1 AND status = ANY($2::text[]) ORDER BY id`,
        [conversation.id, OPEN_RUN_STATUSES],
      ),
      resolveModelChoice(this.pool, conversation.id),
      this.credentials.overview(),
      readDraft(this.pool, conversation.id, this.now()),
    ]);
    return {
      context: await readContextState(this.pool, conversation.id),
      items: page.items,
      hasMore: page.hasMore,
      runs: await readRunViews(this.pool, runs.rows),
      lastEventId,
      model,
      providerConfigured: hasModelProvider(overview),
      draft,
    };
  }

  /** As `rounds` rodadas anteriores a `before` (rolagem para cima e busca do trecho de um link "ver na conversa"). */
  async page(botId: string, before: string | undefined, rounds = CONVERSATION_PAGE_ROUNDS): Promise<ConversationPage> {
    return this.readPage(await this.conversationOf(this.pool, botId), before, rounds);
  }

  /** Id da conversa do agente, para o SSE consultar atualizações sem resolver o dono a cada leitura. */
  async conversationIdOf(botId: string): Promise<string> {
    return (await this.conversationOf(this.pool, botId)).id;
  }

  /** Id do último evento da conversa: o SSE sem ponto de retomada começa daqui (só o que for novo). */
  latestEventId(conversationId: string): Promise<string> {
    return lastConversationEventId(this.pool, conversationId);
  }

  /** Atualizações da conversa posteriores ao evento `afterId` (base do SSE). */
  updatesSince(conversationId: string, afterId: string): Promise<{ updates: ConversationUpdate[]; cursor: string }> {
    return readConversationUpdates(this.pool, conversationId, afterId, this.now());
  }

  // ---------------------------------------------------------------------------------------------
  // Comandos
  // ---------------------------------------------------------------------------------------------

  /**
   * Envia uma mensagem do dono (CONV-03): com uma execução ativa (rodando ou aguardando aprovação, sem parada pedida) ela vira COMPLEMENTO
   * pendente dessa execução, que o executor lê na próxima fronteira entre etapas sem interromper nada; sem execução ativa, entra na fila como
   * sempre. Rotinas não passam por aqui (continuam sempre na fila). O rate limit é o mesmo nos dois casos (somado). Lança RATE_LIMITED,
   * BOT_NOT_FOUND, BOT_ARCHIVED, PROVIDER_NOT_CONFIGURED, MODEL_UNAVAILABLE (sem modelo para usar, ou fora da lista do
   * provedor), QUEUE_FULL, COMPLEMENT_LIMIT_REACHED, ATTACHMENT_LIMIT_REACHED, ATTACHMENT_NOT_FOUND (arquivo alheio, repetido, removido ou já
   * ligado) e MODEL_NO_IMAGE_SUPPORT.
   */
  /** Consulta autorizada sem inferência, sessão nova, conteúdo ou alteração de preferências. */
  async contextState(botId: string): Promise<ContextState> {
    return readContextState(this.pool, (await this.conversationOf(this.pool, botId)).id);
  }

  /** Intenção idempotente e imediata: só entra na fila quando a conversa está ociosa sob o lock do dono. */
  async maintainContext(botId: string, raw: ContextMaintenanceRequest, sessionId: string): Promise<ContextState> {
    const input = contextMaintenanceRequestSchema.parse(raw);
    const conversation = await this.conversationOf(this.pool, botId);
    if (conversation.archived_at !== null) throw new DomainError('BOT_ARCHIVED');
    await withTransaction(this.pool, async (tx) => {
      // Mesmo lock curto da fila, antes de conferir ocupação; o executor permanece fora da transação.
      const locked = await tx.query('SELECT id FROM bots WHERE id=$1 FOR UPDATE', [conversation.bot_id]);
      if (!locked.rowCount) throw new DomainError('BOT_NOT_FOUND');
      const existing = (await tx.query<{ conversation_id: string; mode: string; expected_revision: string; session_id: string | null }>('SELECT conversation_id,mode,expected_revision::text,session_id FROM context_maintenance WHERE request_id=$1', [input.requestId])).rows[0];
      if (existing) {
        // Só o pedido do DONO (com sessão) pode ser repetido por aqui. O requestId de uma manutenção fria (sem sessão, derivado da conversa e da revisão, `coldRequestId`) não é de nenhum clique:
        // reusá-lo é conflito, nunca "replay", e nunca devolve nem toca a operação do worker (a inserção abaixo esbarraria na chave primária, então a recusa tem de vir antes).
        if (existing.session_id === null || existing.conversation_id !== conversation.id || existing.mode !== input.mode || Number(existing.expected_revision) !== input.expectedRevision) throw new DomainError('CONTEXT_CONFLICT');
        return;
      }
      this.maintenanceLimiter.consume(sessionId);
      if ((await tx.query("SELECT 1 FROM runs WHERE conversation_id=$1 AND status IN ('queued','running','waiting_approval') LIMIT 1", [conversation.id])).rowCount) throw new DomainError('CONTEXT_BUSY');
      if (await readContextRevision(tx, conversation.id) !== input.expectedRevision) throw new DomainError('CONTEXT_CONFLICT');
      // "Compactar agora" é uma chamada paga ao modelo (o schema só admite `summarize`): exige o modelo com perfil validado e a chave do provedor (a mesma regra da compactação fria).
      const blocker = await summarizeBlocker(tx, conversation.id);
      if (blocker !== null) throw new DomainError(blocker);
      // A inserção, o recibo e a auditoria são os da compactação fria também (`queueContextMaintenance`): aqui com a sessão do dono que clicou.
      await queueContextMaintenance(tx, { botId: conversation.bot_id, conversationId: conversation.id, requestId: input.requestId, mode: input.mode, expectedRevision: input.expectedRevision, sessionId, at: this.now() });
    });
    return readContextState(this.pool, conversation.id);
  }

  /**
   * Cancelar só marca a operação autorizada; lease controla o commit e nenhuma mensagem/rodada é gerada. Só acha operação PEDIDA PELO DONO (com sessão): a manutenção fria é do worker,
   * o dono nem a vê (`readContextState`), e o id dela é derivado da conversa e da revisão, então cancelá-la por aqui responde `NOT_FOUND` como a de qualquer id desconhecido.
   */
  async cancelContextMaintenance(botId: string, requestId: string): Promise<ContextState> {
    const conversation = await this.conversationOf(this.pool, botId), at = this.now();
    await withTransaction(this.pool, async (tx) => {
      const operation = (await tx.query<{ run_id: string; status: string }>('SELECT m.run_id::text,r.status FROM context_maintenance m JOIN runs r ON r.id=m.run_id WHERE m.request_id=$1 AND m.conversation_id=$2 AND m.session_id IS NOT NULL FOR UPDATE OF r', [requestId, conversation.id])).rows[0];
      if (!operation) throw new DomainError('NOT_FOUND');
      if (operation.status === 'queued') {
        await tx.query("UPDATE runs SET status='interrupted',stop_requested_at=$2,finished_at=$2 WHERE id=$1", [operation.run_id,at]);
        await tx.query("UPDATE context_maintenance SET outcome='cancelled' WHERE request_id=$1", [requestId]);
      } else if (operation.status === 'running') await tx.query('UPDATE runs SET stop_requested_at=coalesce(stop_requested_at,$2) WHERE id=$1', [operation.run_id,at]);
      await recordConversationEvent(tx, conversation.id, 'context', '0',at);
    });
    return readContextState(this.pool,conversation.id);
  }

  async send(botId: string, content: string, attachmentIds: readonly string[] = []): Promise<SendResult> {
    this.sendLimiter.consume();
    const conversation = await this.conversationOf(this.pool, botId);
    if (conversation.archived_at !== null) throw new DomainError('BOT_ARCHIVED');
    if (!hasModelProvider(await this.credentials.overview())) throw new DomainError('PROVIDER_NOT_CONFIGURED');
    const choice = await resolveModelChoice(this.pool, conversation.id);
    if (choice.model === null) throw new DomainError('MODEL_UNAVAILABLE');
    // O effort é conferido contra os níveis gravados na hora de executar (um "testar novamente" pode mudá-los depois).
    await this.models.validateSelection(choice.model, null);
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      // A execução ativa é travada ANTES de qualquer outra coisa (ordem de trava em `complements.ts`). Se ela estiver no desfecho, esta leitura
      // espera e, terminada a execução, não a encontra mais: a mensagem segue para a fila, depois da execução promovida (se houve).
      const active = await tx.query<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM runs WHERE conversation_id = $1 AND status IN ('running', 'waiting_approval') AND stop_requested_at IS NULL AND context_operation_id IS NULL FOR UPDATE`,
        [conversation.id],
      );
      const run = active.rows[0];
      if (run) return { kind: 'complement' as const, ...(await createComplement(tx, run, content, attachmentIds, at)) };
      return { kind: 'run' as const, ...(await this.enqueueIn(tx, conversation, content, null, attachmentIds, at)) };
    });
  }

  /**
   * Cria a execução na fila sob a trava do agente (ver `queueRun`), dentro da transação dada. `triggerMessageId` só existe na repetição de uma
   * execução que falhou.
   */
  private async enqueueIn(tx: PoolClient, conversation: ConversationRow, input: string, triggerMessageId: string | null, attachmentIds: readonly string[], at: Date): Promise<RunView> {
    const run = await queueRun(tx, { botId: conversation.bot_id, conversationId: conversation.id, input, triggerMessageId, attachmentIds, at, enforceLimit: true });
    return (await readRunViews(tx, [run]))[0]!;
  }

  /**
   * Pede a parada da execução ativa da conversa. A parada é assíncrona: o worker lê o pedido no próximo batimento, interrompe o
   * streaming e grava o cartão. Lança RUN_NOT_ACTIVE se a conversa não tem execução ativa (já terminou, ou só há fila). Com `runId`, a
   * parada só vale se for ESSA a execução ativa: quem mostra uma lista (Atividades) pode estar desatualizado, e sem a trava um
   * clique numa execução que acabou pararia a seguinte, que não é a que o dono viu. Os complementos ainda não lidos voltam, na mesma
   * transação, como rascunho devolvido (Suposição 18): com a parada pedida, a execução nunca mais os absorve.
   * A compactação fria (manutenção de contexto SEM sessão do dono, `context_maintenance.session_id IS NULL`, migration 0048) fica fora da parada, com ou sem `runId`: o dono nem a vê
   * (`readContextState`, `context-state.ts`), então não há gesto dele que a justifique, e pará-la descartaria um resumo já pago e ainda não gravado (spec da phase 11, decisão 20: o resumo pago
   * nunca é descartado). Com ela como única execução ativa a resposta é `RUN_NOT_ACTIVE`, como para qualquer conversa sem execução do dono; a mensagem do dono espera na fila FIFO.
   * A manutenção pedida pelo dono ("Compactar agora", com sessão) segue como era: o cancelar próprio dela é `cancelContextMaintenance`.
   */
  async stop(botId: string, runId?: string): Promise<RunView> {
    const at = this.now();
    const conversation = await this.conversationOf(this.pool, botId);
    return withTransaction(this.pool, async (tx) => {
      const updated = await tx.query<RunRow>(
        `UPDATE runs SET stop_requested_at = coalesce(stop_requested_at, $2)
         WHERE conversation_id = $1 AND status IN ('running', 'waiting_approval') AND ($3::bigint IS NULL OR id = $3::bigint)
           AND NOT EXISTS (SELECT 1 FROM context_maintenance m WHERE m.run_id = runs.id AND m.session_id IS NULL)
         RETURNING ${RUN_COLUMNS}`,
        [conversation.id, at, runId ?? null],
      );
      const row = updated.rows[0];
      if (!row) throw new DomainError('RUN_NOT_ACTIVE');
      await returnComplements(tx, row, at);
      await recordConversationEvent(tx, conversation.id, 'run', row.id, at);
      return (await readRunViews(tx, [row]))[0]!;
    });
  }

  /**
   * "Cancelar" de um complemento pendente (F5 passo 4): ele sai da execução e volta como rascunho devolvido, com texto e anexos. Trava a
   * execução antes do complemento (mesma ordem da absorção), então cancelar e absorver nunca valem os dois. Lança RATE_LIMITED e
   * COMPLEMENT_NOT_FOUND (alheio à conversa, já lido, promovido ou cancelado). Devolve o rascunho como ficou.
   */
  async cancelComplement(botId: string, complementId: string): Promise<DraftView> {
    this.consumeControl(botId);
    const at = this.now();
    const conversation = await this.conversationOf(this.pool, botId);
    return withTransaction(this.pool, async (tx) => {
      const owner = await tx.query<RunRow>(
        `SELECT ${RUN_COLUMNS} FROM runs WHERE id = (SELECT run_id FROM complements WHERE id = $1 AND conversation_id = $2 AND state = 'pending') FOR UPDATE`,
        [complementId, conversation.id],
      );
      const run = owner.rows[0];
      const draftId = run ? await returnComplements(tx, run, at, complementId) : null;
      if (draftId === null) throw new DomainError('COMPLEMENT_NOT_FOUND');
      return (await readDraft(tx, conversation.id, at)) as DraftView;
    });
  }

  /**
   * Entrega o rascunho devolvido a quem pediu (o composer vazio, ou "Usar" na linha do rascunho): devolve texto e anexos e o apaga, então o
   * outro aparelho recebe DRAFT_NOT_FOUND. "Descartar" usa o mesmo caminho e solta os anexos pelo descarte normal. Lança RATE_LIMITED e
   * DRAFT_NOT_FOUND (alheio, já entregue ou vencido).
   */
  async consumeDraft(botId: string, draftId: string): Promise<DraftView> {
    this.consumeControl(botId);
    const at = this.now();
    const conversation = await this.conversationOf(this.pool, botId);
    return withTransaction(this.pool, (tx) => consumeDraft(tx, conversation.id, draftId, at));
  }

  /** Repete uma execução que falhou (cartão de falha, "Tentar novamente"). Lança RUN_NOT_RETRYABLE, BOT_ARCHIVED, QUEUE_FULL. */
  async retry(botId: string, runId: string): Promise<RunView> {
    const conversation = await this.conversationOf(this.pool, botId);
    if (conversation.archived_at !== null) throw new DomainError('BOT_ARCHIVED');
    const found = await this.pool.query<RunRow & { newer: boolean }>(
      `SELECT ${RUN_COLUMNS}, EXISTS (SELECT 1 FROM runs n WHERE n.conversation_id = r.conversation_id AND n.id > r.id) AS newer
       FROM runs r WHERE r.id = $1 AND r.conversation_id = $2`,
      [runId, conversation.id],
    );
    const run = found.rows[0];
    // Uma execução de rotina falha dentro do próprio cartão da rotina; a próxima é a do próximo horário (ou "Executar agora").
    if (!run || run.status !== 'failed' || run.newer || run.trigger_message_id === null || run.routine_name !== null) throw new DomainError('RUN_NOT_RETRYABLE');
    const at = this.now();
    return withTransaction(this.pool, (tx) => this.enqueueIn(tx, conversation, run.input, run.trigger_message_id, [], at));
  }

  /** Ação explícita sem fallback para retry/regenerate; confirma o cartão de limite que originou o gesto. */
  async continueRun(botId: string, runId: string, limitMessageId: string): Promise<RunView> {
    return this.continueOutputLimited(botId, await this.conversationOf(this.pool, botId), runId, limitMessageId);
  }

  /** Retoma somente limite de saída, na mesma execução e com o contexto/checkpoints já persistidos; nunca cria outra ocorrência/versão. */
  private async continueOutputLimited(botId: string, conversation: ConversationRow, runId: string, limitMessageId: string): Promise<RunView> {
    this.consumeControl(botId);
    await this.assertCanRun(conversation.id);
    const preliminary = await this.pool.query<{ routine_id: string | null }>('SELECT routine_id FROM runs WHERE id = $1 AND conversation_id = $2', [runId, conversation.id]);
    const routineId = preliminary.rows[0]?.routine_id;
    const at = this.now();
    return withTransaction(this.pool, async (tx) => {
      // Mesma ordem do agendador/arquivamento: rotina, dono da fila, execução. Pausa não impede a continuação explícita; exclusão impede.
      if (routineId && !(await tx.query('SELECT id FROM routines WHERE id = $1 FOR UPDATE', [routineId])).rowCount) throw new DomainError('RUN_NOT_RETRYABLE');
      const bot = await tx.query<{ archived_at: Date | null }>('SELECT archived_at FROM bots WHERE id = $1 FOR UPDATE', [conversation.bot_id]);
      if (!bot.rowCount) throw new DomainError('BOT_NOT_FOUND');
      if (bot.rows[0]!.archived_at !== null) throw new DomainError('BOT_ARCHIVED');
      const found = await tx.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = $1 AND conversation_id = $2 FOR UPDATE`, [runId, conversation.id]);
      const run = found.rows[0];
      if (!run || run.status !== 'limit_reached' || run.trigger_message_id === null || run.routine_id !== (routineId ?? null) || run.routine_name !== null && run.routine_id === null) throw new DomainError('RUN_NOT_RETRYABLE');
      const blocked = await tx.query("SELECT 1 FROM runs WHERE conversation_id = $1 AND (id > $2 OR status = ANY($3::text[])) LIMIT 1", [conversation.id, runId, OPEN_RUN_STATUSES]);
      if (blocked.rowCount) throw new DomainError('RUN_NOT_RETRYABLE');
      const outcome = await readCurrentRunLimit(tx, conversation.id, runId);
      if (outcome?.status !== 'limit_reached' || outcome.limit !== 'tokens' || outcome.limit_message_id !== limitMessageId) throw new DomainError('RUN_NOT_RETRYABLE');
      await tx.query("UPDATE messages SET data=data || '{\"continuedManually\":true}'::jsonb WHERE id=$1 AND run_id=$2", [limitMessageId, runId]);
      // Não zera budgets, mensagem de gatilho, chamadas concluídas ou metadados da rodada; dois cliques só podem reabrir uma vez.
      const updated = await tx.query<RunRow>(`UPDATE runs SET status = 'queued', finished_at = NULL, failure_code = NULL, stop_requested_at = NULL, lease_until = NULL, lease_owner = NULL WHERE id = $1 RETURNING ${RUN_COLUMNS}`, [runId]);
      await recordConversationEvent(tx, conversation.id, 'run', runId, at);
      return (await readRunViews(tx, [updated.rows[0]!]))[0]!;
    });
  }

  /** O que a continuação confere antes da transação, como o envio: provedor configurado e modelo disponível (MODEL_UNAVAILABLE). */
  private async assertCanRun(conversationId: string): Promise<void> {
    if (!hasModelProvider(await this.credentials.overview())) throw new DomainError('PROVIDER_NOT_CONFIGURED');
    const choice = await resolveModelChoice(this.pool, conversationId);
    if (choice.model === null) throw new DomainError('MODEL_UNAVAILABLE');
    await this.models.validateSelection(choice.model, null);
  }

  /**
   * Grava a preferência de modelo e effort da conversa (troca no composer): vale até nova troca e não altera o padrão do
   * bot. Lança MODEL_UNAVAILABLE ou VALIDATION_FAILED (effort fora dos níveis do modelo). Devolve a escolha resolvida.
   */
  async setPreference(botId: string, model: string, effort: EffortLevel | null): Promise<ModelChoiceView> {
    const conversation = await this.conversationOf(this.pool, botId);
    await this.models.validateSelection(model, effort);
    await this.pool.query('UPDATE conversations SET preferred_model = $2, preferred_effort = $3 WHERE id = $1', [conversation.id, model, effort]);
    return resolveModelChoice(this.pool, conversation.id);
  }

}
