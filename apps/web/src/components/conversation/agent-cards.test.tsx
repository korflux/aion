// Prova dos estados dos cartões do agente no HTML renderizado: a Alma (Desfazer na versão do cartão, "Já mudou depois" quando a versão atual já é outra,
// Aplicar e Descartar na proposta, que também fica velha se a Alma mudou), a memória com a mesma regra, e a pergunta do nome (campo pendente, só a fala depois).
import { SOUL_MAX_CHARS, MEMORY_MAX_CHARS, type MemoryCard, type SoulCard } from '@aion/shared';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AgentCardsContext, type AgentCards } from './agent-card-context';
import { AgentNamedLine, AgentNamingCardView } from './agent-naming-card';
import { MemoryCardView } from './memory-card';
import { SoulCardView } from './soul-card';

vi.mock('@/lib/session-context', () => ({ useSession: () => ({ csrfToken: 'csrf' }) }));

const BOT = '7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e01';
const render = (node: ReactNode, cards: AgentCards = {}) => renderToStaticMarkup(<AgentCardsContext.Provider value={cards}>{node}</AgentCardsContext.Provider>);

const soul = (patch: Partial<SoulCard> = {}): SoulCard => ({
  type: 'soul_updated',
  status: 'applied',
  version: 3,
  previousVersion: 2,
  added: 1,
  removed: 0,
  size: 120,
  limit: SOUL_MAX_CHARS,
  preview: [{ kind: 'add', text: 'Ser direto.' }],
  ...patch,
});

describe('cartão "Alma atualizada"', () => {
  it('na versão do cartão (ou sem saber a atual) oferece Desfazer e o link da Alma', () => {
    for (const cards of [{}, { soulVersion: 3 }]) {
      const html = render(<SoulCardView card={soul()} cardId="10" botId={BOT} />, cards);
      expect(html).toContain('aria-label="Alma atualizada"');
      expect(html).toContain('>Desfazer<');
      expect(html).toContain(`href="/bots/${BOT}/alma"`);
      expect(html).not.toContain('Já mudou depois');
    }
  });

  it('com a Alma já em outra versão diz "Já mudou depois" no lugar do Desfazer', () => {
    const html = render(<SoulCardView card={soul()} cardId="10" botId={BOT} />, { soulVersion: 4 });
    expect(html).toContain('Já mudou depois');
    expect(html).not.toContain('>Desfazer<');
  });

  it('desfeito mostra o selo e nenhuma ação', () => {
    const html = render(<SoulCardView card={soul({ status: 'undone' })} cardId="10" botId={BOT} />, { soulVersion: 5 });
    expect(html).toContain('Desfeito');
    expect(html).not.toContain('Já mudou depois');
  });

  it('a proposta oferece Aplicar e Descartar enquanto a Alma está na versão de antes dela; depois, "Já mudou depois"', () => {
    const proposed = soul({ status: 'proposed', version: null });
    const open = render(<SoulCardView card={proposed} cardId="11" botId={BOT} />, { soulVersion: 2 });
    expect(open).toContain('aria-label="Mudança proposta na Alma"');
    expect(open).toContain('>Aplicar<');
    expect(open).toContain('>Descartar<');
    const stale = render(<SoulCardView card={proposed} cardId="11" botId={BOT} />, { soulVersion: 3 });
    expect(stale).toContain('Já mudou depois');
    expect(stale).not.toContain('>Aplicar<');
  });
});

describe('cartão "Memória atualizada"', () => {
  const memory: MemoryCard = { type: 'memory_updated', version: 2, previousVersion: 1, status: 'applied', added: 1, removed: 0, size: 100, limit: MEMORY_MAX_CHARS, preview: [] };
  it('troca o Desfazer por "Já mudou depois" quando a memória mudou', () => {
    expect(render(<MemoryCardView card={memory} cardId="5" botId={BOT} />, { memoryVersion: 2 })).toContain('>Desfazer<');
    const stale = render(<MemoryCardView card={memory} cardId="5" botId={BOT} />, { memoryVersion: 3 });
    expect(stale).toContain('Já mudou depois');
    expect(stale).not.toContain('>Desfazer<');
  });
});

describe('primeiro contato', () => {
  it('pendente pergunta o nome com o campo rotulado; respondido fica só a fala', () => {
    const pending = render(<AgentNamingCardView card={{ type: 'agent_naming', status: 'pending' }} cardId="1" botId={BOT} />);
    expect(pending).toContain('como você quer me chamar?');
    expect(pending).toMatch(/<label[^>]*>Nome do agente<\/label>/);
    expect(pending).toContain('>Definir nome<');
    const answered = render(<AgentNamingCardView card={{ type: 'agent_naming', status: 'answered', name: 'Nina' }} cardId="1" botId={BOT} />);
    expect(answered).toContain('como você quer me chamar?');
    expect(answered).not.toContain('Nome do agente');
  });

  it('o aviso do nome vira a linha "Nome definido"', () => {
    expect(render(<AgentNamedLine card={{ type: 'agent_named', name: 'Nina' }} />)).toContain('aria-label="Nome definido: Nina"');
  });
});
