// E2E do shell (A16) em 1440 e 375 px: estrutura, teclado com foco visível e varredura axe. Plano "agentes com perfil" (passo 5): a barra tem Agentes (com o número de
// aprovações pendentes) e Configurações; o Início mostra a lista de agentes no painel; no celular (375 e 320 px) não há barra inferior (A15) e toda tela fora do
// Início tem o "Voltar" para o pai fixo (também aberta direto pela URL). O perfil do agente tem prova própria em `agent-profile.spec.ts`.
// Passo 8 do plano: o Chat geral saiu; as telas antigas dele (`/chat`, `/chat/:id`, `/chats`) redirecionam (308) ao Início e a API não tem mais `/api/chat/*`.
// Os screenshots ficam anexados ao relatório como evidência visual.
// Passo 7 do plano: Configurações é o modal `?config=` com 8 seções (navegação à esquerda no desktop, lista e telas no celular), aberto sobre a tela atual e fechado
// pelo X, pelo Esc e pelo Voltar do navegador, e o redirecionamento permanente das rotas antigas de `/configuracoes/*` para ele, com a query string.
import type { Page, TestInfo } from '@playwright/test';
import {
  apiHeaders,
  apiLogin,
  backLink,
  contentOf,
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  expectVisibleFocusOnTab,
  test,
  waitForHydration,
} from './support/fixtures';

const SECTIONS = ['Agentes', 'Configurações'];
/** Nome acessível do ícone Agentes sem novidade: o número de pendentes depende do que os outros specs deixaram. */
const AGENTS_NAME = /^Agentes(, \d+ pendentes?)?$/;
/** As 8 seções do modal de Configurações, na ordem da navegação e da lista do celular. */
const SETTINGS = ['Geral', 'Agentes', 'Conexões', 'Permissões', 'Regras globais', 'Notificações', 'Atividade e armazenamento', 'Conta e segurança'];
/** Rota antiga de Configurações → seção do modal (`next.config.ts`); a chave vazia é o antigo índice `/configuracoes`. */
const OLD_ROUTES: Record<string, string> = {
  '': '',
  conexoes: 'conexoes',
  preferencias: 'geral',
  personalizacao: 'regras',
  notificacoes: 'notificacoes',
  'atividade-e-arquivos': 'dados',
  'conta-e-seguranca': 'seguranca',
  provedores: 'conexoes',
  conectores: 'conexoes',
  'pesquisa-na-web': 'conexoes',
  python: 'conexoes',
  'chat-geral': 'geral',
  'idioma-e-fuso': 'geral',
  'regras-globais': 'regras',
  atividades: 'dados',
  conta: 'seguranca',
};

/** Escapa um caminho para virar o fim de uma expressão regular de URL. */
const endsWith = (path: string) => new RegExp(`${path.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`);

const settingsDialog = (page: Page) => page.getByRole('dialog', { name: 'Configurações' });

async function attachShot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

/** Descrição do elemento focado (nome acessível) e se o foco está visível (contorno de pelo menos 2 px). */
async function focusedElement(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element) return null;
    const style = getComputedStyle(element);
    return {
      name: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName,
      outlineVisible: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
    };
  });
}

