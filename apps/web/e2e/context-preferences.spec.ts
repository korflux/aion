// Phase 8 T1: preferências de contexto e herança renderizadas na pilha descartável, sem inferência real. Os testes do objetivo saíram com ele (plano "agentes com
// perfil", passo 6); a Alma, que o substitui, é coberta em `agent-pages.spec.ts`.
import { apiHeaders, attachShot, ensureCredential, expect, expectNoA11yViolations, expectNoHorizontalScroll, ORIGIN, test, uniqueBotName } from './support/fixtures';

test.describe.configure({ mode: 'serial' });

test('editor, preferências e Início leem contexto local sem consultar catálogo ao abrir', async ({ page }) => {
  await ensureCredential(page, 'provider', 'valid-e2e-context-1111');
  const headers = await apiHeaders(page);
  expect((await page.request.patch(`${ORIGIN}/api/models/favorite`, { headers, data: { model: 'opencode/glm-5.1', favorite: true } })).status()).toBe(200);
  const catalogRequests: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/models') catalogRequests.push(request.method()); });
  // Agente sem modelo próprio (vale o favorito) e sem janela própria (vale a global): o editor mostra a janela efetiva.
  const created = await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { name: uniqueBotName('Contexto local'), color: '#60A5FA' } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const localProfiles = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/models/profiles');
  await page.goto(`/bots/${id}/editar`);
  expect((await localProfiles).status()).toBe(200);
  // Modelo sem capacidade confirmada (glm-5.1): vale a janela escolhida, sem teto provisório de 32k nem aviso de capacidade.
  const botsPreference = (await (await page.request.get(`${ORIGIN}/api/settings/context`, { headers })).json()).bots as number;
  await expect(page.getByText(`Limite efetivo: ${botsPreference / 1024}k.`, { exact: true })).toBeVisible();
  await expect(page.getByText(/provisoriamente|não confirmada/i)).toHaveCount(0);
  await page.goto('/configuracoes/preferencias');
  await expect(page.getByLabel('Contexto dos agentes', { exact: true })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(catalogRequests).toEqual([]);
  // Remove somente a preferência sintética criada aqui; os cenários seguintes mantêm seu estado inicial.
  expect((await page.request.patch(`${ORIGIN}/api/models/favorite`, { headers, data: { model: 'opencode/glm-5.1', favorite: false } })).status()).toBe(200);
});

test('contexto salva presets, preserva falha/retry e reabre herança no editor em desktop/mobile', async ({ page }, testInfo) => {
  await ensureCredential(page, 'provider', 'valid-e2e-context-1111');
  const headers = await apiHeaders(page);
  await page.goto('/configuracoes/preferencias');
  const bots = page.getByLabel('Contexto dos agentes', { exact: true });
  // Padrão do dono: 256k (migration 0046, decisão de 17/10/2026). Cada escolha abaixo difere da anterior.
  await expect(bots).toHaveValue('262144');
  // As quatro opções renderizadas, na ordem, e nenhuma de 32k (A16, A17).
  await expect(bots.locator('option')).toHaveText(['64k', '128k', '256k', '512k']);
  await expect(bots.locator('option[value="32768"]')).toHaveCount(0);
  for (const value of ['524288', '65536', '131072']) {
    await bots.selectOption(value);
    await expect.poll(async () => (await (await page.request.get(`${ORIGIN}/api/settings/context`, { headers })).json()).bots).toBe(Number(value));
  }
  // O servidor recusa 32k e na criação de agente (422, VALIDATION_FAILED), e nada muda: a allowlist vale mesmo para quem não usa a tela. O escopo do
  // Chat geral, removido do produto, também é recusado, com qualquer janela.
  for (const data of [{ scope: 'bots', windowTokens: 32768 }, { scope: 'general_chat', windowTokens: 131072 }, { scope: 'generalChat', windowTokens: 131072 }]) {
    const refused = await page.request.put(`${ORIGIN}/api/settings/context`, { headers, data });
    expect(refused.status(), JSON.stringify(data)).toBe(422);
    expect((await refused.json()).code).toBe('VALIDATION_FAILED');
  }
  expect((await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { name: uniqueBotName('Janela 32k'), color: '#60A5FA', contextWindowTokens: 32768 } })).status()).toBe(422);
  const saved = await (await page.request.get(`${ORIGIN}/api/settings/context`, { headers })).json();
  expect(saved).toMatchObject({ bots: 131072 });
  expect(saved).not.toHaveProperty('generalChat');
  await page.route('**/api/settings/context', async (route) => {
    if (route.request().method() === 'PUT') { await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Não foi possível concluir.' }) }); return; }
    await route.continue();
  });
  await bots.selectOption('131072');
  await expect(page.getByText('Não foi possível salvar.', { exact: false })).toBeVisible();
  await expect(bots).toHaveValue('131072');
  await page.unroute('**/api/settings/context');
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect.poll(async () => (await (await page.request.get(`${ORIGIN}/api/settings/context`, { headers })).json()).bots).toBe(131072);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 360, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `phase8-t1-preferencias-${viewport.width}`);
  }
  const response = await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { name: uniqueBotName('Contexto Phase8'), color: '#60A5FA', model: 'opencode/glm-5.1', contextWindowTokens: 65536 } });
  expect(response.status()).toBe(201);
  const bot = await response.json();
  await page.goto(`/bots/${bot.id}/editar`);
  await expect(page.getByLabel('Contexto', { exact: true })).toHaveValue('65536');
  // O editor oferece a herança do global e as mesmas quatro opções, sem 32k.
  await expect(page.getByLabel('Contexto', { exact: true }).locator('option')).toHaveText([/^Usar global/, '64k', '128k', '256k', '512k']);
  // Escolha própria do bot (64k) vale integralmente para um modelo sem capacidade confirmada.
  await expect(page.getByText('Limite efetivo: 64k.', { exact: true })).toBeVisible();
  await expect(page.getByText(/provisoriamente|não confirmada/i)).toHaveCount(0);
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await page.getByLabel('Contexto', { exact: true }).scrollIntoViewIfNeeded();
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `phase8-t1-editor-${width}`);
  }
  await page.getByLabel('Contexto', { exact: true }).selectOption('global');
  // A última largura do laço é a do celular (360 px): o Salvar do editor fica no rodapé, como "Salvar alterações" (catálogo `agenteAjustes`).
  await page.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
  await page.waitForURL(`/bots/${bot.id}`);
  await page.goto(`/bots/${bot.id}/editar`);
  await expect(page.getByLabel('Contexto', { exact: true })).toHaveValue('global');
  await expect(page.getByText('Global: 128k.')).toBeVisible();
});

