// /bots/[id]/tarefas/[routineId]/historico: execuções da tarefa do agente com data prevista, data real, estado e o link para o cartão na conversa (F12 passo 5).
import { botIdParamsSchema, routineIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoutineHistoryView } from '@/components/routines/routine-history';

export const metadata: Metadata = { title: 'Histórico da tarefa' };

export default async function AgentTaskHistoryPage({ params }: { params: Promise<{ id: string; routineId: string }> }) {
  const { id, routineId } = await params;
  const bot = botIdParamsSchema.safeParse({ id });
  const routine = routineIdParamsSchema.safeParse({ id: routineId });
  if (!bot.success || !routine.success) notFound();
  return <RoutineHistoryView key={routine.data.id} routineId={routine.data.id} agentId={bot.data.id} />;
}