test.describe('shell no desktop (1440 × 900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('barra de 56 px, painel de 264 px e conteúdo, sem violações de acessibilidade', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/bots');

    const rail = page.getByRole('navigation', { name: 'Seções' });
    for (const name of SECTIONS) await expect(rail.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
    await expect(rail.getByRole('link')).toHaveCount(SECTIONS.length + 1); // mais a estrela do Início
    // Rotinas e Aprovações não são mais seções: vivem no perfil de cada agente.
    for (const name of ['Rotinas', 'Aprovações']) await expect(rail.getByRole('link', { name })).toHaveCount(0);
    // Atividade e arquivos é consulta ocasional: não ocupa um ícone da barra, vive no painel de Configurações.
    await expect(rail.getByRole('link', { name: 'Atividade e arquivos' })).toHaveCount(0);
    await expect(rail.getByRole('link', { name: /^Agentes/ })).toHaveAttribute('aria-current', 'page');
    // Sem conversa com novidade (T5, F4): nenhuma bolinha de não lido na barra e o nome acessível é o da seção (com as pendências, se houver).
    await expect(rail.getByRole('link', { name: /^Agentes/ })).toHaveAccessibleName(AGENTS_NAME);
    await expect(rail.getByTestId('unread-dot')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Crie seu primeiro agente' })).toBeVisible();

    const panel = page.getByRole('complementary');
    await expect(panel).toHaveAccessibleName('Agentes');
    // "Novo agente" abre o diálogo da cor (passo 6 do plano), não uma página.
    await expect(panel.getByRole('button', { name: 'Novo agente' })).toBeVisible();
    // `toBeCloseTo`: o layout em Windows devolve larguras sub-pixel (264,0000114...) que um `toBe` exato recusa (E13).
    expect((await rail.boundingBox())?.width).toBeCloseTo(56, 0);
    expect((await panel.boundingBox())?.width).toBeCloseTo(264, 0);

    // Ícone sem texto tem tooltip (após 400 ms) e nome acessível.
    await rail.getByRole('link', { name: 'Configurações' }).hover();
    await expect(page.getByRole('tooltip').first()).toContainText('Configurações');

    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'shell-1440-bots');
  });

  test('teclado: Tab percorre skip link, barra e painel com foco visível, e Enter navega entre seções', async ({ page }) => {
    await apiLogin(page.context());
    await page.goto('/bots');

    const focusOrder: string[] = [];
    for (let step = 0; step < 7; step += 1) {
      await page.keyboard.press('Tab');
      const focused = await focusedElement(page);
      expect(focused?.outlineVisible, `foco visível em "${focused?.name}"`).toBe(true);
      focusOrder.push(focused?.name ?? '');
    }
    expect(focusOrder).toEqual([
      'Pular para o conteúdo',
      'Início', // a estrela da marca no topo da barra (phase 5, T5)
      expect.stringMatching(AGENTS_NAME),
      'Configurações',
      'Novo agente',
      'Recolher painel',
      'Redimensionar painel',
    ]);

    // Enter em "Configurações" abre o modal sobre a tela atual (Geral no desktop) e marca o ícone; Esc fecha e devolve o foco ao ícone.
    const settingsLink = page.getByRole('navigation', { name: 'Seções' }).getByRole('link', { name: 'Configurações' });
    await settingsLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/bots\?config=$/);
    await expect(settingsDialog(page)).toBeVisible();
    await expect(settingsDialog(page).getByRole('link', { name: 'Geral' })).toHaveAttribute('aria-current', 'page');
    // Com o modal aberto o Radix tira o resto da tela da árvore de acessibilidade: o ícone é conferido pelo seletor.
    await expect(page.locator('nav[aria-label="Seções"] a[aria-label="Configurações"]')).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Escape');
    await expect(settingsDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/bots$/);
    await expect(settingsLink).toBeFocused();
    await expect(settingsLink).not.toHaveAttribute('aria-current', 'page');
  });

  test('Atividade e armazenamento mostra o armazenamento e os itens sem agente, e "Ver arquivos" abre a lista fora do modal', async ({ page }) => {
    await apiLogin(page.context());
    await page.goto('/?config=dados');
    const dialog = settingsDialog(page);
    await expect(dialog.getByRole('heading', { level: 2, name: 'Atividade e armazenamento' })).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Atividade e armazenamento' })).toHaveAttribute('aria-current', 'page');
    await expect(dialog.getByRole('region', { name: 'Armazenamento' })).toContainText(/de 1 GB/);
    await expect(dialog.getByRole('region', { name: 'Itens sem agente' })).toBeVisible();
    await dialog.getByRole('link', { name: /^Ver arquivos \(\d+\)$/ }).click();
    await expect(page).toHaveURL(/\/configuracoes\/arquivos$/);
    await expect(settingsDialog(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Arquivos' })).toBeVisible();
  });

  test('o painel recolhe e expande, e a largura muda por teclado dentro de 220 a 360 px', async ({ page }) => {
    await apiLogin(page.context());
    await page.goto('/bots');
    const panel = page.getByRole('complementary');

    const handle = page.getByRole('separator', { name: 'Redimensionar painel' });
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '280');
    await page.keyboard.press('End');
    await expect(handle).toHaveAttribute('aria-valuenow', '360');
    await page.keyboard.press('Home');
    await expect(handle).toHaveAttribute('aria-valuenow', '220');
    expect((await panel.boundingBox())?.width).toBeCloseTo(220, 0);

    await page.getByRole('button', { name: 'Recolher painel' }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole('button', { name: 'Expandir painel' }).click();
    await expect(panel).toBeVisible();
  });

  test('o ícone Configurações abre o modal com as 8 seções, trocar de seção não empilha histórico e o Voltar do navegador fecha; o login também passa no axe', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/bots');
    await page.getByRole('navigation', { name: 'Seções' }).getByRole('link', { name: 'Configurações' }).click();
    const dialog = settingsDialog(page);
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/\/bots\?config=$/);
    const nav = dialog.getByRole('navigation', { name: 'Seções de Configurações' });
    expect(await nav.getByRole('link').allTextContents()).toEqual(SETTINGS);
    // Geral junta o gasto do mês, "Como te chamar", idioma e fuso e a chave da Alma.
    await expect(dialog.getByRole('heading', { level: 2, name: 'Geral', exact: true })).toBeVisible();
    await expect(dialog.getByRole('region', { name: 'Gasto deste mês' })).toBeVisible();
    await expect(dialog.getByRole('switch', { name: 'Aprende sozinha' })).toBeVisible();
    // A33: as 8 seções da navegação (e o que vem antes delas no modal) mostram o anel de foco, e o foco fica preso no modal.
    const stops = await expectVisibleFocusOnTab(page, 10);
    for (const section of SETTINGS) expect(stops.join(' | '), section).toContain(section);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'shell-1440-configuracoes');

    await nav.getByRole('link', { name: 'Conta e segurança' }).click();
    await expect(page).toHaveURL(/\/bots\?config=seguranca$/);
    await expect(nav.getByRole('link', { name: 'Conta e segurança' })).toHaveAttribute('aria-current', 'page');
    await expect(dialog.getByRole('heading', { level: 2, name: 'Conta e segurança' })).toBeVisible();
    await expect(dialog.getByText('Esta sessão')).toBeVisible();
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'shell-1440-conta');

    // As seções trocam com `replace`: o Voltar do navegador fecha o modal e volta à tela de baixo.
    await page.goBack();
    await expect(page).toHaveURL(/\/bots$/);
    await expect(settingsDialog(page)).toHaveCount(0);

    // Login (sem sessão): página própria, sem shell.
    await page.context().clearCookies();
    await page.goto('/login');
    await waitForHydration(page.getByLabel('E-mail')); // o axe mede a página já hidratada (E6)
    await expect(page.getByRole('heading', { level: 1, name: 'Aion' })).toBeVisible();
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'login-1440');
  });
});

