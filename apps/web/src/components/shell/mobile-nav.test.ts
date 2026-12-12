// Prova do mapa da navegação do celular (phase 5, T6; spec A5 e A6, Suposição 6; A15 do plano "agentes com perfil"): para onde "Voltar" leva em cada tela, sem barra
// inferior. O pai é fixo, calculado só do caminho: vale igual com a tela aberta por push, atalho do ícone ou link digitado. Função pura, sem navegador; o comportamento
// renderizado (cabeçalhos e perfil) é provado no E2E em 375 px. Também guarda os redirects de Rotinas, Aprovações e Artefatos, que foram para dentro do agente, e
// das páginas antigas de tabela (`next.config.ts`): o arquivo roda em node, onde o config carrega; o 308 e a query string no HTTP são do E2E.
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';
import { backHrefFor } from './mobile-nav';
import { panelSectionForPath, sectionForPath } from './nav-config';

const BOT = '3f0e6c2e-8b1f-4c53-9d0e-6a5f2d7b9c11';
const ROUTINE = 'c4b8e1f0-2d36-4a7b-9e51-0f3a6d8c5e72';
const TABLE = '9d2c4f6a-1b3e-4d5f-8a7c-6e0b2d4f8a13';
const DOC = '2c9d1a3e-6f1b-4d5a-9a53-0a6f0a1b2c3d';

describe('sem barra inferior (A15)', () => {
  it('o Início é a única tela sem "Voltar"; Rotinas, Aprovações, Artefatos e o Chat geral não têm mais tela (redirecionam)', () => {
    expect(backHrefFor('/')).toBeNull();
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
  it('conversa do agente e a seção Agentes voltam ao Início; o editor antigo não tem tela (redireciona para o modal)', () => {
    expect(backHrefFor(`/bots/${BOT}`)).toBe('/');
    expect(backHrefFor('/bots')).toBe('/');
    expect(backHrefFor(`/bots/${BOT}/editar`)).toBeNull();
  });

  it('o histórico da tarefa volta à tarefa; os endereços antigos de rotina só redirecionam e não têm "Voltar"', () => {
    expect(backHrefFor(`/bots/${BOT}/tarefas/${ROUTINE}/historico`)).toBe(`/bots/${BOT}/tarefas/${ROUTINE}`);
    for (const path of ['/rotinas/nova', `/rotinas/${ROUTINE}`, `/rotinas/${ROUTINE}/historico`]) expect(backHrefFor(path), path).toBeNull();
  });

  it('Configurações não tem rota no mapa: é o modal `?config=`, e as rotas antigas só redirecionam', () => {
    for (const path of ['/configuracoes', '/configuracoes/conexoes', '/configuracoes/conta-e-seguranca']) expect(backHrefFor(path), path).toBeNull();
  });

  it('o perfil volta à conversa, e as páginas do agente voltam ao perfil (Início ← conversa ← perfil ← páginas)', () => {
    expect(backHrefFor(`/bots/${BOT}/perfil`)).toBe(`/bots/${BOT}`);
    for (const page of ['memoria', 'arquivos', 'alma', 'biblioteca', 'tarefas/nova', `tarefas/${BOT}`]) {
      expect(backHrefFor(`/bots/${BOT}/${page}`)).toBe(`/bots/${BOT}/perfil`);
    }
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

describe('seção do desktop', () => {
  it('a barra tem só Agentes; Chat geral, Rotinas e Aprovações saíram dela e Configurações é o modal', () => {
    expect(sectionForPath(`/bots/${BOT}`)?.id).toBe('bots');
    expect(sectionForPath('/configuracoes/arquivos')).toBeNull();
    for (const path of ['/chats', '/chat']) expect(sectionForPath(path), path).toBeNull();
    for (const path of ['/rotinas', '/aprovacoes']) expect(sectionForPath(path), path).toBeNull();
  });

  it('o Início não marca ícone (a estrela o marca), mas mostra a lista de agentes no painel', () => {
    expect(sectionForPath('/')).toBeNull();
    expect(panelSectionForPath('/')?.id).toBe('bots');
    expect(panelSectionForPath('/rotinas')).toBeNull();
  });
});
