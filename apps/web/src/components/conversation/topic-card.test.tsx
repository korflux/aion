// O bloco do assunto por estado: em andamento conta as etapas e oferece Ver etapas e Desfazer; desfeito diz se saiu da agenda; encerrado fica só como texto.
import type { TopicCard } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TopicCardView } from './topic-card';

vi.mock('@/components/settings/settings-provider', () => ({ useOwnerTimeZone: () => 'America/Sao_Paulo' }));
vi.mock('@/lib/session-context', () => ({ useSession: () => ({ csrfToken: 'csrf' }) }));

const step = (id: number, dueAt: string, status: 'pending' | 'done' | 'cancelled' = 'pending') => ({ id: `7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e0${id}`, what: `Etapa ${id}`, dueAt, status });
const card: TopicCard = {
  type: 'topic_noted', topicId: '7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e09', title: 'Viagem para Londrina', status: 'active', startsAt: '2026-12-31T02:15:00.000Z', calendar: 'created', source: 'conversation',
  steps: [step(1, '2026-12-28T22:00:00.000Z'), step(2, '2026-12-31T13:00:00.000Z')],
};
const html = (extra: Partial<TopicCard>) => renderToStaticMarkup(<TopicCardView card={{ ...card, ...extra }} bot={{ id: 'b', name: 'Jessy' }} />);

describe('bloco do assunto', () => {
  it('em andamento mostra agenda, etapas, quando começa e as ações', () => {
    const text = html({});
    for (const part of ['Vai cuidar: Viagem para Londrina', 'Na agenda · 2 etapas, começa segunda, 28/12', 'Ver etapas', 'Desfazer']) expect(text).toContain(part);
    expect(html({ calendar: 'none' })).not.toContain('Na agenda');
    expect(html({ steps: [step(1, '2026-12-28T22:00:00.000Z', 'done'), card.steps[1]!] })).toContain('1 etapa, próxima quinta, 31/12');
  });
  it('desfeito diz o que houve com a agenda, e o encerrado não tem ação', () => {
    expect(html({ status: 'cancelled' })).toContain('Não vai cuidar. Continua na agenda');
    expect(html({ status: 'cancelled', source: 'email', calendar: 'removed' })).toContain('saiu da agenda');
    expect(html({ status: 'done' })).toContain('Cuidou: Viagem para Londrina');
    for (const status of ['cancelled', 'done'] as const) expect(html({ status })).not.toContain('<button');
  });
});