const UNKNOWN_BOT = '3f0e6c2e-8b1f-4c53-9d0e-6a5f2d7b9c11';
const UNKNOWN_ROUTINE = 'c4b8e1f0-2d36-4a7b-9e51-0f3a6d8c5e72';
const UNKNOWN_DOC = '2c9d1a3e-6f1b-4d5a-9a53-0a6f0a1b2c3d';
const UNKNOWN_TABLE = '9d2c4f6a-1b3e-4d5f-8a7c-6e0b2d4f8a13';
/** Telas que eram abas da barra inferior e as demais telas soltas: nenhuma tem barra inferior (A15). Rotinas e Aprovações não têm mais tela (vivem no agente). */
const SEM_BARRA = ['/', '/bots', `/bots/${UNKNOWN_BOT}/tarefas/nova`, '/configuracoes/arquivos'];
/** Pai fixo de cada tela (spec, Suposição 6), aberta direto pela URL: ids inexistentes caem nos estados "não encontrado", que também levam o "Voltar". */
const PAIS: [path: string, parent: string][] = [
  [`/bots/${UNKNOWN_BOT}`, '/'],
  ['/bots', '/'],
  [`/bots/${UNKNOWN_BOT}/perfil`, `/bots/${UNKNOWN_BOT}`],
  [`/bots/${UNKNOWN_BOT}/memoria`, `/bots/${UNKNOWN_BOT}/perfil`],
  [`/bots/${UNKNOWN_BOT}/tarefas/nova`, `/bots/${UNKNOWN_BOT}/perfil`],
  [`/bots/${UNKNOWN_BOT}/tarefas/${UNKNOWN_ROUTINE}`, `/bots/${UNKNOWN_BOT}/perfil`],
  [`/bots/${UNKNOWN_BOT}/tarefas/${UNKNOWN_ROUTINE}/historico`, `/bots/${UNKNOWN_BOT}/tarefas/${UNKNOWN_ROUTINE}`],
  [`/docs/${UNKNOWN_DOC}`, '/'],
  [`/tabelas/${UNKNOWN_TABLE}`, '/'],
  ['/configuracoes/arquivos', '/?config=dados'],
];

