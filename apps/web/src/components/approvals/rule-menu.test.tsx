// @vitest-environment jsdom
// Prova do seletor de regra do desktop (W9 do plano do web): o menu abre com a regra atual marcada e, enquanto a regra é salva, o gatilho segue focável
// (`aria-disabled`, sem `disabled`, para não perder o foco que o menu devolve ao fechar) e o menu não abre; escolhida pelo teclado, a regra salva fecha o menu sem
// reabri-lo e devolve o foco ao seletor. O desenho e o fluxo com a API são do E2E (`e2e/approvals.spec.ts`).
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleMenu } from './rule-sheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS = [
  { value: 'allow', label: 'Permitir' },
  { value: 'ask', label: 'Perguntar' },
  { value: 'deny', label: 'Negar' },
] as const;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function render(disabled: boolean) {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(<RuleMenu label="Regra de Enviar" options={[...OPTIONS]} value="allow" onChange={() => undefined} disabled={disabled} />));
  return document.querySelector<HTMLButtonElement>('button[aria-label="Regra de Enviar: Permitir"]')!;
}

async function pressEnter(trigger: HTMLButtonElement) {
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

/** Como as telas de regras: escolher marca a regra como salvando (`disabled`) até a resposta, e só então troca o valor. */
function Saving() {
  const [value, setValue] = useState<'allow' | 'ask' | 'deny'>('allow');
  const [saving, setSaving] = useState(false);
  const change = (next: 'allow' | 'ask' | 'deny') => {
    setSaving(true);
    setTimeout(() => {
      setValue(next);
      setSaving(false);
    }, 20);
  };
  return <RuleMenu label="Regra de Enviar" options={[...OPTIONS]} value={value} onChange={change} disabled={saving} />;
}

describe('RuleMenu', () => {
  it('abre o menu com a regra atual marcada', async () => {
    const trigger = render(false);
    expect(trigger.disabled).toBe(false);
    expect(trigger.hasAttribute('aria-disabled')).toBe(false);
    await pressEnter(trigger);
    const items = [...document.querySelectorAll('[role="menuitemradio"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Permitir', 'Perguntar', 'Negar']);
    expect(items[0]?.getAttribute('aria-checked')).toBe('true');
  });

  it('salvando, o gatilho segue focável com aria-disabled e o menu não abre', async () => {
    const trigger = render(true);
    expect(trigger.disabled).toBe(false);
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    await pressEnter(trigger);
    expect(document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(0);
  });

  it('escolhida pelo teclado, a regra é salva, o menu fecha sem reabrir e o foco volta ao seletor com a regra nova', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(<Saving />));
    const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Regra de Enviar: "]')!;
    trigger().focus();
    await pressEnter(trigger());
    const ask = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')][1]!;
    await act(async () => {
      ask.focus();
      ask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(trigger().getAttribute('aria-label')).toBe('Regra de Enviar: Perguntar');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });
});
