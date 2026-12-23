// E2E do shell (A16) em 1440 e 375 px: estrutura, teclado com foco visível e varredura axe. Desktop (plano do web, WEB-01 e WEB-02): o trilho de 64 px tem Início,
// Agentes, Aprovações (com o número de pendentes) e Ajustes; o painel de agentes de 288 px fica só nas telas de agente, recolhe com Ctrl+B e, abaixo de 1200 px, abre
// por cima. No celular a barra inferior fica só nas abas (UI-01) e toda tela fora delas tem o "Voltar" para o pai fixo (também aberta direto pela URL). O perfil do agente tem prova própria em `agent-profile.spec.ts`.
// Passo 8 do plano: o Chat geral saiu; as telas antigas dele (`/chat`, `/chat/:id`, `/chats`) redirecionam (308) ao Início e a API não tem mais `/api/chat/*`.
// Os screenshots ficam anexados ao relatório como evidência visual.
// Passo 7 do plano: Configurações é o modal `?config=` com 9 seções (navegação à esquerda no desktop, lista e telas no celular), aberto sobre a tela atual e fechado
// pelo X, pelo Esc e pelo Voltar do navegador, e o redirecionamento permanente das rotas antigas de `/configuracoes/*` para ele, com a query string.
import type { Page, TestInfo } from '@playwright/test';
import {
  apiHeaders,
  apiLogin,
  backLink,
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  expectVisibleFocusOnTab,
  test,
  waitForHydration,
} from './support/fixtures';

/** Os destinos do trilho do desktop, na ordem (WEB-01; o Cofre no pé, acima de Ajustes, V16 do plano do cofre). */
const DESTINATIONS = ['Início', 'Agentes', 'Aprovações', 'Cofre', 'Ajustes'];
/** Nome acessível do ícone Agentes: a bolinha de não lido depende do que os outros specs deixaram. */
const AGENTS_NAME = /^Agentes(, há novidades não lidas)?$/;
/** Nome acessível do ícone Aprovações: o número de pendentes depende do que os outros specs deixaram. */
const APPROVALS_NAME = /^Aprovações(, \d+ pendentes?)?$/;
const rail = (page: Page) => page.getByRole('navigation', { name: 'Navegação principal' });
/** As 9 seções do modal de Configurações, na ordem da navegação e da lista do celular (o Cofre saiu para a página `/cofre`, V16 do plano do cofre). */
const SETTINGS = ['Geral', 'Agentes', 'Proatividade', 'Conexões', 'Permissões', 'Regras globais', 'Notificações', 'Atividade e armazenamento', 'Conta e segurança'];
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