for (const viewport of [
  { width: 375, height: 812 },
  { width: 320, height: 640 },
]) {
  test.describe(`celular sem barra inferior (${viewport.width} × ${viewport.height})`, () => {
    test.use({ viewport });

    test('nenhuma tela tem barra inferior nem menu sanduíche; o Início é a única sem "Voltar" e tem a engrenagem', async ({ page }, testInfo) => {
      await apiLogin(page.context());
      for (const path of SEM_BARRA) {
        await page.goto(path);
        await expect(page.getByRole('main').first(), path).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Navegação principal' }), path).toHaveCount(0);
        await expect(page.getByRole('button', { name: /^Abrir menu/ }), path).toHaveCount(0);
        await expect(page.getByRole('navigation', { name: 'Seções' }), path).toBeHidden();
        if (path === '/') await expect(backLink(page)).toHaveCount(0);
        else await expect(backLink(page), path).toBeVisible();
      }
      await page.goto('/');
      await expect(contentOf(page).getByRole('link', { name: 'Configurações' })).toHaveAttribute('href', '/?config=');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await attachShot(page, testInfo, `inicio-${viewport.width}-sem-barra`);
    });

    test('"Voltar" leva ao pai fixo de cada tela, também aberta direto pela URL', async ({ page }) => {
      await apiLogin(page.context());
      for (const [path, parent] of PAIS) {
        await page.goto(path);
        const back = backLink(page);
        await expect(back, path).toBeVisible();
        await expect(back, path).toHaveAttribute('href', parent);
        // A tela pode trocar o cabeçalho logo depois de mostrá-lo (a leitura do agente chega): a medida é repetida até o botão estar estável.
        await expect.poll(async () => { const box = await back.boundingBox(); return box ? Math.min(box.width, box.height) : 0; }, { message: `alvo do Voltar em ${path}` }).toBeGreaterThanOrEqual(40);
        await expect.poll(async () => (await back.boundingBox())?.x ?? -1, { message: `Voltar dentro da viewport em ${path}` }).toBeGreaterThanOrEqual(0);
        // Não é o histórico do navegador: a tela foi aberta direto (sem página anterior do app) e o botão leva ao pai.
        await back.click();
        await expect(page, path).toHaveURL(endsWith(parent));
      }
    });
  });
}

test.describe('número de pendentes no ícone Agentes (1440 × 900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('o número some em 0, vai até 9 e vira "9+" acima, também no nome acessível', async ({ page }) => {
    await apiLogin(page.context());
    for (const [count, badge, name] of [
      [0, null, /^Agentes(, há novidades não lidas)?$/],
      [3, '3', /^Agentes, 3 pendentes/],
      [9, '9', /^Agentes, 9 pendentes/],
      [12, '9+', /^Agentes, 12 pendentes/],
    ] as const) {
      await page.unroute('**/api/approvals/pending-count');
      await page.route('**/api/approvals/pending-count', (route) => route.fulfill({ json: { count } }));
      await page.goto('/bots');
      const agents = page.getByRole('navigation', { name: 'Seções' }).getByRole('link', { name: /^Agentes/ });
      await expect(agents).toHaveAccessibleName(name);
      if (badge === null) await expect(agents.getByTestId('approvals-badge')).toHaveCount(0);
      else await expect(agents.getByTestId('approvals-badge')).toHaveText(badge);
    }
  });
});

