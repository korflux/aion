// Prova da forma do perfil do agente (plano "agentes com perfil", passo 5): o HTML de `ProfilePanel` no servidor, com o store de bots e o de rotinas trocados por
// valores fixos. A Faísca do perfil é viva (A4) e fica no halo na cor do agente (A5); o nome e o estado vêm em texto; as quatro abas são só ícone com nome
// acessível, na ordem Alma, Tarefas, Aprovações e Biblioteca; a aba aberta de início é a Alma (M3 do plano do celular), e a de Tarefas, aberta pelo `?aba=`, mostra
// as tarefas do próprio agente. As leituras das outras abas, o
// "Permitir uma vez" e "Negar" e o Desfazer da Alma são do E2E (`e2e/agent-profile.spec.ts`). Renderização no servidor, sem DOM.
import type { Bot, BotSummary, RoutineView } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ProfilePanel } from './profile-panel';

const state = vi.hoisted(() => ({ bots: [] as unknown[], routines: [] as unknown[] }));
vi.mock('@/components/bots/bots-store', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/components/bots/bots-store')>()), useLiveBots: () => ({ status: 'ready', bots: state.bots }) }));
vi.mock('@/components/routines/routines-store', () => ({ useRoutines: () => ({ status: 'ready', routines: state.routines }) }));
vi.mock('@/components/settings/settings-provider', () => ({ useAppSettings: () => ({ load: { status: 'ready', saved: { timeZone: 'America/Sao_Paulo' } } }) }));
vi.mock('@/lib/session-context', () => ({ useSession: () => ({ csrfToken: 'csrf' }) }));
// O lápis leva ao editor na seção Agentes do modal de Configurações, montado sobre a tela atual (a conversa do agente).
vi.mock('next/navigation', () => ({ usePathname: () => '/bots/x', useSearchParams: () => new URLSearchParams() }));

const BOT = { id: '7c1b0b9e-3b7a-4a4e-9a55-0d8f0f5a1e01', name: 'Nina', color: '#F472B6', archivedAt: null } as unknown as Bot;
const OTHER = '0b4e9c3a-2f1d-4c7e-8a6b-5d3f1e9c7a20';
const routine = (id: string, name: string, botId: string, status: RoutineView['status']): RoutineView =>
  ({ id, name, status, bot: { id: botId, name: 'x', color: '#000000', archived: false }, nextRunAt: null, timezone: 'America/Sao_Paulo' }) as unknown as RoutineView;

const html = (initialTab?: 'alma' | 'tarefas'): string =>
  renderToStaticMarkup(
    <TooltipProvider>
      <ProfilePanel bot={BOT} variant="panel" onClose={() => undefined} artifactHref={({ type, id }) => `?artefato=${type}:${id}`} initialTab={initialTab} />
    </TooltipProvider>,
  );

describe('perfil do agente', () => {
  beforeEach(() => {
    state.bots = [{ ...BOT, runState: 'idle', unread: false, preview: '' } as unknown as BotSummary];
    state.routines = [routine('r1', 'Roteiros da semana', BOT.id, 'active'), routine('r2', 'De outro agente', OTHER, 'active'), routine('r3', 'Encerrada', BOT.id, 'completed')];
  });

  it('a Faísca é viva (sem `data-still`) dentro do halo na cor do agente, com o nome e o estado em texto', () => {
    const out = html();
    const svg = out.match(/<svg[^>]*class="faisca[^"]*"[^>]*>/)?.[0] ?? '';
    expect(svg).not.toContain('data-still');
    expect(out).toMatch(/class="profile-halo[^"]*"[^>]*style="--bot:#F472B6/);
    expect(out).toContain('>Nina</h2>');
    expect(out).toContain('Livre');
    expect(out).toContain('aria-label="Editar Nina"');
    expect(out.match(/<a aria-label="Editar Nina"[^>]*href="([^"]*)"/)?.[1]).toBe(`/bots/x?config=agentes&amp;agente=${BOT.id}`);
    expect(out).toContain('aria-label="Fechar perfil"');
  });

  it('quatro abas só com ícone e nome acessível, na ordem do design; Alma aberta por padrão (M3)', () => {
    const tabs = [...html().matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((match) => match[0]);
    expect(tabs.map((tab) => tab.match(/aria-label="([^"]+)"/)?.[1])).toEqual(['Alma', 'Tarefas', 'Aprovações', 'Biblioteca']);
    expect(tabs.map((tab) => tab.includes('aria-selected="true"'))).toEqual([true, false, false, false]);
  });

  it('`initialTab` abre outra aba (a folha do perfil da conversa leva direto a ela)', () => {
    const tabs = [...html('tarefas').matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((match) => match[0]);
    expect(tabs.map((tab) => tab.includes('aria-selected="true"'))).toEqual([false, true, false, false]);
  });

  it('a aba Tarefas lista só as tarefas ativas ou pausadas do próprio agente, com o link para cada uma', () => {
    const out = html('tarefas');
    expect(out).toContain('Roteiros da semana');
    expect(out).toContain(`href="/bots/${BOT.id}/tarefas/r1"`);
    expect(out).not.toContain('De outro agente');
    expect(out).not.toContain('Encerrada');
    expect(out).toContain('1 ativa');
  });

  it('com o agente aguardando, a aba Aprovações avisa no nome acessível e o estado diz em texto', () => {
    state.bots = [{ ...BOT, runState: 'waiting', unread: false, preview: '' } as unknown as BotSummary];
    const out = html();
    expect(out).toContain('aria-label="Aprovações, aguardando você"');
    expect(out).toContain('Aguardando aprovação');
  });
});