// O título do modal é "Configurações" no desktop e "Ajustes" ou a seção no celular: o modal é achado pelo `data-testid`.
const settingsDialog = (page: Page) => page.getByTestId('settings-dialog');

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

  test('trilho de 64 px com os quatro destinos, painel de agentes de 288 px e conteúdo, sem violações de acessibilidade', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/bots');

    for (const name of DESTINATIONS) await expect(rail(page).getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
    await expect(rail(page).getByRole('link')).toHaveCount(DESTINATIONS.length);
    // Rotinas e Atividade e arquivos não são destinos: vivem no perfil de cada agente e em Ajustes.
    for (const name of ['Rotinas', 'Atividade e arquivos', 'Configurações']) await expect(rail(page).getByRole('link', { name })).toHaveCount(0);
    await expect(rail(page).getByRole('link', { name: /^Agentes/ })).toHaveAttribute('aria-current', 'page');
    // Sem conversa com novidade (T5, F4): nenhuma bolinha de não lido no trilho.
    await expect(rail(page).getByRole('link', { name: /^Agentes/ })).toHaveAccessibleName(AGENTS_NAME);
    await expect(rail(page).getByTestId('unread-dot')).toHaveCount(0);
    await expect(rail(page).getByRole('link', { name: /^Aprovações/ })).toHaveAccessibleName(APPROVALS_NAME);
    await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Crie seu primeiro agente' })).toBeVisible();

    const panel = page.getByRole('complementary', { name: 'Agentes' });
    // "Novo agente" abre o diálogo da cor (AGENT-01), não uma página; a busca filtra pelo nome.
    await expect(panel.getByRole('button', { name: 'Novo agente' })).toBeVisible();
    await expect(panel.getByRole('searchbox', { name: 'Buscar agente' })).toBeVisible();
    // `toBeCloseTo`: o layout em Windows devolve larguras sub-pixel que um `toBe` exato recusa (E13).
    expect((await rail(page).boundingBox())?.width).toBeCloseTo(64, 0);
    expect((await panel.boundingBox())?.width).toBeCloseTo(288, 0);

    // Ícone sem texto tem dica e nome acessível.
    await rail(page).getByRole('link', { name: 'Ajustes' }).hover();
    await expect(page.getByRole('tooltip').first()).toContainText('Ajustes');

    // No Início o painel não aparece: a lista de agentes já está no corpo da página (WEB-02).
    await rail(page).getByRole('link', { name: 'Início' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('complementary', { name: 'Agentes' })).toHaveCount(0);

    await page.goto('/bots');
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'shell-1440-bots');
  });

  test('teclado: Tab percorre skip link, trilho e painel com foco visível, e Enter em Ajustes abre o modal', async ({ page }) => {
    await apiLogin(page.context());
    await page.goto('/bots');

    const focusOrder: string[] = [];
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press('Tab');
      const focused = await focusedElement(page);
      expect(focused?.outlineVisible, `foco visível em "${focused?.name}"`).toBe(true);
      focusOrder.push(focused?.name ?? '');
    }
    expect(focusOrder).toEqual([
      'Pular para o conteúdo',
      'Início',
      expect.stringMatching(AGENTS_NAME),
      expect.stringMatching(APPROVALS_NAME),
      'Cofre',
      'Ajustes',
      'Novo agente',
      'Recolher painel',
    ]);

    // Enter em "Ajustes" abre o modal sobre a tela atual (Geral no desktop) e marca o ícone; Esc fecha e devolve o foco ao ícone.
    const settingsLink = rail(page).getByRole('link', { name: 'Ajustes' });
    await settingsLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/bots\?config=$/);
    await expect(settingsDialog(page)).toBeVisible();
    await expect(settingsDialog(page).getByRole('link', { name: 'Geral' })).toHaveAttribute('aria-current', 'page');
    // Com o modal aberto o Radix tira o resto da tela da árvore de acessibilidade: o ícone é conferido pelo seletor, só o visível (a barra do celular, com o mesmo
    // nome, fica escondida no desktop).
    await expect(page.locator('nav[aria-label="Navegação principal"] a[aria-label="Ajustes"]:visible')).toHaveAttribute('aria-current', 'page');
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

  test('o painel de agentes recolhe e volta pelo botão e por Ctrl+B; abaixo de 1200 px abre por cima, com o foco na busca, e fecha com Esc', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/bots');
    const panel = page.getByRole('complementary', { name: 'Agentes' });
    const open = rail(page).getByRole('button', { name: 'Abrir painel de agentes' });

    // Ao lado (1440 px): o botão do painel recolhe e o do trilho reabre; Ctrl+B faz os dois.
    await expect(open).toBeHidden();
    await panel.getByRole('button', { name: 'Recolher painel' }).click();
    await expect(panel).toHaveCount(0);
    await expect(open).toBeVisible();
    await page.keyboard.press('Control+b');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Control+b');
    await expect(panel).toHaveCount(0);
    await open.click();
    await expect(panel).toBeVisible();

    // Por cima (1024 px): o painel começa fechado; o botão do trilho o abre sobre o conteúdo com o foco na busca, e Esc fecha.
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(panel).toHaveCount(0);
    await open.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('searchbox', { name: 'Buscar agente' })).toBeFocused();
    await expect(panel.getByRole('button', { name: 'Fechar painel' })).toBeVisible();
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'shell-1024-painel-por-cima');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });

  test('o ícone Ajustes abre o modal com as 9 seções, trocar de seção não empilha histórico e o Voltar do navegador fecha; o login também passa no axe', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/bots');
    await rail(page).getByRole('link', { name: 'Ajustes' }).click();
    const dialog = settingsDialog(page);
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/\/bots\?config=$/);
    const nav = dialog.getByRole('navigation', { name: 'Seções de Configurações' });
    expect(await nav.getByRole('link').allTextContents()).toEqual(SETTINGS);
    // Geral junta o gasto do mês, "Como te chamar", idioma e fuso e a chave da Alma.
    await expect(dialog.getByRole('heading', { level: 2, name: 'Geral', exact: true })).toBeVisible();
    await expect(dialog.getByRole('region', { name: 'Gasto deste mês' })).toBeVisible();
    await expect(dialog.getByRole('switch', { name: 'Aprende sozinha' })).toBeVisible();
    // A33: as 9 seções da navegação (e o que vem antes delas no modal) mostram o anel de foco, e o foco fica preso no modal.
    const stops = await expectVisibleFocusOnTab(page, 10);
    for (const section of SETTINGS) expect(stops.join(' | '), section).toContain(section);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'shell-1440-configuracoes');

    await nav.getByRole('link', { name: 'Conta e segurança' }).click();
    await expect(page).toHaveURL(/\/bots\?config=seguranca$/);
    await expect(nav.getByRole('link', { name: 'Conta e segurança' })).toHaveAttribute('aria-current', 'page');
    await expect(dialog.getByRole('heading', { level: 2, name: 'Conta e segurança' })).toBeVisible();
    await expect(dialog.getByText('Atual', { exact: true })).toBeVisible();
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
/** As abas da barra inferior (M1 do plano do celular) e telas que ficam sem ela, com "Voltar". */
const ABAS = ['/', '/bots', '/pendencias', '/cofre'];
/** Telas de tarefa (UI-01 revista em 2026-12-13): a conversa e os editores ficam sem a barra. */
const SEM_BARRA = [`/bots/${UNKNOWN_BOT}`, `/bots/${UNKNOWN_BOT}/tarefas/nova`];
/** Leituras fora das abas: têm a barra, com a aba do pai ativa, e também o "Voltar". */
const LEITURAS: [path: string, tab: RegExp][] = [
  [`/bots/${UNKNOWN_BOT}/perfil`, /^Agentes/],
  [`/docs/${UNKNOWN_DOC}`, /^Agentes/],
  [`/tabelas/${UNKNOWN_TABLE}`, /^Agentes/],
  ['/configuracoes/arquivos', /^Ajustes/],
];
/** Pai fixo de cada tela (spec, Suposição 6), aberta direto pela URL: ids inexistentes caem nos estados "não encontrado", que também levam o "Voltar". */
const PAIS: [path: string, parent: string][] = [
  [`/bots/${UNKNOWN_BOT}`, '/'],
  [`/bots/${UNKNOWN_BOT}/perfil`, `/bots/${UNKNOWN_BOT}`],
  [`/bots/${UNKNOWN_BOT}/memoria`, `/bots/${UNKNOWN_BOT}/perfil`],
  [`/bots/${UNKNOWN_BOT}/tarefas/nova`, `/bots/${UNKNOWN_BOT}/perfil?aba=tarefas`],
  [`/bots/${UNKNOWN_BOT}/tarefas/${UNKNOWN_ROUTINE}`, `/bots/${UNKNOWN_BOT}/perfil?aba=tarefas`],
  [`/bots/${UNKNOWN_BOT}/tarefas/${UNKNOWN_ROUTINE}/historico`, `/bots/${UNKNOWN_BOT}/tarefas/${UNKNOWN_ROUTINE}`],
  [`/docs/${UNKNOWN_DOC}`, '/'],
  [`/tabelas/${UNKNOWN_TABLE}`, '/'],
  ['/configuracoes/arquivos', '/?config=dados'],
];

