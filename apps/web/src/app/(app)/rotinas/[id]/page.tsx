// /rotinas/[id]: endereço antigo da rotina, mantido para links salvos e cartões antigos. Leva à tarefa dentro do agente (`RoutineResolver`), com a query (`?cartao=`)
// preservada. Um id que não é UUID nem chega à API: cai no "Não encontrado" do app.
import { routineIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoutineResolver } from '@/components/routines/routine-resolver';

export const metadata: Metadata = { title: 'Tarefa' };

export default async function OldRoutinePage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = routineIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  return <RoutineResolver key={parsed.data.id} routineId={parsed.data.id} />;
}
