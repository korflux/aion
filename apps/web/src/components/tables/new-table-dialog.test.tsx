// @vitest-environment jsdom
// Prova do diálogo "Nova tabela" (antes na área Artefatos, hoje aberto pela Biblioteca do agente) com o DOM real (jsdom) e a API trocada por um servidor FALSO na
// fronteira `fetch`: o `apiFetch` roda de verdade, então CSRF, `operationId` e o caminho também são provados. Casos: cria associada ao bot escolhido e abre a página
// própria da tabela; sem nome ou sem bot não envia nada e só oferece bots ativos; parte do agente de partida ou do único ativo; sem bot ativo explica e não cria.
import type { BotList, DataTable, SessionInfo } from '@aion/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/lib/session-context';
import { NewTableDialog } from './new-table-dialog';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const SESSION: SessionInfo = { owner: { email: 'dono@example.com' }, sessionId: '5b1f9c0e-3c1d-4f6e-8a7b-2d4e6f8a0b1c', csrfToken: 'csrf-token-de-teste' };
type Bot = BotList['bots'][number];
const bot = (id: string, name: string, archivedAt: string | null = null): Bot =>
  ({ id, name, color: '#60A5FA', archivedAt, runState: 'idle', unread: false, preview: 'Sem novidades' }) as unknown as Bot;
const ANA = bot('11111111-1111-4111-8111-111111111111', 'Ana');
const BETO = bot('22222222-2222-4222-8222-222222222222', 'Beto');
const OLD = bot('33333333-3333-4333-8333-333333333333', 'Velho', '2026-10-01T10:00:00.000Z');

type Call = { method: string; path: string; body: unknown; csrf: string | null };
let calls: Call[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method: init?.method ?? 'GET', path: url.pathname, body, csrf: headers['x-csrf-token'] ?? null });
      const created: DataTable = { id: '44444444-4444-4444-8444-444444444444', name: 'Catálogo', description: '', version: 1, schemaVersion: 1, columns: [], botIds: [] };
      return new Response(JSON.stringify(created), { status: 201, headers: { 'content-type': 'application/json' } });
    }),
  );
});

const mounted: Array<{ root: ReturnType<typeof createRoot>; container: HTMLElement }> = [];
afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
  vi.unstubAllGlobals();
  router.push.mockReset();
});

async function open(bots: Bot[], defaultBotId = '') {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () =>
    root.render(
      <SessionProvider session={SESSION}>
        <NewTableDialog bots={bots} defaultBotId={defaultBotId} onClose={() => undefined} />
      </SessionProvider>,
    ),
  );
}

const doNow = (action: () => void) => act(async () => action());
const button = (name: string) => [...document.body.querySelectorAll('button')].find((item) => item.textContent?.trim() === name)!;
const field = <T extends HTMLElement>(id: string) => document.body.querySelector<T>(`#${id}`)!;
function write(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  return doNow(() => element.dispatchEvent(new Event('input', { bubbles: true })));
}
function choose(element: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(element, value);
  return doNow(() => element.dispatchEvent(new Event('change', { bubbles: true })));
}

describe('"Nova tabela"', () => {
  it('cria associada ao bot escolhido, com recibo e CSRF, e abre a página própria da tabela', async () => {
    await open([ANA, BETO, OLD]);
    await write(field<HTMLInputElement>('nova-tabela-nome'), '  Catálogo ');
    await write(field<HTMLTextAreaElement>('nova-tabela-descricao'), 'Itens de teste');
    await choose(field<HTMLSelectElement>('nova-tabela-bot'), BETO.id);
    await doNow(() => button('Criar tabela').click());
    await act(async () => {
      await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith('/tabelas/44444444-4444-4444-8444-444444444444'));
    });
    const post = calls.find((call) => call.method === 'POST');
    expect(post?.path).toBe(`/api/bots/${BETO.id}/tables`);
    expect(post?.body).toEqual({ name: 'Catálogo', description: 'Itens de teste', columns: [], operationId: expect.any(String) });
    expect(post?.csrf).toBe(SESSION.csrfToken);
  });

  it('sem nome ou sem bot não envia nada e só oferece bots ativos', async () => {
    await open([ANA, BETO, OLD]);
    const select = field<HTMLSelectElement>('nova-tabela-bot');
    expect([...select.options].map((option) => option.textContent)).toEqual(['Escolha um agente', 'Ana', 'Beto']);
    expect(button('Criar tabela').disabled).toBe(true);
    await write(field<HTMLInputElement>('nova-tabela-nome'), 'Sem bot ainda');
    expect(button('Criar tabela').disabled).toBe(true);
    await choose(select, ANA.id);
    expect(button('Criar tabela').disabled).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('parte do agente de partida (o da Biblioteca) e, sem ele, do único bot ativo', async () => {
    await open([ANA, BETO, OLD], BETO.id);
    expect(field<HTMLSelectElement>('nova-tabela-bot').value).toBe(BETO.id);
    for (const { root, container } of mounted.splice(0)) {
      await act(async () => root.unmount());
      container.remove();
    }
    await open([ANA, OLD]);
    expect(field<HTMLSelectElement>('nova-tabela-bot').value).toBe(ANA.id);
  });

  it('sem nenhum bot ativo explica que é preciso criar um agente e não deixa criar', async () => {
    await open([OLD]);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('Crie um agente');
    await write(field<HTMLInputElement>('nova-tabela-nome'), 'Sem dono');
    expect(button('Criar tabela').disabled).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
