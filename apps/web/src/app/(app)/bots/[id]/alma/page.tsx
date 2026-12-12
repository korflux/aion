// /bots/[id]/alma: a Alma do agente (quem ele é, como trabalha e o que busca), com os aprendizados recentes e a chave "Aprende sozinha".
import { botIdParamsSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BotSoul } from '@/components/memory/memory-editor';

export const metadata: Metadata = { title: 'Alma do agente' };

export default async function BotSoulPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = botIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  return <BotSoul key={parsed.data.id} botId={parsed.data.id} />;
}
