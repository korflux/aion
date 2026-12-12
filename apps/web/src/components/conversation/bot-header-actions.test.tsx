// Prova dos atalhos do cabeçalho da conversa do agente (desktop): a Biblioteca do próprio agente (no lugar da antiga área Artefatos, que reunia os de todos), os
// arquivos, a memória e as configurações dele (a seção Agentes do modal, com o editor aberto). Renderiza o HTML estático, sem montar a conversa inteira.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { BotHeaderActions } from './conversation-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/bots/b1', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }));

const BOT = '11111111-1111-4111-8111-111111111111';
const linkTo = (html: string, label: string): string | undefined => {
  const tag = [...html.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]).find((item) => item.includes(`aria-label="${label}"`));
  return tag?.match(/href="([^"]*)"/)?.[1]?.replaceAll('&amp;', '&');
};

describe('atalhos do cabeçalho do agente', () => {
  it('levam à Biblioteca, aos arquivos, à memória e ao editor do próprio agente, sem a área Artefatos', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <BotHeaderActions botId={BOT} />
      </TooltipProvider>,
    );
    expect(linkTo(html, 'Biblioteca')).toBe(`/bots/${BOT}/biblioteca`);
    expect(linkTo(html, 'Arquivos do agente')).toBe(`/bots/${BOT}/arquivos`);
    expect(linkTo(html, 'Memória do agente')).toBe(`/bots/${BOT}/memoria`);
    expect(linkTo(html, 'Configurações do agente')).toBe(`/bots/b1?config=agentes&agente=${BOT}`);
    expect(html).not.toContain('/artefatos');
    expect(html).not.toContain('Tabelas do agente');
  });
});
