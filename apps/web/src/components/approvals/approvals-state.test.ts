// Prova das funções puras da tela Aprovações e do cartão de aprovação: busca ignorando acentos e maiúsculas, agrupamento por app, o
// tempo restante exibido no cartão e o número do badge.
import type { ActionRuleView } from '@aion/shared';
import { describe, expect, it } from 'vitest';
import { badgeText, filterActions, formatExpiry, groupByApp } from './approvals-state';

const action = (slug: string, label: string, appSlug: string, appName: string): ActionRuleView => ({
  action: slug,
  label,
  appSlug,
  appName,
  globalRule: 'neutral',
  botRules: [],
});

const ACTIONS = [
  action('GMAIL_FETCH_EMAILS', 'Fetch Emails · Gmail', 'gmail', 'Gmail'),
  action('GMAIL_SEND_EMAIL', 'Send Email · Gmail', 'gmail', 'Gmail'),
  action('GOOGLECALENDAR_CRIAR_EVENTO', 'Criar evento · Google Agenda', 'googlecalendar', 'Google Agenda'),
];

describe('busca e agrupamento das ações', () => {
  it('a busca exige todas as palavras e ignora maiúsculas e acentos; vazia devolve tudo', () => {
    expect(filterActions(ACTIONS, '')).toHaveLength(3);
    expect(filterActions(ACTIONS, '   ')).toHaveLength(3);
    expect(filterActions(ACTIONS, 'send').map((item) => item.action)).toEqual(['GMAIL_SEND_EMAIL']);
    expect(filterActions(ACTIONS, 'GMAIL fetch').map((item) => item.action)).toEqual(['GMAIL_FETCH_EMAILS']);
    expect(filterActions(ACTIONS, 'AGENDA criar')).toHaveLength(1);
    expect(filterActions(ACTIONS, 'criár evênto')).toHaveLength(1); // acentos não atrapalham
    expect(filterActions(ACTIONS, 'google gmail')).toEqual([]); // todas as palavras precisam casar
  });

  it('agrupa por app mantendo a ordem de chegada', () => {
    expect(groupByApp(ACTIONS).map((group) => [group.appName, group.actions.length])).toEqual([
      ['Gmail', 2],
      ['Google Agenda', 1],
    ]);
    expect(groupByApp([])).toEqual([]);
  });
});

describe('tempo restante e badge', () => {
  const NOW = Date.parse('2026-10-01T12:00:00.000Z');
  const inMs = (ms: number) => new Date(NOW + ms).toISOString();

  it('monta "Expira em" com horas cheias, depois minutos, e "Expirou" passado o prazo', () => {
    expect(formatExpiry(inMs(24 * 3_600_000), NOW)).toBe('Expira em 24 h');
    expect(formatExpiry(inMs(23 * 3_600_000 + 59 * 60_000), NOW)).toBe('Expira em 23 h');
    expect(formatExpiry(inMs(60 * 60_000), NOW)).toBe('Expira em 1 h');
    expect(formatExpiry(inMs(59 * 60_000 + 1), NOW)).toBe('Expira em 1 h'); // 59 min e 1 ms arredonda para 60 min
    expect(formatExpiry(inMs(45 * 60_000), NOW)).toBe('Expira em 45 min');
    expect(formatExpiry(inMs(5_000), NOW)).toBe('Expira em 1 min');
    expect(formatExpiry(inMs(0), NOW)).toBe('Expirou');
    expect(formatExpiry(inMs(-1), NOW)).toBe('Expirou');
    expect(formatExpiry('data inválida', NOW)).toBe('Expirou');
  });

  it('o badge some em zero e vira "9+" acima de 9', () => {
    expect([0, -1].map(badgeText)).toEqual([null, null]);
    expect([1, 3, 9].map(badgeText)).toEqual(['1', '3', '9']);
    expect([10, 99].map(badgeText)).toEqual(['9+', '9+']);
  });
});
