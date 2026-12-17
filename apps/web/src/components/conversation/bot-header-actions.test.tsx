// Prova do menu "Mais" do cabeçalho da conversa do agente (desktop, W4 do plano do web): a Biblioteca do próprio agente (no lugar da antiga área Artefatos, que reunia
// os de todos), os arquivos, a memória e as configurações dele (a seção Agentes do modal, com o editor aberto). Confere a lista pura que o menu desenha.
import { describe, expect, it } from 'vitest';
import { agentMoreLinks } from './conversation-view';

const BOT = '11111111-1111-4111-8111-111111111111';
const settingsHref = (section: string, agentId?: string) => `/bots/b1?config=${section}${agentId ? `&agente=${agentId}` : ''}`;

describe('menu Mais do cabeçalho do agente', () => {
  it('leva à Biblioteca, aos arquivos, à memória e ao editor do próprio agente, sem a área Artefatos', () => {
    const links = agentMoreLinks(BOT, settingsHref as Parameters<typeof agentMoreLinks>[1]);
    const hrefOf = (label: string) => links.find((item) => item.label === label)?.href;
    expect(links.map((item) => item.label)).toEqual(['Biblioteca', 'Arquivos do agente', 'Memória do agente', 'Configurações do agente']);
    expect(hrefOf('Biblioteca')).toBe(`/bots/${BOT}/biblioteca`);
    expect(hrefOf('Arquivos do agente')).toBe(`/bots/${BOT}/arquivos`);
    expect(hrefOf('Memória do agente')).toBe(`/bots/${BOT}/memoria`);
    expect(hrefOf('Configurações do agente')).toBe(`/bots/b1?config=agentes&agente=${BOT}`);
    expect(links.some((item) => item.href.includes('/artefatos'))).toBe(false);
  });
});
