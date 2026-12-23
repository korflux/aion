// A linha do acompanhamento por estado: pendente oferece Desfazer, cancelado diz que foi, e o que já aconteceu fica só como texto.
import type { FollowUpCard } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FollowUpCardView } from './follow-up-card';

vi.mock('@/components/settings/settings-provider', () => ({ useOwnerTimeZone: () => 'America/Sao_Paulo' }));
vi.mock('@/lib/session-context', () => ({ useSession: () => ({ csrfToken: 'csrf' }) }));

const card = (status: FollowUpCard['status']): FollowUpCard => ({ type: 'follow_up_noted', followUpId: '7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e02', subject: 'Depois da consulta', dueAt: '2030-01-10T21:00:00.000Z', status });
const html = (status: FollowUpCard['status']) => renderToStaticMarkup(<FollowUpCardView card={card(status)} botId="b" />);

describe('linha do acompanhamento', () => {
  it('pendente mostra assunto, hora no fuso do dono e Desfazer; cancelado e encerrado não oferecem ação', () => {
    expect(html('pending')).toContain('Vai acompanhar: Depois da consulta, 10/01 18:00');
    expect(html('pending')).toContain('Desfazer');
    expect(html('cancelled')).toContain('Acompanhamento cancelado');
    expect(html('done')).toContain('Vai acompanhar: Depois da consulta');
    for (const status of ['cancelled', 'done'] as const) expect(html(status)).not.toContain('<button');
  });
});
