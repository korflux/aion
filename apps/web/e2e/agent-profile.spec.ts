// E2E do perfil do agente (plano "agentes com perfil", passo 5) contra a pilha de produção com o provedor e o Composio FALSOS. Cobre, em 1440 px, o perfil ao lado
// da conversa larga (abrir e fechar pelo avatar, escolha lembrada ao recarregar), as quatro abas com setas do teclado e a aprovação respondida no próprio perfil (vira
// histórico e a conversa retoma); em 375 px, o avatar abre a tela própria `/bots/:id/perfil` com "Voltar" para a conversa. Axe e rolagem horizontal em cada tela.
// Usa as chaves globais do provedor e do Composio, então roda no projeto serial das aprovações (`chromium-approvals`).
import type { Page } from '@playwright/test';
import {
  FIRST_ACTIVE_CONNECTOR_ACCOUNTS,
  ORIGIN,
  apiHeaders,
  attachShot,
  backLink,
  ensureCredential,
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  releaseConnectorAccounts,
  test,
  uniqueBotName,
  watchPage,
  waitForHydration,
} from './support/fixtures';

test.describe.configure({ mode: 'serial' });

const PROVIDER_KEY = 'valid-e2e-aprov-1111';
const CONNECTOR_KEY = 'valid-e2e-composio-2222';
const SEND_EMAIL = 'GMAIL_SEND_EMAIL';

async function prepare(page: Page): Promise<Record<string, string>> {
  await ensureCredential(page, 'provider', PROVIDER_KEY);
  await ensureCredential(page, 'connector', CONNECTOR_KEY, { replace: true });
  const headers = await apiHeaders(page);
  // A regra global neutra delega ao bot, que sem regra própria pausa pedindo aprovação.
  await page.context().request.put(`${ORIGIN}/api/approval-rules/${SEND_EMAIL}`, { headers, data: { value: 'neutral' } });
  return headers;
}

async function createAgent(page: Page, headers: Record<string, string>, name: string): Promise<{ id: string; name: string }> {
  const unique = uniqueBotName(name);
  const response = await page.context().request.post(`${ORIGIN}/api/bots`, { headers, data: { name: unique, color: '#60A5FA', model: 'opencode/glm-5.1', effort: null, stepLimit: 25 } });
  expect(response.status(), `criar o agente ${unique}`).toBe(201);
  const id = ((await response.json()) as { id: string }).id;
  await releaseConnectorAccounts(page, id, FIRST_ACTIVE_CONNECTOR_ACCOUNTS, headers);
  return { id, name: unique };
}

/** Manda a mensagem pela API e espera o pedido de aprovação aparecer na conversa. */
async function askApproval(page: Page, headers: Record<string, string>, botId: string): Promise<void> {
  const sent = await page.context().request.post(`${ORIGIN}/api/bots/${botId}/messages`, { headers, data: { content: '[gmail] envie o relatório' } });
  expect(sent.status(), 'enviar pela API').toBe(201);
  await expect
    .poll(async () => {
      const snapshot = (await (await page.context().request.get(`${ORIGIN}/api/bots/${botId}/conversation`, { headers })).json()) as { items: { card?: { type: string; status: string } }[] };
      return snapshot.items.some((item) => item.card?.type === 'approval' && item.card.status === 'pending');
    }, { timeout: 20_000 })
    .toBe(true);
}

const profileOf = (page: Page, name: string) => page.getByRole('region', { name: `Perfil de ${name}` });
const tabsOf = (page: Page, name: string) => page.getByRole('tablist', { name: `Seções do perfil de ${name}` });