for (const viewport of [
  { width: 375, height: 812 },
  { width: 320, height: 640 },
]) {
  test.describe(`celular com barra inferior só nas abas (${viewport.width} × ${viewport.height})`, () => {
    test.use({ viewport });

    test('Início, Agentes, Aprovações e Cofre têm a barra e nenhum "Voltar"; as leituras têm a barra com a aba do pai e "Voltar"; as telas de tarefa ficam sem barra; nenhuma tem menu sanduíche', async ({ page }, testInfo) => {
      await apiLogin(page.context());
      for (const path of ABAS) {
        await page.goto(path);
        const bar = page.getByRole('navigation', { name: 'Navegação principal' });
        await expect(bar, path).toBeVisible();
        await expect(bar.getByRole('link'), path).toHaveCount(5);
        await expect(bar.getByRole('link', { name: /^(Início|Agentes|Aprovações|Cofre)/ }).and(page.locator('[aria-current="page"]')), path).toHaveCount(1);
        await expect(backLink(page), path).toHaveCount(0);
        // O trilho do desktop tem o mesmo nome e fica escondido: só a barra inferior é visível.
        await expect(page.getByRole('navigation', { name: 'Navegação principal' }), path).toHaveCount(1);
        // Altura baixa (pedido do dono): a barra não passa de 60 px fora da área segura.
        expect((await bar.boundingBox())!.height, path).toBeLessThanOrEqual(60);
      }
      for (const [path, tab] of LEITURAS) {
        await page.goto(path);
        await expect(page.getByRole('main').first(), path).toBeVisible();
        const bar = page.getByRole('navigation', { name: 'Navegação principal' });
        await expect(bar, path).toBeVisible();
        await expect(bar.getByRole('link', { name: tab }), path).toHaveAttribute('aria-current', 'page');
        await expect(backLink(page), path).toBeVisible();
      }
      for (const path of SEM_BARRA) {
        await page.goto(path);
        await expect(page.getByRole('main').first(), path).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Navegação principal' }), path).toHaveCount(0);
        await expect(page.getByRole('button', { name: /^Abrir menu/ }), path).toHaveCount(0);
        await expect(backLink(page), path).toBeVisible();
      }
      await page.goto('/');
      await expect(page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: 'Ajustes' })).toHaveAttribute('href', '/?config=');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await attachShot(page, testInfo, `inicio-${viewport.width}-barra`);
    });

    test('a barra leva a cada aba e Ajustes abre Configurações sobre a aba atual', async ({ page }) => {
      await apiLogin(page.context());
      await page.goto('/');
      const bar = page.getByRole('navigation', { name: 'Navegação principal' });
      await bar.getByRole('link', { name: /^Aprovações/ }).click();
      await expect(page).toHaveURL(endsWith('/pendencias'));
      await expect(page.getByRole('heading', { level: 1, name: 'Aprovações' })).toBeVisible();
      await bar.getByRole('link', { name: /^Agentes/ }).click();
      await expect(page).toHaveURL(endsWith('/bots'));
      await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible();
      await bar.getByRole('link', { name: 'Ajustes' }).click();
      await expect(page).toHaveURL(endsWith('/bots?config='));
      await expect(settingsDialog(page)).toBeVisible();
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

test.describe('número de pendentes no ícone Aprovações (1440 × 900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('o número some em 0, vai até 9 e vira "9+" acima, também no nome acessível', async ({ page }) => {
    await apiLogin(page.context());
    for (const [count, badge, name] of [
      [0, null, /^Aprovações$/],
      [3, '3', /^Aprovações, 3 pendentes$/],
      [9, '9', /^Aprovações, 9 pendentes$/],
      [12, '9+', /^Aprovações, 12 pendentes$/],
    ] as const) {
      await page.unroute('**/api/approvals/pending-count');
      await page.route('**/api/approvals/pending-count', (route) => route.fulfill({ json: { count } }));
      await page.goto('/bots');
      const approvals = rail(page).getByRole('link', { name: /^Aprovações/ });
      await expect(approvals).toHaveAccessibleName(name);
      if (badge === null) await expect(approvals.getByTestId('approvals-badge')).toHaveCount(0);
      else await expect(approvals.getByTestId('approvals-badge')).toHaveText(badge);
    }
  });
});

