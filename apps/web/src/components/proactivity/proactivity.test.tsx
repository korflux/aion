// Prova da seção Proatividade em cada estado, com o HTML do servidor: ligada mostra o nível com a faixa e o limite certos, o silêncio e as fontes; desligada ou sem
// resposta mostra o nível em 0, avisa o que desligar faz e esconde o resto. Arrastar, gravar e a pergunta do Início são do E2E (`e2e/proactivity.spec.ts`).
import type { ProactivitySettings } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProactivityForm } from './proactivity-settings';
import { DecisionList } from './recent-decisions';

const html = (patch: Partial<ProactivitySettings>): string =>
  renderToStaticMarkup(<ProactivityForm settings={{ enabled: true, level: 5, quietFrom: '22:00', quietTo: '08:00', email: false, calendar: false, ...patch }} save={() => undefined} />);

describe('DecisionList', () => {
  const now = new Date('2026-12-23T18:00:00Z');
  const item = { id: '00000000-0000-4000-8000-000000000001', bot: { id: '00000000-0000-4000-8000-0000000000b1', name: 'Lia', color: '#F472B6' }, outcome: 'spoke' as const, reason: 'Compromisso perto', messageId: '42', at: '2026-12-23T17:20:00.000Z' };
  const list = (items: Parameters<typeof DecisionList>[0]['items']) => renderToStaticMarkup(<DecisionList items={items} timeZone="America/Sao_Paulo" now={now} />);

  it('diz quem falou ou calou, quando e por quê; só a fala leva à mensagem', () => {
    const out = list([item, { ...item, id: '00000000-0000-4000-8000-000000000002', outcome: 'silent', reason: null, messageId: null, at: '2026-12-22T12:40:00.000Z' }]);
    expect(out).toContain('Lia falou');
    expect(out).toContain('Hoje, 14:20 · Compromisso perto');
    expect(out).toContain('href="/bots/00000000-0000-4000-8000-0000000000b1?mensagem=42"');
    expect(out).toContain('Lia ficou em silêncio');
    expect(out).toContain('Ontem, 09:40<');
    expect(out.match(/<a /g)).toHaveLength(1);
  });

  it('sem decisões, explica o que vai aparecer', () => {
    expect(list([])).toContain('Nada por enquanto.');
  });
});

describe('ProactivityForm', () => {
  it.each([
    [1, 'Só o essencial', 'Até 1 mensagem por dia, somando os agentes'],
    [5, 'Equilibrado', 'Até 3 mensagens por dia, somando os agentes'],
    [6, 'Equilibrado', 'Até 4 mensagens por dia, somando os agentes'],
    [10, 'Muito presente', 'Até 10 mensagens por dia, somando os agentes'],
  ])('ligada no nível %i diz a faixa e o limite', (level, band, limit) => {
    const out = html({ level });
    expect(out).toContain(`aria-valuetext="${level}, ${band}"`);
    expect(out).toContain(limit);
    expect(out).toContain('Não falar entre');
    expect(out).toContain('aria-label="Olhar o e-mail"');
  });

  it.each([false, null])('desligada (%s) fica no 0, diz para onde volta e esconde o resto', (enabled) => {
    const out = html({ enabled, level: 7 });
    expect(out).toContain('aria-valuetext="0, Desligado"');
    expect(out).toContain('Nenhuma mensagem por conta própria');
    expect(out).toContain('Ao religar, o nível volta para 7.');
    expect(out).not.toContain('Não falar entre');
    expect(out).not.toContain('Olhar o e-mail');
  });
});
