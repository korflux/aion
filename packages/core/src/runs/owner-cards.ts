// Cartões que existem só para o dono (módulo folha, sem imports do motor): o conjunto de tipos que NUNCA chega ao modelo.
//
// Por que é um módulo à parte: três lugares precisam da mesma lista, `context.ts` (monta o pedido e pula esses cartões), `context-collapse.ts` (o índice
// do colapso não os lista) e `activity-read.ts` (a leitura os recusa). `activity-read.ts` e `context.ts` já dependem um do outro por outros motivos
// (schema da leitura e texto da chamada interrompida); com a lista dentro de `context.ts` isso virava um ciclo de importação. Aqui ela não depende de ninguém.
// Ponto de extensão: um tipo novo de cartão que o bot não deve ver entra neste conjunto, e as três pontas passam a tratá-lo igual.

/**
 * Tipos de cartão que ficam fora do contexto do modelo (o bot sabe da edição de memória e da rotina que criou ou alterou pelo resultado da própria ferramenta).
 * `routine_proposal` e `routine_change` valem nos dois fluxos (proposta antiga pendente e rotina aplicada pelo bot, phase 10) e seguem só do dono. FICAM DE FORA
 * de propósito `routine_refused` e `routine_edited`: são os avisos de que o dono recusou ou editou o que o bot aplicou, e chegam ao modelo como `routine_confirmed`
 * chega (um turno `[Sistema]` com o `content` do aviso), para ele saber que a rotina voltou ao que era ou como ficou.
 * `objective_updated` (decisão do dono em 15/10/2026, phase 9): cartão antigo do objetivo, que deixou de ser criado quando o objetivo passou para a Alma; grava
 * o texto só em `data` e deixa `content` vazio, então no pedido viraria um turno `[Sistema] ` sem informação e, no índice do colapso e em `read_activity`, um
 * id que não leva a nada.
 * `soul_updated` (migration 0056) pelo mesmo motivo do `memory_updated`: o agente sabe do que gravou ou propôs pelo resultado da ferramenta, a Alma vigente
 * vai no turno de sistema e o cartão tem `content` vazio, com Desfazer, Aplicar e Descartar alterando o `data`.
 * `agent_naming` (AGENT-01) é a pergunta do nome feita pelo servidor; o modelo recebe a resposta pelo aviso `agent_named`, que abre a primeira rodada.
 * `vault_item` e `vault_draft` (plano do cofre, passo 4): o agente sabe do que mostrou ou preparou pelo resultado da ferramenta, e o cartão só guarda a referência.
 * `vault_access_request` (passo 9): o agente sabe do pedido pelo resultado da ferramenta; a liberação vale pelas ferramentas que ele recebe na execução seguinte.
 * `topic_noted` e `follow_up_noted`, a forma antiga (proatividade): o agente sabe do que anotou pelo resultado da ferramenta; o cartão é a linha com Desfazer.
 */
export const OWNER_ONLY_CARDS: ReadonlySet<string> = new Set(['approval', 'model_without_tools', 'memory_updated', 'soul_updated', 'agent_naming', 'routine_proposal', 'routine_change', 'routine_missed', 'objective_updated', 'vault_item', 'vault_draft', 'vault_access_request', 'follow_up_noted', 'topic_noted']);
