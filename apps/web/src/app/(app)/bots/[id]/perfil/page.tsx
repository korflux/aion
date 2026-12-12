// /bots/[id]/perfil: o perfil do agente em tela própria (plano "agentes com perfil", passo 5), aberto pelo toque na Faísca do topo da conversa no celular e na
// conversa estreita. Um id que não é UUID nem chega à API: cai no "Não encontrado" do app.
import { botIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AgentProfilePage } from '@/components/agent/agent-profile-page';

export const metadata: Metadata = { title: 'Perfil' };

export default async function AgentProfileRoute({ params }: { params: Promise<{ id: string }> }) {
  const parsed = botIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  return <AgentProfilePage key={parsed.data.id} id={parsed.data.id} />;
}
