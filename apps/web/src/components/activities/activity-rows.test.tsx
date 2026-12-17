// Prova da Faísca nas linhas de Atividades (phase 5, A1 e A2): o avatar de 24 px de cada linha é a Faísca PARADA, na cor do agente, no estado
// que a função única `mascotStateOfRunStatus` dá ao status da execução, e é decorativa, com o estado dito em texto. Renderização no servidor, sem DOM; o visual (tamanho,
// contraste) é provado no navegador (E2E e captura).
import { RUN_STATUSES, RUN_STATUS_LABELS, mascotStateOfRunStatus, type RecentActivity, type RunStatus } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RecentRow } from './activity-rows';

const BOT = { id: '8f0c2f4e-5f5f-4f7a-9d7e-1f8a6a1d0001', name: 'Alfa', color: '#FB923C', archived: false };
const NOW = Date.parse('2026-10-04T12:00:00.000Z');

const recent = (status: RunStatus, owner: Pick<RecentActivity, 'bot'> = { bot: BOT }): RecentActivity => ({
  runId: '7',
  ...owner,
  routineName: null,
  status,
  createdAt: '2026-10-04T11:58:00.000Z',
  messageId: '70',
});

const renderRecent = (item: RecentActivity): string => renderToStaticMarkup(<RecentRow item={item} now={NOW} stopping={false} onStop={() => undefined} />);

/** O que o HTML guarda de cada Faísca da linha (atributos do `<svg class="faisca">`). */
function faiscas(html: string) {
  return [...html.matchAll(/<svg[^>]*class="faisca[^"]*"[^>]*>/g)].map((match) => {
    const tag = match[0];
    return {
      state: /data-state="(\w+)"/.exec(tag)?.[1],
      detail: /data-detail="(\w+)"/.exec(tag)?.[1],
      size: Number(/width="(\d+)"/.exec(tag)?.[1]),
      body: /--faisca-body:([^;"]+)/.exec(tag)?.[1],
      still: tag.includes('data-still'),
      enter: tag.includes('data-enter'),
      looking: tag.includes('data-look'),
      decorative: tag.includes('aria-hidden="true"') && !tag.includes('role='),
    };
  });
}

describe('execuções recentes', () => {
  it('cada linha de bot tem a Faísca de 24 px parada, na cor do bot', () => {
    expect(faiscas(renderRecent(recent('completed')))).toEqual([
      { state: 'done', detail: 'small', size: 24, body: '#FB923C', still: true, enter: false, looking: false, decorative: true },
    ]);
  });

  it('o estado da Faísca vem do status da execução pela função única, em todos os status', () => {
    const expected: Record<RunStatus, string> = {
      queued: 'idle',
      running: 'working',
      waiting_approval: 'waiting',
      completed: 'done',
      failed: 'error',
      expired: 'error',
      limit_reached: 'error',
      interrupted: 'idle',
      cancelled: 'idle',
    };
    for (const status of RUN_STATUSES) {
      const [faisca] = faiscas(renderRecent(recent(status)));
      expect(faisca?.state, status).toBe(expected[status]);
      expect(faisca?.state, `${status} pela função única`).toBe(mascotStateOfRunStatus(status));
      expect(faisca?.still, `${status} parada`).toBe(true); // lista não anima: nem o trabalhando
    }
  });

  it('o estado continua dito em texto: o selo do status da execução, e a Faísca não leva nome próprio', () => {
    for (const status of RUN_STATUSES) {
      const html = renderRecent(recent(status));
      expect(html, status).toContain(`>${RUN_STATUS_LABELS[status]}</span>`);
      expect(html).not.toContain('role="img"');
    }
  });
});
