// Conteúdo do aviso (phase 16, passo 4; NOTIF-02, SEC-07): o título e o corpo em texto puro que a conferência do service worker devolve para um evento VÁLIDO de uma origem
// com "Mostrar conteúdo" ligado. É a ÚNICA peça que lê texto da conversa para o aviso, e o texto só sai pela resposta da conferência (`PushService.checkEvents`): o
// despachante nunca chama este módulo, então nada disso vai ao FCM, e nada aqui escreve em log ou auditoria.
//
// O que cada tipo mostra (protótipo `16-notificacoes-ui.html`), sempre cortado em `PUSH_CONTENT_MAX` caracteres, em palavra, com reticências:
//   run_completed     "<agente>" (numa rotina, "<agente> · <tarefa>") e o começo da resposta em texto puro (`replyExcerpt`)
//   run_failed        "<agente> não conseguiu terminar" (numa rotina, "<agente> · <tarefa> falhou") e o motivo seguro: o texto público do código de erro, ou o limite
//   approval_pending  "<agente> precisa da sua aprovação" e "<ação>, na conta <conta>", mais o id da aprovação (que habilita Aprovar e Recusar)
//   approval_expired  "O pedido de <agente> expirou" e a mesma ação
// Junto vão a cor do agente (a Faísca do aviso) e a hora do acontecimento. Quando o corpo não se monta (mensagem apagada, cartão ilegível), ele volta ao tipo do evento
// (`PUSH_EVENT_LABELS`); quando nem o bot existe mais, nada é devolvido e o aparelho mostra o aviso genérico.
//
// Fontes de verdade: o texto da resposta é `messages.content`; o cartão (aprovação, falha, limite, rotina) é `messages.data`, o mesmo que a conversa mostra, validado pelo schema
// dos cartões; a aprovação pendente é a tabela `approvals`. Nada é copiado para outra tabela.
import { ERROR_CODES, PUSH_CONTENT_MAX, PUSH_EVENT_LABELS, systemCardSchema, type SystemCard } from '@aion/shared';
import { plainLines } from '../bots/preview';
import type { Queryable } from '../db/pool';
import type { PushEventFacts } from './validity';

/** O que a conferência acrescenta a um evento válido. `approvalId` só existe no `approval_pending` ainda pendente. */
export interface PushContent {
  title: string;
  body: string;
  color: string;
  at: string;
  approvalId?: string;
}

/**
 * Corta `text` em `max` pontos de código (reticências incluídas) sem partir uma palavra: o resultado termina na última palavra inteira que cabe, seguida de "…". Texto que já cabe
 * volta intacto. Uma palavra só maior que o limite é cortada no limite (corte duro). Conta pontos de código, então um emoji nunca vira meio caractere.
 */
export function clipAtWord(text: string, max: number = PUSH_CONTENT_MAX): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  let head = chars.slice(0, max - 1);
  // Se o caractere seguinte ao trecho não é espaço, a última palavra do trecho está partida: recua até o espaço anterior (se houver algum depois do começo).
  if (!/\s/u.test(chars[max - 1]!)) {
    const lastSpace = head.findLastIndex((char) => /\s/u.test(char));
    if (lastSpace > 0) head = head.slice(0, lastSpace);
  }
  return `${head.join('').trimEnd()}…`;
}

