// Prova do mapa da navegação do celular (phase 5, T6; spec A5 e A6, Suposição 6; M1 do plano do celular): quais telas são abas da barra inferior e para onde "Voltar"
// leva em cada outra tela. O pai é fixo, calculado só do caminho: vale igual com a tela aberta por push, atalho do ícone ou link digitado. Função pura, sem navegador; o comportamento
// renderizado (cabeçalhos e perfil) é provado no E2E em 375 px. Também guarda os redirects de Rotinas, Aprovações e Artefatos, que foram para dentro do agente, e
// das páginas antigas de tabela (`next.config.ts`): o arquivo roda em node, onde o config carrega; o 308 e a query string no HTTP são do E2E.
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';
import { backHrefFor, isTabPath, TAB_PATHS, tabBarFor } from './mobile-nav';
import { destinationFor, hasAgentsPanel } from './nav-destinations';

const BOT = '3f0e6c2e-8b1f-4c53-9d0e-6a5f2d7b9c11';
const ROUTINE = 'c4b8e1f0-2d36-4a7b-9e51-0f3a6d8c5e72';
const TABLE = '9d2c4f6a-1b3e-4d5f-8a7c-6e0b2d4f8a13';
const DOC = '2c9d1a3e-6f1b-4d5a-9a53-0a6f0a1b2c3d';

describe('abas da barra inferior (M1)', () => {
  it('Início, Agentes, Aprovações e Cofre são as abas: têm a barra e nenhum "Voltar"', () => {
    expect(TAB_PATHS).toEqual(['/', '/bots', '/pendencias', '/cofre']);
    for (const path of TAB_PATHS) {
      expect(isTabPath(path), path).toBe(true);
      expect(backHrefFor(path), path).toBeNull();
    }
  });

  it('conversa, perfil, itens abertos e caminhos parecidos não são abas', () => {
    for (const path of [`/bots/${BOT}`, `/bots/${BOT}/perfil`, `/docs/${DOC}`, '/bots/', '/pendencias/x', '/aprovacoes', '/configuracoes/arquivos']) {
      expect(isTabPath(path), path).toBe(false);
    }
  });

  it('Rotinas, o endereço antigo de Aprovações, Artefatos e o Chat geral não têm tela (redirecionam)', () => {
    expect(['/rotinas', '/aprovacoes', '/artefatos', '/chats', '/chat', '/chat/7a1d2b9c-4e55-4f0a-8c3b-1d9e6f0a2b34'].map(backHrefFor)).toEqual([null, null, null, null, null, null]);
  });
});

describe('"Voltar" leva ao pai fixo (Suposição 6)', () => {
  it('a página de uma tabela ou de um doc volta ao Início (o artefato pode ser de vários agentes ou de nenhum)', () => {
    expect([`/tabelas/${TABLE}`, `/docs/${DOC}`].map(backHrefFor)).toEqual(['/', '/']);
  });

  it('as páginas antigas de tabela e de doc e a lista antiga de tabelas do bot já não têm tela (redirecionam) e saíram do mapa', () => {
    for (const path of [`/bots/${BOT}/tabelas`, `/bots/${BOT}/tabelas/${TABLE}`, `/configuracoes/tabelas/${TABLE}`, `/artefatos/tabelas/${TABLE}`, `/artefatos/docs/${DOC}`]) {
      expect(backHrefFor(path), path).toBeNull();
    }
  });

  it('o mapa não casa caminhos parecidos com os de doc e tabela', () => {
    for (const path of ['/docs', '/docs/', '/tabelas', `/tabelas/${TABLE}/extra`, `/docs/${DOC}/versoes`]) expect(backHrefFor(path), path).toBeNull();
  });
  it('a conversa do agente volta ao Início; o editor antigo não tem tela (redireciona para o modal)', () => {
    expect(backHrefFor(`/bots/${BOT}`)).toBe('/');
    expect(backHrefFor(`/bots/${BOT}/editar`)).toBeNull();
  });

  it('o histórico da tarefa volta à tarefa; os endereços antigos de rotina só redirecionam e não têm "Voltar"', () => {
    expect(backHrefFor(`/bots/${BOT}/tarefas/${ROUTINE}/historico`)).toBe(`/bots/${BOT}/tarefas/${ROUTINE}`);
    for (const path of ['/rotinas/nova', `/rotinas/${ROUTINE}`, `/rotinas/${ROUTINE}/historico`]) expect(backHrefFor(path), path).toBeNull();
  });

  it('Configurações não tem rota no mapa: é o modal `?config=`, e as rotas antigas só redirecionam', () => {
    for (const path of ['/configuracoes', '/configuracoes/conexoes', '/configuracoes/conta-e-seguranca']) expect(backHrefFor(path), path).toBeNull();
  });

  it('o perfil volta à conversa, e as páginas do agente voltam ao perfil na aba delas (Início ← conversa ← perfil ← páginas)', () => {
    expect(backHrefFor(`/bots/${BOT}/perfil`)).toBe(`/bots/${BOT}`);
    for (const page of ['memoria', 'alma']) expect(backHrefFor(`/bots/${BOT}/${page}`), page).toBe(`/bots/${BOT}/perfil`);
    for (const page of ['arquivos', 'biblioteca']) expect(backHrefFor(`/bots/${BOT}/${page}`), page).toBe(`/bots/${BOT}/perfil?aba=biblioteca`);
    for (const page of ['tarefas/nova', `tarefas/${BOT}`]) expect(backHrefFor(`/bots/${BOT}/${page}`), page).toBe(`/bots/${BOT}/perfil?aba=tarefas`);
  });

  it('a lista de arquivos volta à seção Atividade e armazenamento do modal', () => {
    expect(backHrefFor('/configuracoes/arquivos')).toBe('/?config=dados');
  });

  it('caminho fora do mapa não tem pai (a tela de erro leva ao Início por conta própria)', () => {
    for (const path of ['/nao-existe', `/bots/${BOT}/outra-coisa`, `/bots/${BOT}/perfil/extra`, '/chats/extra', '/rotinas/']) expect(backHrefFor(path), path).toBeNull();
  });
});

