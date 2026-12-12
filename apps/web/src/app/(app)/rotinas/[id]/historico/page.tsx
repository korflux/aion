// /rotinas/[id]/historico: endereço antigo do histórico da rotina, mantido para links salvos. Leva ao histórico da tarefa dentro do agente (`RoutineResolver`).
import { routineIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoutineResolver } from '@/components/routines/routine-resolver';

export const metadata: Metadata = { title: 'Histórico da tarefa' };

export default async function OldRoutineHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = routineIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  return <RoutineResolver key={parsed.data.id} routineId={parsed.data.id} part="historico" />;
}