/** Texto puro de uma linha: caracteres de controle e quebras viram espaço, espaços repetidos viram um e as pontas saem. */
function plain(text: string): string {
  return text.replace(/\p{Cc}+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

interface MessageRow {
  kind: string;
  content: string;
  data: unknown;
}

/** A mensagem que o evento aponta (a última visível da execução), ou nula se foi apagada ou descartada. */
async function readMessage(db: Queryable, messageId: string | null): Promise<MessageRow | null> {
  if (messageId === null) return null;
  const found = await db.query<MessageRow>("SELECT kind, content, data FROM messages WHERE id = $1 AND status <> 'discarded'", [messageId]);
  return found.rows[0] ?? null;
}

/** O cartão de sistema de uma linha de mensagem, validado pelo schema (dado ilegível não derruba o aviso: volta nulo). */
function cardOf(row: MessageRow | null): SystemCard | null {
  if (row === null || row.kind !== 'card') return null;
  const parsed = systemCardSchema.safeParse(row.data);
  return parsed.success ? parsed.data : null;
}

/** O motivo público de um código de falha (a mensagem segura do registro de erros), ou nulo se o código não é do registro. */
function reasonOf(code: string | null): string | null {
  return code !== null && Object.hasOwn(ERROR_CODES, code) ? ERROR_CODES[code as keyof typeof ERROR_CODES].message : null;
}

/** O cartão de rotina da execução (criado ao começar e atualizado ao terminar), ou nulo se a execução não é de uma rotina. */
async function routineCardOf(db: Queryable, runId: string | null): Promise<Extract<SystemCard, { type: 'routine_run' }> | null> {
  if (runId === null) return null;
  const found = await db.query<MessageRow>("SELECT kind, content, data FROM messages WHERE run_id = $1 AND kind = 'card' AND data->>'type' = 'routine_run' ORDER BY id DESC LIMIT 1", [runId]);
  const card = cardOf(found.rows[0] ?? null);
  return card?.type === 'routine_run' ? card : null;
}

/** Abertura em linha própria que não diz nada sozinha: "Claro!", "Aqui está o resumo:". Curta de propósito, para não descartar uma notícia. */
const isOpening = (line: string): boolean => (line.endsWith('!') && line.length <= 15) || (line.endsWith(':') && line.length <= 40);

/**
 * O começo da resposta para o aviso: as linhas em texto puro juntas (com " · " depois da que não termina em pontuação, como itens de lista), sem a abertura curta quando há texto
 * depois dela. Só lê as linhas que cabem no aviso.
 */
export function replyExcerpt(markdown: string): string {
  let excerpt = '';
  for (const line of plainLines(markdown)) {
    excerpt = excerpt === '' || isOpening(excerpt) ? line : `${excerpt}${/[.!?:;,…]$/u.test(excerpt) ? ' ' : ' · '}${line}`;
    if (excerpt.length > PUSH_CONTENT_MAX * 2) break;
  }
  return excerpt;
}

/** A última resposta em texto da execução: na rotina o evento pode apontar para o cartão, e o aviso mostra a resposta. */
async function lastReplyOf(db: Queryable, runId: string): Promise<string | null> {
  const found = await db.query<{ content: string }>("SELECT content FROM messages WHERE run_id = $1 AND role = 'assistant' AND kind = 'text' AND status = 'done' ORDER BY id DESC LIMIT 1", [runId]);
  return found.rows[0]?.content ?? null;
}

/** Fim do título da rotina que não concluiu, pelo estado do cartão. */
const ROUTINE_FAILURE_TITLE: Partial<Record<Extract<SystemCard, { type: 'routine_run' }>['state'], string>> = { limit_reached: 'parou no limite', expired: 'expirou', interrupted: 'foi interrompida' };
const LIMIT_REASON: Record<Extract<SystemCard, { type: 'run_limit' }>['limit'], string> = {
  steps: 'Atingiu o limite de etapas.',
  time: 'Atingiu o limite de tempo.',
  tokens: 'A resposta passou do tamanho máximo.',
};

/** O título e o corpo do evento do agente `name`; corpo nulo quando não se monta (o chamador cai no tipo do evento). */
async function wordsOf(db: Queryable, event: PushEventFacts, name: string): Promise<{ title: string; body: string | null }> {
  const message = await readMessage(db, event.message_id);
  const card = cardOf(message);

  if (event.kind === 'approval_pending' || event.kind === 'approval_expired') {
    const title = event.kind === 'approval_pending' ? `${name} precisa da sua aprovação` : `O pedido de ${name} expirou`;
    if (card?.type !== 'approval') return { title, body: null };
    return { title, body: card.accountLabel ? `${card.actionLabel}, na conta ${card.accountLabel}` : card.actionLabel };
  }

  const routine = await routineCardOf(db, event.run_id);
  const source = routine === null ? name : `${name} · ${routine.routineName}`;
  if (event.kind === 'run_completed') {
    const reply = message?.kind === 'text' ? message.content : event.run_id === null ? null : await lastReplyOf(db, event.run_id);
    return { title: source, body: reply === null ? null : replyExcerpt(reply) };
  }
  const limit = card?.type === 'run_limit' ? LIMIT_REASON[card.limit] : null;
  if (routine !== null) return { title: `${source} ${ROUTINE_FAILURE_TITLE[routine.state] ?? 'falhou'}`, body: limit ?? reasonOf(routine.failureCode) };
  return { title: `${name} não conseguiu terminar`, body: limit ?? (card?.type === 'run_failed' ? reasonOf(card.code) : null) };
}

/** O id da aprovação que o `approval_pending` espera: a do cartão do evento ou, sem cartão, a pendente da execução (a mesma regra de `validity.ts`). */
async function pendingApprovalIdOf(db: Queryable, event: PushEventFacts): Promise<string | null> {
  const found = await db.query<{ id: string }>(
    `SELECT id::text AS id FROM approvals
     WHERE status = 'pending' AND (card_id = $1::bigint OR ($1::bigint IS NULL AND run_id = $2::bigint))
     ORDER BY id LIMIT 1`,
    [event.message_id, event.run_id],
  );
  return found.rows[0]?.id ?? null;
}

/**
 * O conteúdo do aviso de um evento, ou nulo se não há para onde apontar (o bot do evento não existe mais). QUEM CHAMA já decidiu que o evento vale e que a chave da origem está
 * ligada (`PushService.checkEvents`); este módulo não repete a regra de validade nem lê a chave.
 */
export async function pushContentOf(db: Queryable, event: PushEventFacts): Promise<PushContent | null> {
  if (event.bot_id === null) return null;
  const found = await db.query<{ name: string; color: string }>('SELECT name, color FROM bots WHERE id = $1', [event.bot_id]);
  const bot = found.rows[0];
  if (bot === undefined) return null;
  const words = await wordsOf(db, event, bot.name);
  const approvalId = event.kind === 'approval_pending' ? await pendingApprovalIdOf(db, event) : null;
  return {
    title: clipAtWord(plain(words.title)),
    body: clipAtWord(plain(words.body ?? '') || PUSH_EVENT_LABELS[event.kind]),
    color: bot.color,
    at: event.created_at.toISOString(),
    ...(approvalId === null ? {} : { approvalId }),
  };
}