test('capacidade conhecida/menor e troca do modelo preservam a preferência no formulário', async ({ page }, testInfo) => {
  await ensureCredential(page, 'provider', 'valid-e2e-context-1111');
  const headers = await apiHeaders(page);
  const created = await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { name: uniqueBotName('Limite Phase8'), color: '#60A5FA', contextWindowTokens: 131072 } });
  expect(created.status()).toBe(201);
  const bot = await created.json();
  // Metadado sintético da borda só para estados renderizados; não altera o catálogo, banco ou prova real.
  let contextTokens = 1000000;
  await page.route(`**/api/bots/${bot.id}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, contextModel: { model: 'opencode/deepseek-v4.1-flash', fromConversation: true,
      capacity: { provider: 'opencode_go', model: 'opencode/deepseek-v4.1-flash', contextTokens, outputTokens: 8192, source: 'https://example.test/capacidade-sintetica', checkedAt: '2026-10-12T00:00:00.000Z' } } } });
  });
  await page.goto(`/bots/${bot.id}/editar`);
  await expect(page.getByText('Limite efetivo: 128k.')).toBeVisible();
  await expect(page.getByLabel('Contexto', { exact: true })).toHaveValue('131072');
  contextTokens = 16000;
  await page.reload();
  await expect(page.getByText('Limite efetivo: 16.000.')).toBeVisible();
  await expect(page.getByLabel('Contexto', { exact: true })).toHaveValue('131072');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Contexto', { exact: true }).scrollIntoViewIfNeeded();
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'phase8-t1-modelo-limitado-sintetico-390');
  await page.unroute(`**/api/bots/${bot.id}`);
  await page.reload();
  await expect(page.getByText('Escolha um modelo para calcular o limite efetivo.')).toBeVisible();
  await expect(page.getByLabel('Contexto', { exact: true })).toHaveValue('131072');
});
