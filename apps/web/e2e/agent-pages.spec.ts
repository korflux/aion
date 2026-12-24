// E2E das páginas do agente (plano "agentes com perfil", passo 6) contra a pilha de produção com o provedor FALSO. Cobre o primeiro contato (o diálogo "Novo agente"
// só com a cor, a conversa aberta com o cartão do nome e a resposta que vira "Nome definido" e chega ao cabeçalho); a Alma (o cartão "Alma atualizada" pela receita
// `[alma:]`, a página `/bots/:id/alma` com o texto, os aprendizados e a chave, e o cartão que passa a dizer "Já mudou depois" depois de uma edição do dono); a
// Biblioteca do agente com filtro por tipo e busca; a página da tarefa sem o campo Bot; e o "Para" do Início. Axe e rolagem horizontal em cada tela, em 1440 e 375 px.
// Usa a chave global do provedor, então roda no projeto serial das aprovações (`chromium-approvals`), junto do perfil.
import type { Page } from '@playwright/test';
import {
  ORIGIN,
  apiHeaders,
  attachShot,
  backLink,
  chooseHomeTarget,
  ensureCredential,
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  homeField,
  homeTargetChip,
  homeTargetMenu,
  test,
  uniqueBotName,
} from './support/fixtures';

test.describe.configure({ mode: 'serial' });

const PROVIDER_KEY = 'valid-e2e-aprov-1111';

async function createAgent(page: Page, headers: Record<string, string>, name: string): Promise<{ id: string; name: string }> {
  const unique = uniqueBotName(name);
  const response = await page.context().request.post(`${ORIGIN}/api/bots`, { headers, data: { name: unique, color: '#34D399', model: 'opencode/glm-5.1', effort: null, stepLimit: 25 } });
  expect(response.status(), `criar o agente ${unique}`).toBe(201);
  return { id: ((await response.json()) as { id: string }).id, name: unique };
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true });

test('primeiro contato: "Novo agente" cria só com a cor, a conversa pergunta o nome e a resposta vira "Nome definido" no cabeçalho', async ({ page }, testInfo) => {
  await ensureCredential(page, 'provider', PROVIDER_KEY);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/bots');
  await page.getByRole('complementary', { name: 'Agentes' }).getByRole('button', { name: 'Novo agente' }).click();
  const dialog = page.getByRole('dialog', { name: 'Novo agente' });
  await expect(dialog).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog.getByRole('button', { name: 'Criar agente' }).click();
  await expect(page).toHaveURL(/\/bots\/[0-9a-f-]{36}$/);
  const field = page.getByRole('textbox', { name: 'Nome do agente' });
  await expect(field).toBeVisible();
  await expect(page.getByText('como você quer me chamar?', { exact: false })).toBeVisible();
  await attachShot(page, testInfo, 'passo6-primeiro-contato-1440');
  // Nome vazio é recusado na tela, sem chamada.
  await page.getByRole('button', { name: 'Definir nome' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escreva um nome.' })).toBeVisible();
  const name = uniqueBotName('Primeiro Contato');
  await field.fill(name);
  await page.getByRole('button', { name: 'Definir nome' }).click();
  await expect(page.getByRole('region', { name: `Nome definido: ${name}` })).toBeVisible();
  await expect(field).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectNoHorizontalScroll(page);
});

test('Alma: o cartão "Alma atualizada" leva à página da Alma, que lista o aprendizado; depois de uma edição do dono o cartão diz "Já mudou depois"', async ({ page }, testInfo) => {
  await ensureCredential(page, 'provider', PROVIDER_KEY);
  const headers = await apiHeaders(page);
  const agent = await createAgent(page, headers, 'Alma Passo6');
  const learned = 'Responder sempre com o próximo passo no fim.';
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/bots/${agent.id}`);
  await composer(page).fill(`[alma:${learned}]`);
  await composer(page).press('Enter');
  const card = page.getByRole('region', { name: 'Alma atualizada' });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole('button', { name: 'Desfazer' })).toBeVisible();
  await expectNoA11yViolations(page);

  await card.getByRole('link', { name: /^Ver Alma/ }).click();
  await expect(page).toHaveURL(`/bots/${agent.id}/alma`);
  // No desktop a Alma do agente também abre em leitura (passo 5 do plano do web): o texto aprendido à vista, "Versões" e "Editar", que abre o editor.
  await expect(page.locator('#conteudo .markdown').getByText(learned)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Versões', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const editor = page.getByRole('textbox', { name: `Alma de ${agent.name}` });
  await expect(editor).toHaveValue(new RegExp(learned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const aside = page.getByRole('complementary', { name: `Sobre a Alma de ${agent.name}` });
  await expect(aside.getByText(learned)).toBeVisible();
  await expect(aside.getByRole('switch', { name: 'Aprende sozinha' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/\/ 10\.000$/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectNoHorizontalScroll(page);
  await attachShot(page, testInfo, 'passo6-alma-1440');

  // O dono edita e salva: a versão atual deixa de ser a do cartão.
  await editor.fill(`${await editor.inputValue()}\nFalar sempre em português.`);
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Alma salva')).toBeVisible();
  await page.goto(`/bots/${agent.id}`);
  const stale = page.getByRole('region', { name: 'Alma atualizada' });
  await expect(stale.getByText('Já mudou depois')).toBeVisible();
  await expect(stale.getByRole('button', { name: 'Desfazer' })).toHaveCount(0);

  // 375 px: a Alma volta ao perfil do agente.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/bots/${agent.id}/alma`);
  await expect(backLink(page)).toHaveAttribute('href', `/bots/${agent.id}/perfil`);
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'passo6-alma-375');
});