describe('Rotinas, Aprovações e Artefatos foram para dentro do agente (308)', () => {
  const redirects = async () => (await nextConfig.redirects?.()) ?? [];

  it('as listas levam ao Início; doc e tabela, às páginas próprias novas; a lista de tabelas do bot, à Biblioteca dele; a de Configurações, ao modal', async () => {
    const expected: Record<string, string> = {
      '/rotinas': '/',
      '/aprovacoes': '/',
      '/artefatos': '/',
      '/artefatos/docs/:docId': '/docs/:docId',
      '/artefatos/tabelas/:tableId': '/tabelas/:tableId',
      '/bots/:id/tabelas/:tableId': '/tabelas/:tableId',
      '/configuracoes/tabelas/:tableId': '/tabelas/:tableId',
      '/bots/:id/tabelas': '/bots/:id/biblioteca',
      '/configuracoes/tabelas': '/?config=dados',
    };
    const all = await redirects();
    for (const [source, destination] of Object.entries(expected)) {
      expect(all.find((item) => item.source === source), source).toMatchObject({ destination, permanent: true });
    }
  });

  it('a rota de uma rotina não é um 308 (a URL não diz o agente: a página resolve a rotina)', async () => {
    expect((await redirects()).filter((item) => item.source.startsWith('/rotinas/'))).toEqual([]);
  });
});

describe('destino do trilho do desktop (W1 e W2 do plano do web)', () => {
  it('telas de agente e itens abertos marcam Agentes e têm o painel de agentes', () => {
    for (const path of ['/bots', `/bots/${BOT}`, `/bots/${BOT}/perfil`, `/bots/${BOT}/tarefas/${ROUTINE}`, `/docs/${TABLE}`, `/tabelas/${TABLE}`, `/rotinas/${ROUTINE}`]) {
      expect(destinationFor(path), path).toBe('agentes');
      expect(hasAgentsPanel(path), path).toBe(true);
    }
  });

  it('o Início, Aprovações e o Cofre marcam o próprio destino, sem o painel de agentes (a lista do Início fica no corpo)', () => {
    expect(destinationFor('/')).toBe('inicio');
    expect(destinationFor('/pendencias')).toBe('aprovacoes');
    expect(destinationFor('/cofre')).toBe('cofre');
    for (const path of ['/', '/pendencias', '/cofre']) expect(hasAgentsPanel(path), path).toBe(false);
  });

  it('Ajustes é o modal: a lista de arquivos de Configurações e rotas fora do mapa não marcam destino', () => {
    for (const path of ['/configuracoes/arquivos', '/chat', '/aprovacoes', '/botsx']) expect(destinationFor(path), path).toBeNull();
  });
});

describe('barra inferior nas telas de navegação (UI-01, revista em 2026-12-13)', () => {
  it('as abas, as leituras do perfil e os artefatos têm a barra, com a aba do pai ativa', () => {
    const cases: [string, ReturnType<typeof tabBarFor>][] = [
      ['/', 'inicio'],
      ['/bots', 'agentes'],
      ['/pendencias', 'aprovacoes'],
      ['/cofre', 'cofre'],
      [`/bots/${BOT}/perfil`, 'agentes'],
      [`/bots/${BOT}/alma`, 'agentes'],
      [`/bots/${BOT}/memoria`, 'agentes'],
      [`/bots/${BOT}/biblioteca`, 'agentes'],
      [`/bots/${BOT}/arquivos`, 'agentes'],
      [`/bots/${BOT}/tarefas/${ROUTINE}/historico`, 'agentes'],
      [`/docs/${DOC}`, 'agentes'],
      [`/tabelas/${TABLE}`, 'agentes'],
      ['/configuracoes/arquivos', 'ajustes'],
    ];
    for (const [path, tab] of cases) expect(tabBarFor(path), path).toBe(tab);
  });

  it('as telas de tarefa (conversa e editores) e o caminho fora do mapa ficam sem a barra', () => {
    for (const path of [`/bots/${BOT}`, `/bots/${BOT}/tarefas/nova`, `/bots/${BOT}/tarefas/${ROUTINE}`, '/rota-que-nao-existe', `/bots/${BOT}/perfil/extra`]) {
      expect(tabBarFor(path), path).toBeNull();
    }
  });
});
