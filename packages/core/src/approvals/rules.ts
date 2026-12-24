// Resolução da regra de aprovação de uma ação do Composio (spec decisão 8): FONTE ÚNICA, função pura e sem acesso a banco (`resolveRule`).
// O motor de execução, os testes (tabela de casos de A8) e qualquer tela que precise "explicar" uma regra usam esta função e
// nenhuma outra, para a decisão nunca divergir entre quem executa e quem mostra.
//
//   1. o bot tem regra para a ação            -> vale a regra do bot (allow, deny ou ask);
//   2. senão, a regra global não é neutra     -> vale a global;
//   3. senão (global neutra ou ação sem regra) -> PERGUNTA.
import type { BotRule, GlobalRule, ResolvedRule } from '@aion/shared';
import type { Queryable } from '../db/pool';

export function resolveRule(botRule: BotRule | null | undefined, globalRule: GlobalRule | null | undefined): ResolvedRule {
  if (botRule) return botRule;
  if (globalRule && globalRule !== 'neutral') return globalRule;
  return 'ask';
}

/**
 * O dono deixa o Aion fazer esta ação por conta própria, nas exceções de SEC-03 (hoje, criar o compromisso de um assunto)? Diferente de `resolveRule`, a ação SEM regra vale
 * como sim; "Perguntar" ou "Negar" escolhido por ele, no agente ou na regra global, vale como não. Só lê.
 */
export async function createsWithoutAsking(db: Queryable, botId: string, action: string): Promise<boolean> {
  const found = await db.query<{ global_rule: GlobalRule; bot_rule: BotRule | null }>(
    'SELECT a.global_rule, r.value AS bot_rule FROM approval_actions a LEFT JOIN bot_approval_rules r ON r.action_slug = a.slug AND r.bot_id = $1 WHERE a.slug = $2',
    [botId, action],
  );
  const row = found.rows[0];
  if (!row) return true;
  if (row.bot_rule) return row.bot_rule === 'allow';
  return row.global_rule === 'neutral' || row.global_rule === 'allow';
}
