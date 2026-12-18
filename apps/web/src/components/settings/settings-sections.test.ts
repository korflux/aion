// Prova de que as 9 seções do modal de Configurações e os redirecionamentos das rotas antigas formam um conjunto consistente: ids únicos na ordem do design, a
// leitura de `?config=` (fechado, índice, seção), os endereços que abrem e fecham o modal preservando os outros parâmetros (o agente aberto só na seção Agentes e a
// conexão aberta só em Conexões, o item do cofre só no Cofre),
// e cada rota antiga de `/configuracoes/*` (e o editor antigo do agente) levando, de forma permanente, a uma seção que existe. O 308 em si (status e query string) é provado no E2E contra o servidor de produção.
import { describe, expect, it } from 'vitest';
import config from '../../../next.config';
import { SETTINGS_SECTION_IDS, SETTINGS_SECTIONS, connectionOf, settingsHref, settingsSectionOf, withoutSettings } from './settings-sections';

describe('seções de Configurações', () => {
  it('são 9, com id único e a ordem do design (o Cofre logo depois de Notificações, V14)', () => {
    expect(SETTINGS_SECTIONS.map((section) => section.label)).toEqual([
      'Geral',
      'Agentes',
      'Conexões',
      'Permissões',
      'Regras globais',
      'Notificações',
      'Cofre',
      'Atividade e armazenamento',
      'Conta e segurança',
    ]);
    expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual([...SETTINGS_SECTION_IDS]);
  });

  it('`?config=` fecha sem o parâmetro, abre o índice vazio ou desconhecido e a seção pelo id', () => {
    expect(settingsSectionOf(null)).toBeNull();
    expect(settingsSectionOf('')).toBe('indice');
    expect(settingsSectionOf('nao-existe')).toBe('indice');
    expect(settingsSectionOf('permissoes')).toBe('permissoes');
  });

  it('abrir e fechar mantém o caminho e os outros parâmetros', () => {
    expect(settingsHref('/bots/b1', 'artefato=doc%3Ax', 'conexoes')).toBe('/bots/b1?artefato=doc%3Ax&config=conexoes');
    expect(settingsHref('/', '')).toBe('/?config=');
    expect(settingsHref('/', 'config=geral', 'dados')).toBe('/?config=dados');
    expect(withoutSettings('/bots/b1', 'artefato=doc%3Ax&config=conexoes')).toBe('/bots/b1?artefato=doc%3Ax');
    expect(withoutSettings('/', 'config=')).toBe('/');
  });

  it('o item do cofre vale só na seção Cofre e não sobrevive à troca de seção', () => {
    expect(settingsHref('/', '', 'cofre', 'novo-login')).toBe('/?config=cofre&item=novo-login');
    expect(settingsHref('/', 'config=cofre&item=novo-login', 'cofre')).toBe('/?config=cofre');
    expect(settingsHref('/', 'config=cofre&item=ajustes', 'geral')).toBe('/?config=geral');
    expect(withoutSettings('/', 'config=cofre&item=ajustes')).toBe('/');
  });

  it('o agente aberto vale só na seção Agentes: trocar de seção, voltar à lista ou fechar o descarta', () => {
    expect(settingsHref('/bots/b1', '', 'agentes', 'b1')).toBe('/bots/b1?config=agentes&agente=b1');
    expect(settingsHref('/bots/b1', 'config=agentes&agente=b1', 'agentes')).toBe('/bots/b1?config=agentes');
    expect(settingsHref('/bots/b1', 'config=agentes&agente=b1', 'conexoes')).toBe('/bots/b1?config=conexoes');
    expect(settingsHref('/', '', 'geral', 'b1')).toBe('/?config=geral');
    expect(withoutSettings('/bots/b1', 'config=agentes&agente=b1')).toBe('/bots/b1');
  });

  it('a conexão aberta vale só na seção Conexões, e o id desconhecido cai na lista-resumo', () => {
    expect(settingsHref('/', '', 'conexoes', 'composio')).toBe('/?config=conexoes&conexao=composio');
    expect(settingsHref('/', 'config=conexoes&conexao=composio', 'conexoes')).toBe('/?config=conexoes');
    expect(settingsHref('/', 'config=conexoes&conexao=composio', 'agentes', 'b1')).toBe('/?config=agentes&agente=b1');
    expect(settingsHref('/', 'config=agentes&agente=b1', 'conexoes', 'web')).toBe('/?config=conexoes&conexao=web');
    expect(withoutSettings('/', 'config=conexoes&conexao=python')).toBe('/');
    expect(connectionOf('python')).toEqual({ id: 'python', label: 'Python' });
    expect(connectionOf('nao-existe')).toBeNull();
    expect(connectionOf(null)).toBeNull();
  });
});

describe('redirecionamento das rotas antigas de Configurações', () => {
  const settingsRedirects = async () => ((await config.redirects?.()) ?? []).filter((redirect) => redirect.source.startsWith('/configuracoes'));

  it('o índice e as 15 rotas antigas vão, de forma permanente, a uma seção do modal no Início', async () => {
    const redirects = await settingsRedirects();
    const bySource = Object.fromEntries(redirects.map((redirect) => [redirect.source, redirect]));
    const expected: Record<string, string> = {
      '': '',
      '/conexoes': 'conexoes',
      '/preferencias': 'geral',
      '/personalizacao': 'regras',
      '/notificacoes': 'notificacoes',
      '/atividade-e-arquivos': 'dados',
      '/conta-e-seguranca': 'seguranca',
      '/provedores': 'conexoes',
      '/conectores': 'conexoes',
      '/pesquisa-na-web': 'conexoes',
      '/python': 'conexoes',
      '/chat-geral': 'geral',
      '/idioma-e-fuso': 'geral',
      '/regras-globais': 'regras',
      '/atividades': 'dados',
      '/conta': 'seguranca',
    };
    for (const [from, to] of Object.entries(expected)) {
      expect(bySource[`/configuracoes${from}`], from).toMatchObject({ destination: `/?config=${to}`, permanent: true });
      if (to !== '') expect(SETTINGS_SECTION_IDS).toContain(to);
    }
  });

  it('o editor antigo do agente vai ao editor na seção Agentes, sobre a conversa dele', async () => {
    const redirects = (await config.redirects?.()) ?? [];
    expect(redirects.find((redirect) => redirect.source === '/bots/:id/editar')).toMatchObject({ destination: '/bots/:id?config=agentes&agente=:id', permanent: true });
  });

  it('a lista de arquivos continua página; as tabelas de Configurações vão à página própria nova (`/tabelas/:id`) e a lista delas ao modal', async () => {
    const bySource = Object.fromEntries((await settingsRedirects()).map((redirect) => [redirect.source, redirect.destination]));
    expect(bySource['/configuracoes/arquivos']).toBeUndefined();
    expect(bySource['/configuracoes/tabelas/:tableId']).toBe('/tabelas/:tableId');
    expect(bySource['/configuracoes/tabelas']).toBe('/?config=dados');
  });
});
