// /bots/[id]/tarefas/nova: nova tarefa programada do agente (o editor de rotina com o agente fixo). Com `?proposta=<id do cartão>` (o "Editar" do cartão de
// proposta antiga na conversa do agente) abre preenchida com a proposta; valor que não tem o formato de id é ignorado.
import { botIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoutineEditor } from '@/components/routines/routine-editor';

export const metadata: Metadata = { title: 'Nova tarefa' };

export default async function NewAgentTaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ proposta?: string | string[] }> }) {
  const parsed = botIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const { proposta } = await searchParams;
  const proposal = typeof proposta === 'string' && /^\d{1,18}$/.test(proposta) ? { messageId: proposta } : undefined;
  return <RoutineEditor key={`${parsed.data.id}:${proposal?.messageId ?? 'nova'}`} agentId={parsed.data.id} proposal={proposal} />;
}