test.describe('shell no mobile (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('Configurações no celular: lista das seções, cada seção em tela própria com "Voltar às seções", e o X fecha', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/');
    await contentOf(page).getByRole('link', { name: 'Configurações' }).click();
    const dialog = settingsDialog(page);
    await expect(dialog).toBeVisible();
    const list = dialog.getByRole('list');
    await expect(list.getByRole('listitem')).toHaveCount(8);
    for (const [index, name] of SETTINGS.entries()) await expect(list.getByRole('listitem').nth(index)).toContainText(name);
    await expect(list.getByRole('listitem').nth(2)).toContainText('OpenCode Go, Anthropic, Composio, pesquisa na web e Python');
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'configuracoes-375-lista');

    await list.getByRole('link', { name: /^Conexões/ }).click();
    await expect(page).toHaveURL(/\/\?config=conexoes$/);
    await expect(page.getByRole('dialog', { name: 'Conexões' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.getByRole('link', { name: 'Voltar às seções' }).click();
    await expect(page).toHaveURL(/\/\?config=$/);
    await expect(settingsDialog(page).getByRole('list').getByRole('listitem')).toHaveCount(8);
    await page.getByRole('button', { name: 'Fechar Configurações' }).click();
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
    await expect(settingsDialog(page)).toHaveCount(0);
  });

  test('login e Conta cabem em 375 px, sem rolagem horizontal e sem violações de acessibilidade', async ({ page }, testInfo) => {
    await page.goto('/login');
    await waitForHydration(page.getByLabel('E-mail')); // o axe mede a página já hidratada (E6)
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'login-375');

    await apiLogin(page.context());
    await page.goto('/?config=seguranca');
    await expect(page.getByText('Esta sessão')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'conta-375');
  });
});

// As rotas antigas de Configurações (o índice, as 6 áreas da phase 5 e as 9 anteriores a elas) redirecionam de forma PERMANENTE (308) ao modal no Início, mantendo a
// query string, para links salvos e avisos continuarem válidos. O redirecionamento é do Next (`next.config.ts`), antes do proxy: vale com e sem sessão.
test.describe('rotas antigas de Configurações', () => {
  for (const [old, section] of Object.entries(OLD_ROUTES)) {
    const from = old === '' ? '/configuracoes' : `/configuracoes/${old}`;
    test(`${from} redireciona de forma permanente para /?config=${section}, com a query string`, async ({ page }) => {
      const response = await page.request.get(`${from}?de=link-antigo&n=1`, { maxRedirects: 0 });
      expect(response.status()).toBe(308);
      expect(response.headers()['location']).toBe(`/?de=link-antigo&n=1&config=${section}`);
      // No navegador, com sessão: o Início com o modal aberto na seção.
      await apiLogin(page.context());
      await page.goto(`${from}?de=link-antigo&n=1`);
      await expect(page).toHaveURL(endsWith(`/?de=link-antigo&n=1&config=${section}`));
      await expect(settingsDialog(page).or(page.getByRole('dialog')).first()).toBeVisible();
    });
  }

  test('/configuracoes/arquivos continua existindo (não é rota antiga) e sem sessão cai no login preservando o destino novo', async ({ page }) => {
    const kept = await page.request.get('/configuracoes/arquivos', { maxRedirects: 0 });
    expect(kept.status()).not.toBe(308);
    // Sem sessão: a rota antiga vai ao modal e o login guarda o destino novo em `next`.
    await page.goto('/configuracoes/conta?x=1');
    await expect(page).toHaveURL(/\/login\?next=%2F%3Fx%3D1%26config%3Dseguranca$/);
  });
});

// O Chat geral saiu (passo 8 do plano "agentes com perfil"): as telas dele redirecionam de forma PERMANENTE (308) ao Início, para links salvos e avisos antigos não
// quebrarem (`AGENT_AREA_REDIRECTS` em `next.config.ts`, antes do proxy), e a API não tem mais as rotas dele, nem com sessão válida.
test('as telas do Chat geral redirecionam (308) ao Início e `/api/chat/*` não existe mais (404), com sessão válida', async ({ page }) => {
  for (const path of ['/chat', '/chat/7a1d2b9c-4e55-4f0a-8c3b-1d9e6f0a2b34', '/chats']) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(308);
    expect(response.headers()['location'], path).toBe('/');
  }
  const headers = await apiHeaders(page);
  // A sessão vale (a lista de bots responde), então o 404 é da rota que não existe e não da falta de login.
  expect((await page.request.get('/api/bots', { headers })).status()).toBe(200);
  const gone = await page.request.get('/api/chat/sessions', { headers });
  expect(gone.status()).toBe(404);
  expect(((await gone.json()) as { code: string }).code).toBe('NOT_FOUND');
});