test('desktop: o perfil fica ao lado da conversa larga, abre e fecha pelo botão "Perfil" do cabeçalho (WEB-04), tem as quatro abas e responde a aprovação ali mesmo', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const headers = await prepare(page);
  const agent = await createAgent(page, headers, 'Perfil Desktop');
  await askApproval(page, headers, agent.id);

  await page.goto(`/bots/${agent.id}`);
  const profile = profileOf(page, agent.name);
  // Sem escolha gravada o perfil nasce fechado (WEB-03); o "Perfil" do cabeçalho o abre, e a escolha fica lembrada ao recarregar.
  const toggle = page.getByRole('button', { name: 'Perfil', exact: true });
  await waitForHydration(toggle);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(profile).toHaveCount(0);
  await toggle.click();
  await expect(profile).toBeVisible();
  await page.reload();
  await expect(profile).toBeVisible();
  await expect(profile.getByRole('heading', { level: 2, name: agent.name })).toBeVisible();
  const tabs = tabsOf(page, agent.name).getByRole('tab');
  await expect(tabs).toHaveCount(4);
  // Ordem Alma, Tarefas, Aprovações e Biblioteca, com a Alma aberta de início (M3 do plano do celular, também no desktop).
  await expect(tabs.nth(2)).toHaveAccessibleName('Aprovações, aguardando você');

  // Setas do teclado percorrem as abas e mostram o painel de cada uma.
  await tabs.first().focus();
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByRole('region', { name: 'Alma' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByRole('region', { name: 'Tarefas programadas' })).toBeVisible();
  await expect(profile.getByRole('link', { name: 'Nova tarefa programada' })).toHaveAttribute('href', `/bots/${agent.id}/tarefas/nova`);
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByRole('region', { name: 'Aguardando você' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(profile.getByRole('region', { name: 'Biblioteca' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.first(), 'a seta volta à primeira aba').toHaveAttribute('aria-selected', 'true');
  // Os quatro nomes inteiros no painel de 380 px: cada coluna tem a largura do próprio nome.
  expect(await tabs.evaluateAll((items) => items.filter((item) => [...item.querySelectorAll('span')].some((span) => span.scrollWidth > span.clientWidth)).map((item) => item.textContent))).toEqual([]);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'perfil-1440-alma');

  // Aprovar no perfil: a pendência some, vai para o histórico e a conversa retoma.
  await tabs.nth(2).click();
  const waiting = profile.getByRole('region', { name: 'Aguardando você' });
  await expect(waiting.getByRole('listitem')).toHaveCount(1);
  await attachShot(page, testInfo, 'perfil-1440-aprovacoes');
  await waiting.getByRole('button', { name: 'Permitir uma vez', exact: true }).click();
  await expect(waiting.getByText('Nada aguardando você.')).toBeVisible();
  await expect(profile.getByRole('region', { name: 'Histórico' }).getByRole('listitem').first()).toBeVisible();
  await expect(tabs.nth(2)).toHaveAccessibleName('Aprovações');
  await expect(page.getByRole('region', { name: 'Aprovação pendente' })).toHaveCount(0);

  // Fechar pelo X do painel e reabrir pelo botão "Perfil" do cabeçalho; a escolha fica lembrada ao recarregar.
  await profile.getByRole('button', { name: 'Fechar perfil' }).click();
  await expect(profile).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: agent.name })).toBeVisible();
  await expect(profile).toHaveCount(0);
  await toggle.click();
  await expect(profile).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expectNoHorizontalScroll(page);
  expect(problems).toEqual([]);
});

