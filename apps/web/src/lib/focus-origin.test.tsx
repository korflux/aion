// @vitest-environment jsdom
// Prova da origem do foco dos diálogos controlados: fora de menu é o próprio elemento em foco; dentro de um item do menu do kit (Radix) é o botão que abriu o
// menu, que continua na tela depois que o item some. O fluxo completo (abrir pelo "Mais", fechar e o foco voltar ao botão) é provado no E2E das tabelas.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { focusOrigin } from './focus-origin';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function render(ui: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(ui));
}

describe('focusOrigin', () => {
  it('fora de menu, é o elemento em foco; sem foco em elemento, o body', () => {
    render(<button type="button">Salvar</button>);
    const button = document.querySelector('button')!;
    button.focus();
    expect(focusOrigin()).toBe(button);
    button.blur();
    expect(focusOrigin()).toBe(document.body);
  });

  it('no item de um menu, é o botão que abriu o menu', async () => {
    render(
      <Menu>
        <MenuTrigger asChild>
          <button type="button" aria-label="Mais ações da tabela">
            …
          </button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem>Excluir tabela…</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Mais ações da tabela"]')!;
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const item = document.querySelector<HTMLElement>('[role="menuitem"]')!;
    item.focus();
    expect(document.activeElement).toBe(item);
    expect(focusOrigin()).toBe(trigger);
  });
});
