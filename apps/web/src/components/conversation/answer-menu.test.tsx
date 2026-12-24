// @vitest-environment jsdom
// Prova do "⋯" da resposta no celular (folha): Copiar chama quem sabe o texto, as opções de mensagem proativa só existem nela, e o nome do modelo só é lido ao
// abrir: a conversa com muitas respostas não consulta os perfis. O menu do desktop é provado no E2E.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api-client')>()), apiFetch }));
vi.mock('@/lib/session-context', () => ({ useSession: () => ({ csrfToken: 'csrf' }) }));
vi.mock('@/lib/use-media-query', () => ({ useMediaQuery: () => false }));
vi.mock('@/components/settings/use-settings-href', () => ({ useSettingsHref: () => (section: string) => `/?config=${section}` }));

import { TooltipProvider } from '@/components/ui/tooltip';
import { AnswerMenu } from './answer-menu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const onCopy = vi.fn();
const mount = (proactive: { messageId: string; less: boolean } | null) =>
  act(async () =>
    root.render(
      <TooltipProvider>
        {[1, 2].map((index) => (
          <AnswerMenu key={index} botId="b" botName="Jessy" model="anthropic/claude-haiku-5-5" onCopy={onCopy} proactive={proactive} />
        ))}
      </TooltipProvider>,
    ),
  );
const openMenu = async (index: number) => {
  const button = host.querySelectorAll<HTMLButtonElement>('[aria-label="Mais ações da mensagem"]')[index];
  await act(async () => button?.click());
  await act(async () => Promise.resolve());
};
const option = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="dialog"] a')].find((node) => node.textContent?.includes(name));

beforeEach(() => {
  apiFetch.mockResolvedValue({ models: [{ id: 'anthropic/claude-haiku-5-5', displayName: 'Claude Haiku 5.5' }], recents: [] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  apiFetch.mockReset();
  onCopy.mockReset();
  document.body.innerHTML = '';
});

describe('menu da resposta', () => {
  it('os perfis só são lidos ao abrir, uma vez por abertura, e a folha mostra o nome completo do modelo; Copiar fecha a folha e avisa quem chama', async () => {
    await mount(null);
    expect(apiFetch).not.toHaveBeenCalled();
    for (const index of [0, 1]) {
      await openMenu(index);
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('anthropic/Claude Haiku 5.5');
      expect(option('Menos mensagens assim')).toBeUndefined();
      await act(async () => option('Copiar resposta')?.click());
      expect(onCopy).toHaveBeenCalledTimes(index + 1);
      expect(apiFetch.mock.calls.map(([path]) => path)).toEqual(Array(index + 1).fill('/api/models/profiles'));
    }
  });

  it('na mensagem que o agente começou, traz "Menos mensagens assim" (ou desfazer) e o atalho da proatividade', async () => {
    await mount({ messageId: '9', less: true });
    await openMenu(0);
    expect(option('Desfazer menos mensagens assim')).toBeDefined();
    expect(option('Ajustar proatividade')?.getAttribute('href')).toBe('/?config=proatividade');
  });
});
