// @vitest-environment jsdom
// Prova do aviso entre telas do mesmo agente (`publishBot`): o editor salva no modal de Configurações por cima da conversa, que continua montada com o
// `useBot` dela. O bot devolvido pela alteração substitui o carregado em todo hook do mesmo id, e não mexe nos de outro id. A API é um `fetch` falso.
import type { Bot } from '@aion/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishBot, useBot } from './use-bot';

const A = '7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e01';
const B = '0b4e9c3a-2f1d-4c7e-8a6b-5d3f1e9c7a20';
const bot = (id: string, name: string): Bot => ({ id, name }) as unknown as Bot;

function Name({ id }: { id: string }) {
  const { load } = useBot(id);
  return <p data-id={id}>{load.status === 'ready' ? load.bot.name : load.status}</p>;
}

const roots: Array<ReturnType<typeof createRoot>> = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('publishBot', () => {
  it('troca o bot nos hooks montados com o mesmo id e deixa os de outro id como estão', async () => {
    const names: Record<string, string> = { [A]: 'Rascunho', [B]: 'Outro' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const id = input.split('/').at(-1) ?? '';
        return new Response(JSON.stringify(bot(id, names[id] ?? '')), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => root.render(<><Name id={A} /><Name id={A} /><Name id={B} /></>));
    const text = () => [...container.querySelectorAll('p')].map((item) => item.textContent);
    await vi.waitFor(() => expect(text()).toEqual(['Rascunho', 'Rascunho', 'Outro']));

    await act(async () => publishBot(bot(A, 'Financeiro')));
    expect(text()).toEqual(['Financeiro', 'Financeiro', 'Outro']);
  });
});
