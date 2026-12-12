'use client';

// Contexto dos cartões da conversa de um agente: as versões ATUAIS da Alma e da memória (para o cartão antigo trocar o Desfazer por "Já mudou depois" em vez de
// oferecer um clique que o servidor recusaria com conflito) e o aviso de que o bot mudou (o nome escolhido no cartão do primeiro contato chega ao cabeçalho
// sem recarregar). Os cartões o leem por `useAgentCards`, sem passar props pela `Thread`. Fora do provedor (testes de um cartão isolado) vale o padrão: versões
// desconhecidas, e aí o cartão mostra o Desfazer e trata o conflito na resposta.
import type { Bot, MessageView } from '@aion/shared';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { fetchMemory } from '@/components/memory/memory-api';

export interface AgentCards {
  soulVersion?: number;
  memoryVersion?: number;
  onBotChange?: (bot: Bot) => void;
}

/** Exportado para os testes darem as versões atuais sem a leitura do servidor; a conversa usa o `AgentCardsProvider`. */
export const AgentCardsContext = createContext<AgentCards>({});

export const useAgentCards = (): AgentCards => useContext(AgentCardsContext);

/**
 * Chave que muda quando um cartão da Alma ou da memória entra ou muda de estado: é quando as versões atuais podem ter mudado. Edição feita em outra tela
 * (a página da Alma) não muda a chave; aí o cartão ainda oferece o Desfazer e o conflito vira "Já mudou depois" na resposta.
 */
function documentCardsKey(items: readonly MessageView[]): string {
  return items
    .filter((item) => item.kind === 'card' && (item.card.type === 'soul_updated' || item.card.type === 'memory_updated'))
    .map((item) => (item.kind === 'card' ? `${item.id}:${'status' in item.card ? item.card.status : ''}` : ''))
    .join(',');
}

export function AgentCardsProvider({ botId, items, onBotChange, children }: { botId: string | null; items: readonly MessageView[]; onBotChange?: (bot: Bot) => void; children: ReactNode }) {
  const key = documentCardsKey(items);
  const [versions, setVersions] = useState<{ key: string; soul?: number; memory?: number }>({ key: '' });
  useEffect(() => {
    if (botId === null || key === '') return;
    let cancelled = false;
    // Falha de leitura deixa as versões desconhecidas: o cartão segue com o Desfazer e o servidor decide.
    void Promise.allSettled([fetchMemory({ kind: 'soul', botId }), fetchMemory({ kind: 'bot', botId })]).then(([soul, memory]) => {
      if (cancelled) return;
      setVersions({ key, soul: soul.status === 'fulfilled' ? soul.value.version : undefined, memory: memory.status === 'fulfilled' ? memory.value.version : undefined });
    });
    return () => {
      cancelled = true;
    };
  }, [botId, key]);
  const current = versions.key === key;
  const value = useMemo<AgentCards>(
    () => ({ soulVersion: current ? versions.soul : undefined, memoryVersion: current ? versions.memory : undefined, onBotChange }),
    [current, versions.soul, versions.memory, onBotChange],
  );
  return <AgentCardsContext.Provider value={value}>{children}</AgentCardsContext.Provider>;
}
