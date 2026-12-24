// Rotina que termina sem aviso (QUIET-01): o agente pode concluir uma rotina AGENDADA sem responder, quando não há o que contar ao dono. Fonte única do marcador, do texto que o
// ensina ao modelo e de quando o servidor o aceita.
//
// O sinal é um texto final que COMEÇA pelo marcador, e não uma ferramenta: uma ferramenta mudaria a lista fixa da conversa (TOOL-01) e pediria outra chamada ao modelo. O executor o
// lê no fechamento da etapa final: aceito, o texto é descartado e o motivo vai para o cartão da rotina (`quietReason`), sem resposta, push, bolinha nem prévia. Recusado (o dono espera
// resposta, ou há mais que um motivo curto), o marcador sai e o resto vira a resposta. Marcador no meio de um texto não vale: na dúvida, o dono é avisado.
import { ROUTINE_QUIET_REASON_MAX } from '@aion/shared';
import type { Queryable } from '../db/pool';
import { ABRIR_GRUPO } from '../runs/tool-discovery';

export const QUIET_MARKER = '[SEM_AVISO]';

/** O motivo quando o modelo não escreve nenhum. */
const DEFAULT_REASON = 'Nada de novo para contar.';

/** O que o cartão da rotina agendada diz ao modelo sobre terminar quieto. Texto novo aqui é medido no `aion-bench` (CTX-01). */
export const QUIET_INSTRUCTION =
  `Responder chama a atenção do dono com uma notificação. Se a instrução só pede aviso quando algo acontece e nada aconteceu, termine sem responder: escreva somente ${QUIET_MARKER} e o motivo em ` +
  'uma frase curta, sem nenhum outro texto. Responda normalmente se a instrução pede uma entrega (lembrete, resumo, relatório, mensagem), se há algo a contar, se algo falhou ou se ficou em dúvida.';

/**
 * Lê um texto final que começa pelo marcador; nulo se é uma resposta comum. `text` é o texto sem o marcador. `quiet` só é verdadeiro com UMA linha de até `ROUTINE_QUIET_REASON_MAX`
 * caracteres: medido no Haiku, às vezes o modelo abre com o marcador, se corrige e escreve o alerta logo abaixo; isso é uma resposta e o dono é avisado.
 */
export function parseQuietEnding(answer: string): { text: string; quiet: boolean } | null {
  const trimmed = answer.trim();
  if (!trimmed.startsWith(QUIET_MARKER)) return null;
  const text = trimmed.slice(QUIET_MARKER.length).replace(/^[\s:.–—-]+/u, '');
  if (text === '') return { text: DEFAULT_REASON, quiet: true };
  return { text, quiet: !text.includes('\n') && Array.from(text).length <= ROUTINE_QUIET_REASON_MAX };
}

/** O que entra no fim do cartão quando o modelo pede silêncio sem ter consultado nada nesta execução (`requestRecheck`). */
const RECHECK_INSTRUCTION =
  'Verificação do sistema: você ia terminar sem aviso sem consultar nada nesta execução, repetindo o resultado de uma execução anterior. Os dados mudaram desde então. Chame agora a ferramenta que lê os dados e decida pelo que ela devolver.';

/**
 * O que fazer com um pedido de silêncio:
 *   - `accepted`: rotina disparada pela agenda, com ao menos uma consulta concluída NESTA execução (abrir um grupo de ferramentas não é consulta);
 *   - `unchecked`: seria aceito, mas nada foi consultado. Rede de segurança contra o silêncio copiado da vez anterior, que calaria justamente quando houvesse o que avisar;
 *     quem evita a cópia é o fim da rodada quieta em `buildTurns` (`runs/context.ts`). O executor devolve a etapa uma vez (`requestRecheck`);
 *   - `refused`: o dono espera resposta ("Executar agora", complemento escrito durante a execução ou aprovação pedida nela), ou a segunda chance passou também sem consulta.
 */
export async function quietVerdict(db: Queryable, runId: string): Promise<'accepted' | 'unchecked' | 'refused'> {
  const found = await db.query<{ consulted: boolean; rechecked: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM messages c WHERE c.run_id = $1 AND c.kind = 'activity' AND c.status = 'completed' AND c.data->>'tool' <> $2) AS consulted,
            EXISTS (SELECT 1 FROM messages c WHERE c.run_id = $1 AND c.kind = 'card' AND c.data->>'quietRechecked' = 'true') AS rechecked
       FROM routine_occurrences o WHERE o.run_id = $1 AND NOT o.manual
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.run_id = $1 AND m.kind = 'text' AND m.role = 'user')
       AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.run_id = $1)`,
    [runId, ABRIR_GRUPO],
  );
  const row = found.rows[0];
  if (row === undefined) return 'refused';
  if (row.consulted) return 'accepted';
  return row.rechecked ? 'refused' : 'unchecked';
}

/** Manda o modelo consultar antes de calar. Vai no próprio cartão da rotina, com a marca que limita a uma vez por execução, inclusive depois de um reinício do worker. */
export async function requestRecheck(tx: Queryable, runId: string): Promise<void> {
  await tx.query(
    `UPDATE messages SET content = content || $2::text, data = data || '{"quietRechecked": true}'::jsonb
     WHERE run_id = $1 AND kind = 'card' AND data->>'type' = 'routine_run'`,
    [runId, `\n${RECHECK_INSTRUCTION}`],
  );
}
