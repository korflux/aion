// /bots/[id]/tarefas/[routineId]: a tarefa programada do agente, com as últimas execuções ao lado. Rotina de outro agente cai em "não encontrada".
// Com `?cartao=<id da mensagem>` (o "Editar" do cartão de uma rotina que o agente criou ou alterou, phase 10) o editor liga a gravação ao cartão; valor que não
// tem o formato de id é ignorado e a tela vira a edição comum (o servidor ainda confere que o cartão é desta rotina).
import { botIdParamsSchema, routineChangeParamsSchema, routineIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoutineEditor } from '@/components/routines/routine-editor';

export const metadata: Metadata = { title: 'Tarefa do agente' };

export default async function AgentTaskPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; routineId: string }>;
  searchParams: Promise<{ cartao?: string | string[] }>;
}) {
  const { id, routineId } = await params;
  const bot = botIdParamsSchema.safeParse({ id });
  const routine = routineIdParamsSchema.safeParse({ id: routineId });
  if (!bot.success || !routine.success) notFound();
  const card = routineChangeParamsSchema.safeParse({ messageId: (await searchParams).cartao });
  return <RoutineEditor routineId={routine.data.id} agentId={bot.data.id} cardId={card.success ? card.data.messageId : undefined} />;
}