test('celular (375 px): o avatar abre a tela própria do perfil, com "Voltar" para a conversa e as quatro abas', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await page.setViewportSize({ width: 375, height: 812 });
  const headers = await prepare(page);
  const agent = await createAgent(page, headers, 'Perfil Celular');

  await page.goto(`/bots/${agent.id}`);
  await expect(profileOf(page, agent.name), 'sem perfil ao lado na conversa estreita').toBeHidden();
  await page.getByRole('link', { name: `Abrir o perfil de ${agent.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/bots/${agent.id}/perfil$`));
  const profile = profileOf(page, agent.name);
  await expect(profile).toBeVisible();
  await expect(tabsOf(page, agent.name).getByRole('tab')).toHaveCount(4);
  // A engrenagem abre o modal de Configurações sobre o próprio perfil.
  await expect(page.getByRole('main').getByRole('link', { name: 'Configurações', exact: true })).toHaveAttribute('href', `/bots/${agent.id}/perfil?config=`);
  await expect(profile.getByRole('link', { name: `Editar ${agent.name}` })).toHaveAttribute('href', `/bots/${agent.id}/perfil?config=agentes&agente=${agent.id}`); // o editor é a seção Agentes do modal
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'perfil-375');

  // Topo centrado (catálogo do celular, "Perfil do agente"): a Faísca de 72 px com o nome logo abaixo, e a aba aberta mostra o nome ao lado do ícone.
  const faiscaBox = (await profile.locator('svg.faisca').boundingBox())!;
  expect([Math.round(faiscaBox.width), Math.round(faiscaBox.height)]).toEqual([72, 72]);
  const nameBox = (await profile.getByRole('heading', { level: 2, name: agent.name }).boundingBox())!;
  expect(nameBox.y, 'o nome fica abaixo da Faísca').toBeGreaterThan(faiscaBox.y + faiscaBox.height);
  await expect(tabsOf(page, agent.name).getByRole('tab', { selected: true })).toContainText('Alma');

  // A Alma é a aba aberta de início (M3); o `?aba=` da folha do perfil abre outra direto.
  await expect(tabsOf(page, agent.name).getByRole('tab', { name: 'Alma' })).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByRole('region', { name: 'Alma' })).toBeVisible();
  await page.goto(`/bots/${agent.id}/perfil?aba=tarefas`);
  await expect(tabsOf(page, agent.name).getByRole('tab', { name: 'Tarefas' })).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByRole('region', { name: 'Tarefas programadas' })).toBeVisible();
  // "Tarefa" é o botão flutuante do canto, com o mesmo nome acessível do link do desktop.
  const newTask = profile.getByRole('link', { name: 'Nova tarefa programada' });
  await expect(newTask).toHaveText('Tarefa', { useInnerText: true });
  const taskBox = (await newTask.boundingBox())!;
  expect(taskBox.x + taskBox.width, 'no canto direito').toBeGreaterThan(375 - 24);
  // A barra inferior aparece no perfil (UI-01 revista): o botão flutua logo acima dela, sem cobri-la.
  const tabBarBox = (await page.getByRole('navigation', { name: 'Navegação principal' }).boundingBox())!;
  expect(taskBox.y + taskBox.height, 'acima da barra inferior').toBeLessThanOrEqual(tabBarBox.y);
  expect(taskBox.y + taskBox.height, 'no rodapé, colado à barra').toBeGreaterThan(tabBarBox.y - 24);
  // As abas ficam fixas no topo ao rolar a tela própria.
  const tablistTop = async () => (await tabsOf(page, agent.name).boundingBox())!.y;
  const before = await tablistTop();
  // O conteúdo da aba cresce (o fixo só fica preso dentro do perfil) e a tela rola.
  const pane = profile.getByRole('tabpanel');
  await pane.evaluate((element) => { element.style.paddingBottom = '2000px'; });
  await page.getByRole('main').evaluate((element) => { element.scrollTop = 600; });
  expect(await tablistTop(), 'a barra de abas sobe até o topo e para').toBeLessThan(before);
  expect(await tablistTop()).toBeGreaterThanOrEqual(0);
  await pane.evaluate((element) => { element.style.paddingBottom = ''; });
  await page.getByRole('main').evaluate((element) => { element.scrollTop = 0; });

  // Alma em leitura no celular: o texto e "Editar" no rodapé, que abre o editor.
  await page.goto(`/bots/${agent.id}/alma`);
  const soulField = page.getByRole('textbox', { name: `Alma de ${agent.name}`, exact: true });
  await expect(soulField).toBeHidden();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(soulField).toBeVisible();
  await expect(soulField).toBeFocused();
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'alma-375-editando');

  // Biblioteca: "Novo" flutuante abre a folha com Doc, Tabela e Enviar arquivo.
  await page.goto(`/bots/${agent.id}/biblioteca`);
  await expect(page.getByRole('button', { name: 'Novo doc', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  const newSheet = page.getByRole('dialog', { name: 'Novo na Biblioteca' });
  for (const name of ['Doc', 'Tabela', 'Enviar arquivo']) await expect(newSheet.getByRole('button', { name, exact: true })).toBeVisible();
  await newSheet.getByRole('button', { name: 'Doc', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Novo doc', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(`/bots/${agent.id}/perfil`);
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);

  await expect(backLink(page)).toHaveAttribute('href', `/bots/${agent.id}`);
  await backLink(page).click();
  await expect(page).toHaveURL(new RegExp(`/bots/${agent.id}$`));
  expect(problems).toEqual([]);
});
