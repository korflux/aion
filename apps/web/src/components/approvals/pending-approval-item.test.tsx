// Prova do cartão da pendência respondível (Início, tela Aprovações abaixo de 1024 px e aba Aprovações do perfil): a Faísca aguardando, parada, na cor do agente;
// a conta do conector (phase 13, A9) e o doc que a exclusão apagaria (A35) na linha abaixo da ação, com os textos do cartão da conversa ("Conta: <nome>",
// "Doc: <título>"), e o prazo por último. Renderização no servidor, sem DOM; responder e o desenho em cada largura são provados no E2E.
import type { PendingActivity } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionProvider } from '@/lib/session-context';
import { PendingApprovalItem, pendingDetailParts } from './pending-approval-item';

const SESSION = { csrfToken: 'csrf', sessionId: 's1', expiresAt: '2030-01-01T00:00:00.000Z' } as unknown as Parameters<typeof SessionProvider>[0]['session'];
const BOT = { id: '8f0c2f4e-5f5f-4f7a-9d7e-1f8a6a1d0001', name: 'Alfa', color: '#FB923C', archived: false };
const NOW = Date.parse('2026-10-04T12:00:00.000Z');
const pending: PendingActivity = {
  approvalId: '3',
  runId: '7',
  bot: BOT,
  actionLabel: 'Send Email · Gmail',
  expiresAt: '2026-10-05T12:00:00.000Z',
  messageId: '31',
};

const render = (item: PendingActivity): string =>
  renderToStaticMarkup(
    <SessionProvider session={SESSION}>
      <PendingApprovalItem item={item} onDone={() => undefined} showAgent />
    </SessionProvider>,
  );

describe('cartão da pendência', () => {
  it('mostra a Faísca aguardando, parada, na cor do agente, a ação e as duas respostas', () => {
    const html = render(pending);
    const faisca = /<svg[^>]*class="faisca[^"]*"[^>]*>/.exec(html)?.[0] ?? '';
    expect(faisca).toContain('data-state="waiting"');
    expect(faisca).toContain('data-still');
    expect(faisca).toContain('--faisca-body:#FB923C');
    expect(html).toContain('Send Email · Gmail');
    expect(html).toContain('Permitir uma vez');
    expect(html).toContain('Negar');
    expect(html).toContain('href="/bots/8f0c2f4e-5f5f-4f7a-9d7e-1f8a6a1d0001?mensagem=31"');
  });

  it('mostra a conta do conector da ação (nome do dono ou rótulo automático), e a sem conta fica sem a parte (phase 13, A9)', () => {
    expect(pendingDetailParts({ ...pending, accountLabel: 'Pessoal' }, NOW)[0]).toBe('Conta: Pessoal');
    expect(pendingDetailParts({ ...pending, accountLabel: 'Gmail · ca_…1a2b' }, NOW)[0]).toBe('Conta: Gmail · ca_…1a2b');
    // Pendência de ação sem conta (as categorias de tabelas) ou anterior à phase: só o prazo.
    expect(pendingDetailParts(pending, NOW)).toHaveLength(1);
    expect(render({ ...pending, accountLabel: 'Pessoal' })).toContain('Conta: Pessoal');
  });

  // A35 (decisão 23, phase 14): a exclusão de doc mostra o título do doc, vindo pronto do servidor; sem título (conector, tabela, pendência antiga), nenhuma parte.
  it('mostra o título do doc da exclusão no texto do cartão da conversa, antes do prazo, e as demais seguem sem ele (A35)', () => {
    const doc: PendingActivity = { ...pending, actionLabel: 'Excluir doc', docTitle: 'Plano' };
    const parts = pendingDetailParts(doc, NOW);
    expect(parts.slice(0, -1)).toEqual(['Doc: Plano']);
    expect(parts.at(-1)).toMatch(/^Expira em /);
    expect(pendingDetailParts({ ...doc, accountLabel: 'Pessoal' }, NOW).slice(0, -1)).toEqual(['Conta: Pessoal', 'Doc: Plano']);
    // O título é texto do doc: nunca interpretado como marcação.
    expect(render({ ...doc, docTitle: 'Plano <b>x</b>' })).toContain('Doc: Plano &lt;b&gt;x&lt;/b&gt;');
    expect(render(pending)).not.toContain('Doc:');
  });
});
