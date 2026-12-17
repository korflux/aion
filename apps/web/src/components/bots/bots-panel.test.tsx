// Prova da lista do painel de agentes (phase 18, A25; W2 do plano do web): o HTML de `BotsPanel` no servidor, com o store trocado por bots fixos. Cada bot é UM link (`AgentRow`) com a
// Faísca, o nome, a prévia e a bolinha de não lido; o estado só fica à vista trabalhando, aguardando ou com erro (no desktop abrindo a segunda linha, como no catálogo do
// web; no celular, num selo), e nos demais estados o texto é só do leitor de tela (`sr-only`). O desenho em 1440 e 375 px e o ao vivo são do E2E
// (`e2e/bots.spec.ts`). Renderização no servidor, sem DOM.
import type { BotSummary } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BotsPanel } from './bots-panel';

const state = vi.hoisted(() => ({ bots: [] as unknown[] }));
vi.mock('next/navigation', () => ({ usePathname: () => '/bots/zz' }));
vi.mock('./bots-store', async (importOriginal) => ({ ...(await importOriginal<typeof import('./bots-store')>()), useLiveBots: () => ({ status: 'ready', bots: state.bots }) }));

const bot = (id: string, name: string, runState: BotSummary['runState'], color: string): BotSummary => ({ id, name, color, runState, archivedAt: null, unread: false, preview: `Prévia de ${name}` }) as unknown as BotSummary;

describe('lista de bots (A25)', () => {
  state.bots = [bot('1', 'Ocioso', 'idle', '#4ADE80'), bot('2', 'Trabalhador', 'working', '#60A5FA'), bot('3', 'Aguardador', 'waiting', '#FB923C'), bot('4', 'Falhou', 'error', '#F87171'), bot('5', 'Concluiu', 'done', '#FBBF24')];
  const html = renderToStaticMarkup(<BotsPanel />);
  const rows = [...html.matchAll(/<li><a [^>]*>(.*?)<\/a><\/li>/g)].map((match) => match[1] ?? '');

  it('uma linha por bot, cada uma com a Faísca na cor dele e o nome', () => {
    expect(rows).toHaveLength(5);
    for (const [index, color] of ['#4ADE80', '#60A5FA', '#FB923C', '#F87171', '#FBBF24'].entries()) {
      expect(rows[index]).toContain('class="faisca');
      expect(rows[index]).toContain(color);
    }
    expect(rows[0]).toContain('>Ocioso<');
  });

  it('o nome e a prévia ficam em duas linhas, uma sobre a outra, e o nome não divide a linha com o estado', () => {
    // Nome e prévia são irmãos numa coluna (`flex-col`), cada um com reticências; no desktop o estado abre a linha da prévia, e o selo do celular fica fora dela.
    for (const [index, name, state] of [[2, 'Aguardador', 'Aguardando aprovação'], [3, 'Falhou', 'Última execução falhou']] as const) {
      expect(rows[index]).toMatch(
        new RegExp(`flex-col"><span class="truncate[^"]*">${name}</span><span class="truncate[^"]*"><span class="max-md:hidden"><span class="[^"]*">${state}</span><span aria-hidden="true"> · </span></span>Prévia de ${name}</span></span>`),
      );
    }
    expect(rows[0]).toMatch(/flex-col"><span class="truncate[^"]*">[^<]+<\/span><span class="truncate[^"]*">Prévia de [^<]+<\/span><\/span>/);
  });

  it('no desktop o estado de exceção abre a segunda linha na cor dele; no celular é um selo, só abaixo de 768 px', () => {
    const line = (row: string, text: string, tone: string) => new RegExp(`<span class="max-md:hidden"><span class="${tone}">${text}</span>`).test(row);
    expect(line(rows[1] ?? '', 'Trabalhando…', 'text-fg'), 'Trabalhando').toBe(true);
    expect(line(rows[2] ?? '', 'Aguardando aprovação', 'text-warning'), 'Aguardando').toBe(true);
    expect(line(rows[3] ?? '', 'Última execução falhou', 'text-danger'), 'Erro').toBe(true);
    const badge = (row: string, text: string) => new RegExp(`<span class="[^"]*md:hidden[^"]*"><span class="(?![^"]*sr-only)[^"]*">(?:<span[^>]*></span>)?${text}</span>`).test(row);
    expect(badge(rows[1] ?? '', 'Trabalhando'), 'Trabalhando').toBe(true);
    expect(badge(rows[2] ?? '', 'Aguardando'), 'Aguardando').toBe(true);
    expect(badge(rows[3] ?? '', 'Erro'), 'Erro').toBe(true);
    for (const [index, text] of [[0, 'Livre'], [4, 'Concluiu agora']] as const) {
      expect(new RegExp(`<span class="[^"]*sr-only[^"]*">${text}</span>`).test(rows[index] ?? ''), text).toBe(true);
      expect(rows[index], text).not.toMatch(/Trabalhando|Aguardando|Erro/);
    }
  });
});
