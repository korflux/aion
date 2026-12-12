// /bots/[id]/biblioteca: docs, tabelas e arquivos do agente, com filtro, busca e criação (A12).
import { botIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AgentLibrary } from '@/components/agent/agent-library';

export const metadata: Metadata = { title: 'Biblioteca do agente' };

export default async function AgentLibraryPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = botIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  return <AgentLibrary key={parsed.data.id} botId={parsed.data.id} />;
}
