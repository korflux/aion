'use client';

// Se a seção Agentes da barra de ícones do desktop acende a bolinha de não lido (phase 3, F4/A7; spec Suposição 13): quando algum agente ATIVO tem novidade (o arquivado
// mostra a bolinha só dentro de Arquivados). Os dados vêm do store compartilhado, com a releitura periódica dele. Sem barra inferior no celular (A15), o Início lista os
// agentes com a bolinha de cada um.
//
// A conversa aberta não acende a seção: a presença a marca lida, e o item aberto também não mostra a bolinha (design), então a navegação não pisca entre
// a chegada de uma resposta e a próxima renovação da leitura.
import { usePathname } from 'next/navigation';
import { botIsOpen, useLiveBots } from '@/components/bots/bots-store';

export interface UnreadSections {
  bots: boolean;
}

/** Algum agente ativo tem novidade fora da conversa aberta? */
export function useUnreadSections(): UnreadSections {
  const pathname = usePathname();
  const { bots } = useLiveBots();
  return { bots: bots.some((bot) => bot.unread && bot.archivedAt === null && !botIsOpen(pathname, bot.id)) };
}
