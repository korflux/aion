// /rotinas/nova: endereço antigo da criação de rotina, mantido para links salvos e para o "Editar" de cartões de proposta antigos (`?proposta=<id>&bot=<id>`).
// Com um agente válido leva, de forma permanente, à nova tarefa dele (com a proposta, se o id dela tiver o formato certo); sem agente, ao Início, onde cada agente
// tem as próprias tarefas.
import { botIdParamsSchema } from '@aion/shared';
import { permanentRedirect } from 'next/navigation';
import { taskHref } from '@/components/routines/task-href';

export default async function OldNewRoutinePage({ searchParams }: { searchParams: Promise<{ proposta?: string | string[]; bot?: string | string[] }> }) {
  const { proposta, bot } = await searchParams;
  const botId = botIdParamsSchema.shape.id.safeParse(bot);
  if (!botId.success) permanentRedirect('/');
  const proposal = typeof proposta === 'string' && /^\d{1,18}$/.test(proposta) ? `?proposta=${proposta}` : '';
  permanentRedirect(`${taskHref(botId.data)}${proposal}`);
}
