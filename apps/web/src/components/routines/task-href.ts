// Endereços da tarefa programada (rotina) dentro do agente, fonte única dos links do editor, do histórico, do menu da rotina e dos cartões da conversa
// (plano "agentes com perfil"). As rotas antigas `/rotinas/*` resolvem o agente da rotina e levam para cá (`app/(app)/rotinas`).

/** A tarefa do agente (`part` 'historico' para a lista completa de execuções); sem `routineId`, a criação. */
export function taskHref(botId: string, routineId?: string, part?: 'historico'): string {
  if (routineId === undefined) return `/bots/${botId}/tarefas/nova`;
  return `/bots/${botId}/tarefas/${routineId}${part ? `/${part}` : ''}`;
}