test('Biblioteca do agente: lista docs e tabelas do agente, filtra por tipo e busca pelo título; a tarefa abre sem o campo Bot', async ({ page }, testInfo) => {
  await ensureCredential(page, 'provider', PROVIDER_KEY);
  const headers = await apiHeaders(page);
  const agent = await createAgent(page, headers, 'Biblioteca Passo6');
  const doc = await page.context().request.post(`${ORIGIN}/api/docs`, { headers, data: { title: 'Plano de mídia', botIds: [agent.id], operationId: crypto.randomUUID() } });
  expect(doc.status(), 'criar o doc').toBe(201);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/bots/${agent.id}/perfil`);
  await page.getByRole('tab', { name: 'Biblioteca' }).click();
  await page.getByRole('link', { name: 'Abrir a Biblioteca' }).click();
  await expect(page).toHaveURL(`/bots/${agent.id}/biblioteca`);
  const list = page.getByRole('list', { name: 'Itens da Biblioteca' });
  await expect(list.getByRole('link', { name: /Plano de mídia/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Tabelas', exact: true }).click();
  await expect(page.getByText('Nada encontrado com esse filtro.')).toBeVisible();
  await page.getByRole('button', { name: 'Tudo', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar pelo título' }).fill('mídia');
  await expect(list.getByRole('link', { name: /Plano de mídia/ })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Buscar pelo título' }).fill('inexistente');
  await expect(page.getByText('Nada encontrado com esse filtro.')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await attachShot(page, testInfo, 'passo6-biblioteca-1440');

  await page.goto(`/bots/${agent.id}/tarefas/nova`);
  await expect(page.getByRole('heading', { level: 1, name: 'Nova tarefa' })).toBeVisible();
  await expect(page.getByLabel(/^(?:Bot|Agente)$/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Cancelar' })).toHaveAttribute('href', `/bots/${agent.id}/perfil?aba=tarefas`);
  await expectNoA11yViolations(page);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/bots/${agent.id}/biblioteca`);
  await expect(backLink(page)).toHaveAttribute('href', `/bots/${agent.id}/perfil?aba=biblioteca`);
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
});

test('Início: o "Para" envia ao agente escolhido e abre a conversa dele', async ({ page }) => {
  await ensureCredential(page, 'provider', PROVIDER_KEY);
  const headers = await apiHeaders(page);
  const agent = await createAgent(page, headers, 'Destino Passo6');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  // Navegador novo, sem agente aberto antes: o padrão é o primeiro agente ativo da lista, e o Chat geral não é mais opção no menu do "Para" (W7).
  const listed = (await (await page.request.get('/api/bots', { headers })).json()) as { bots: { id: string; name: string; archivedAt: string | null }[] };
  const firstActive = listed.bots.find((bot) => bot.archivedAt === null)!;
  await expect(homeTargetChip(page, firstActive.name)).toBeVisible();
  await homeTargetChip(page).click();
  await expect(homeTargetMenu(page).getByRole('menuitemradio').filter({ hasText: agent.name })).toBeVisible(); // aberto, com os agentes
  await expect(homeTargetMenu(page).getByRole('menuitemradio').filter({ hasText: 'Chat geral' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(homeTargetMenu(page)).toBeHidden();
  await chooseHomeTarget(page, agent);
  const field = homeField(page, agent.name);
  await expect(field).toBeEnabled();
  await field.fill('Olá pelo Início');
  await field.press('Enter');
  await expect(page).toHaveURL(`/bots/${agent.id}`);
  await expect(page.getByText('Olá pelo Início', { exact: true })).toBeVisible();
  await expect(page.getByRole('log', { name: 'Conversa' }).getByText('Resposta: Olá pelo Início')).toBeVisible();
});