test.describe('shell no mobile (375 × 812)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('Configurações no celular: lista das seções, cada seção em tela própria com "Voltar às seções", e a barra inferior sai para outra aba', async ({ page }, testInfo) => {
    await apiLogin(page.context());
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: 'Ajustes' }).click();
    const dialog = settingsDialog(page);
    await expect(dialog).toBeVisible();
    const list = dialog.getByRole('list');
    await expect(list.getByRole('listitem')).toHaveCount(SETTINGS.length);
    for (const [index, name] of SETTINGS.entries()) await expect(list.getByRole('listitem').nth(index)).toContainText(name);
    await expect(list.getByRole('listitem').nth(SETTINGS.indexOf('Conexões'))).toContainText('OpenCode Go, Anthropic, Composio, pesquisa na web e Python');
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, 'configuracoes-375-lista');

    await list.getByRole('link', { name: /^Conexões/ }).click();
    await expect(page).toHaveURL(/\/\?config=conexoes$/);
    await expect(page.getByRole('dialog', { name: 'Conexões' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.getByRole('link', { name: 'Voltar às seções' }).click();
    await expect(page).toHaveURL(/\/\?config=$/);
    await expect(settingsDialog(page).getByRole('list').getByRole('listitem')).toHaveCount(SETTINGS.length);
    // Sem X no celular (catálogo, "Ajustes"): a barra inferior, dentro do modal, com Ajustes ativa, leva às outras abas e fecha o modal.
    await expect(page.getByRole('button', { name: 'Fechar Configurações' })).toBeHidden();
    const bar = dialog.getByRole('navigation', { name: 'Navegação principal' });
    await expect(bar.getByRole('link', { name: /^Ajustes/ })).toHaveAttribute('aria-current', 'page');
    await bar.getByRole('link', { name: /^Início/ }).click();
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
    await expect(page.getByText('Atual', { exact: true })).toBeVisible();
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
