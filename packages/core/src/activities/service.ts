// Serviço da tela Atividades (F15, A14; T11): leitura que INDEXA o que já existe (aprovações pendentes e execuções de todos os agentes),
// sem tabela nem estado próprios. É o único lugar que monta a visão; a API só repassa. Quem muda as execuções e as aprovações continua
// sendo o motor e o `ApprovalService`: aqui nada é escrito.
//
// Duas listas, as duas só de leitura:
// - PENDENTES: pedidos `pending` ainda dentro do prazo (a mesma definição do badge da barra, `ApprovalService.pendingCount`), do que vence
//   primeiro ao que vence depois. Sem paginação: há no máximo UM pedido aberto por execução e UMA execução ativa por conversa (índices
//   únicos no banco), então o total nunca passa do número de agentes.
// - RECENTES: execuções da mais nova para a mais antiga, paginadas por cursor (o id da última execução da página; o id é crescente com a
//   criação). `cancelled` fica de fora (a execução de rotina que saiu da fila sem começar: não há cartão nem o que mostrar).
// - Só agentes: execuções e pedidos do antigo Chat geral (`bot_id` nulo, no banco até a limpeza C4) ficam de fora; não há mais tela que os abra.
// ponytail: sem filtro por bot, estado ou período, e a lista de recentes não tem retenção; o filtro entra se o volume tornar a rolagem
// impraticável, e a retenção junto com a do histórico das conversas.
import { ACTIVITIES_PAGE_SIZE, type ActivitiesPage, type RunStatus } from '@aion/shared';
import { lastVisibleRunMessageSql } from '../conversation/views';
import type { Pool } from '../db/pool';

/** Recorte da página (feed "Hoje" do perfil, A8): só um agente e só o que nasceu a partir de `since`. Sem campo, sem recorte. */
export interface ActivityFilter {
  botId?: string;
  since?: string;
}

export interface ActivityServiceOptions {
  pool: Pool;
  /** Relógio injetável: os testes fixam o instante que separa pendência vigente de vencida. */
  now?: () => Date;
}

/** Colunas do agente dono, repetidas nas duas consultas (avatar, nome e se está arquivado). */
interface OwnerColumns {
  bot_id: string;
  bot_name: string;
  bot_color: string;
  bot_archived: boolean;
}

const OWNER_SELECT = 'b.id AS bot_id, b.name AS bot_name, b.color AS bot_color, b.archived_at IS NOT NULL AS bot_archived';

/** O dono como a tela o recebe. */
const ownerOf = (row: OwnerColumns) => ({ bot: { id: row.bot_id, name: row.bot_name, color: row.bot_color, archived: row.bot_archived } });

export class ActivityService {
  private readonly pool: Pool;
  private readonly now: () => Date;

  constructor({ pool, now = () => new Date() }: ActivityServiceOptions) {
    this.pool = pool;
    this.now = now;
  }

  /**
   * Uma página da tela. Sem `cursor` é a primeira: traz as pendências e as 50 execuções mais recentes. Com `cursor` traz só as 50
   * seguintes (as pendências não se repetem). `nextCursor` é nulo na última página.
   */
  async list(cursor: string | undefined, filter: ActivityFilter = {}): Promise<ActivitiesPage> {
    const [pending, recent] = await Promise.all([cursor === undefined ? this.pending(filter) : Promise.resolve([]), this.recent(cursor, filter)]);
    return { pending, ...recent };
  }

  /** Aprovações respondíveis agora, com o cartão da conversa para onde o clique leva. */
  private async pending({ botId, since }: ActivityFilter): Promise<ActivitiesPage['pending']> {
    // A conta do conector (phase 13, A9) vem da chamada gravada no pedido (`call.account.label`, a mesma do cartão); pedido de antes da phase ou ação sem conta não a tem.
    // O título do doc (decisão 23, A35) vem do impacto que o executor gravou no cartão da aprovação (`approvals.card_id` -> `messages.data->'impact'`, a mesma fonte que o cartão da conversa mostra),
    // só quando o impacto é de exclusão de doc: sem coluna nova, sem migration e sem campo na `call` gravada (que a retomada reexecuta, e que o modelo escreveu). Ação do conector, tabelas e
    // pedido gravado antes da decisão não o têm.
    const found = await this.pool.query<OwnerColumns & { id: string; run_id: string; card_id: string | null; label: string; account_label: string | null; doc_title: string | null; expires_at: Date }>(
      `SELECT a.id::text AS id, a.run_id::text AS run_id, a.card_id::text AS card_id, a.expires_at, x.label, a.call->'account'->>'label' AS account_label,
              CASE WHEN c.data->'impact'->>'kind' = 'delete_doc' THEN c.data->'impact'->>'docTitle' END AS doc_title, ${OWNER_SELECT}
       FROM approvals a
       JOIN bots b ON b.id = a.bot_id
       LEFT JOIN messages c ON c.id = a.card_id
       JOIN approval_actions x ON x.slug = a.action_slug
       WHERE a.status = 'pending' AND a.expires_at > $1 AND ($2::uuid IS NULL OR a.bot_id = $2::uuid) AND ($3::timestamptz IS NULL OR a.created_at >= $3::timestamptz)
       ORDER BY a.expires_at, a.id`,
      [this.now(), botId ?? null, since ?? null],
    );
    return found.rows.map((row) => ({
      approvalId: row.id,
      runId: row.run_id,
      ...ownerOf(row),
      actionLabel: row.label,
      ...(row.account_label === null ? {} : { accountLabel: row.account_label }),
      ...(row.doc_title === null ? {} : { docTitle: row.doc_title }),
      expiresAt: row.expires_at.toISOString(),
      messageId: row.card_id,
    }));
  }

  /** Execuções da mais nova à mais antiga, uma a mais que a página para saber se há próxima (cursor = id da última da página). */
  private async recent(cursor: string | undefined, { botId, since }: ActivityFilter): Promise<Pick<ActivitiesPage, 'items' | 'nextCursor'>> {
    const found = await this.pool.query<OwnerColumns & { id: string; status: RunStatus; routine_name: string | null; created_at: Date; message_id: string | null }>(
      `SELECT r.id::text AS id, r.status, r.routine_name, r.created_at, ${OWNER_SELECT},
              coalesce(${lastVisibleRunMessageSql('r.id')}, r.trigger_message_id)::text AS message_id
       FROM runs r
       JOIN bots b ON b.id = r.bot_id
       WHERE r.status <> 'cancelled' AND r.context_operation_id IS NULL AND ($1::bigint IS NULL OR r.id < $1::bigint)
         AND ($3::uuid IS NULL OR r.bot_id = $3::uuid) AND ($4::timestamptz IS NULL OR r.created_at >= $4::timestamptz)
       ORDER BY r.id DESC
       LIMIT $2`,
      [cursor ?? null, ACTIVITIES_PAGE_SIZE + 1, botId ?? null, since ?? null],
    );
    const page = found.rows.slice(0, ACTIVITIES_PAGE_SIZE);
    return {
      items: page.map((row) => ({
        runId: row.id,
        ...ownerOf(row),
        routineName: row.routine_name,
        status: row.status,
        createdAt: row.created_at.toISOString(),
        messageId: row.message_id,
      })),
      nextCursor: found.rows.length > ACTIVITIES_PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
