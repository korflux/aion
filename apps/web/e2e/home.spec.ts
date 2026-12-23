// E2E do Início (phase 5, T5; A7, A8, A9, A11 e a parte "entrar sem next abre o Início" de A17; F4) no navegador real, contra a pilha de produção (Postgres, API, worker, Next e proxy)
// com o OpenCode Go e o Composio FALSOS. Marcadores do modelo falso: [demorar] roda até o dono parar (o bot fica "Trabalhando"), [gmail] pede aprovação (só num bot com conta
// liberada do conector), [blocos] responde em Markdown (ver packages/core/src/testing/fake-upstreams.ts).
//
// Cobre: o estado vazio (banco sem bots: "Seus agentes começam aqui", "Criar agente" e nenhum campo de mensagem, porque não há agente a quem escrever); sem provedor (campo
// desabilitado, aviso e "Abrir Conexões"); o Início com dados em 1280 e 375 px (saudação com o nome pelo relógio e fuso controlados, resumo do momento, cartão da pendência que
// vence primeiro com "Ver todas (N)" (abre as demais ali mesmo), bots com a prévia da última novidade, o selo de estado e a bolinha de não lido, "Arquivados (N)" recolhido, o
// campo "Pergunte a <agente>" com "Para" listando só os agentes ativos); a saudação em cada faixa do dia, no fuso do dono e com ou sem nome; abrir o Início e digitar sem gravar
// nada, o texto não enviado que volta ao recarregar, a falha que mantém o texto, o envio que vai à conversa do agente escolhido em "Para" e a abre, e o "Para" que depois começa
// no último agente aberto; modelo e effort escolhidos no Início, gravados só no envio e só na conversa do agente; anexar, que envia o arquivo à conversa do agente escolhido
// (trocar o destino descarta o anexo e mantém o texto); a estrela da barra de ícones; e `/bots`, que segue abrindo o último bot. axe em cada estado, sem rolagem horizontal e
// sem erro de console nem resposta de erro inesperada.
//
// O estado é global (o Início lista todos os bots e pendências), então o arquivo é serial, roda no projeto `chromium-home` depois dos demais (antes do TOTP), zera os bots
// pelo controle da pilha no primeiro teste e no cenário com dados, e os nomes são exclusivos ("Ini ...").
import type { Page } from '@playwright/test';
import { ERROR_CODES } from '@aion/shared';
import { E2E_PORTS } from '../../../tests/support/e2e-env';
import {
  AION_BODY,
  ORIGIN,
  apiHeaders,
  apiLogin,
  attachShot,
  ensureCredential,
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  expectVisibleFocusOnTab,
  faiscaLook,
  releaseConnectorAccounts,
  setProvider,
  test,
  uniqueBotName,
  watchPage,
  openSettings,
  chooseHomeTarget,
  homeField,
  homeTargetChip,
  homeTargetMenu,
} from './support/fixtures';

test.describe.configure({ mode: 'serial' });

const FAKE_PROVIDER = 'valid-e2e-inicio-1111';
const FAKE_CONNECTOR = 'valid-e2e-composio-3333';
const MODEL = 'opencode/glm-5.1';
const CONTROL = `http://127.0.0.1:${E2E_PORTS.control}`;
/** Chave do `localStorage` do texto não enviado do Início (ver `home-composer.tsx`). */
const DRAFT_KEY = 'aion:home-draft';

const MOBILE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };

let credentialsSeeded = false;

/** Provedor e Composio conectados (a chave do Composio é trocada na primeira vez: o spec de chaves a deixa sem apps) e o modelo dos bots testado. */
async function prepare(page: Page): Promise<void> {
  const replace = !credentialsSeeded;
  await ensureCredential(page, 'provider', FAKE_PROVIDER, { replace });
  await ensureCredential(page, 'connector', FAKE_CONNECTOR, { replace });
  credentialsSeeded = true;
  const headers = await apiHeaders(page);
  // Os níveis de effort de um modelo só existem depois do teste dele (o seletor de effort do campo só aparece com eles): sem os specs anteriores da cadeia, o teste vem aqui.
  const tested = await page.context().request.post(`${ORIGIN}/api/models/test`, { headers, data: { model: MODEL } });
  expect(tested.status(), 'testar o modelo').toBe(200);
}

/** O que a API devolve de uma página de Atividades: as pendências e as execuções mais novas, cada uma de um bot. */
interface ActivityOwner {
  runId: string;
  bot: { id: string };
}
interface ActivitiesPage {
  pending: ActivityOwner[];
  items: (ActivityOwner & { status: string })[];
}
const activities = async (page: Page, headers: Record<string, string>): Promise<ActivitiesPage> =>
  (await (await page.context().request.get(`${ORIGIN}/api/activities`, { headers })).json()) as ActivitiesPage;

/** Espera a execução chegar ao estado dado (consultando a própria API de Atividades). */
async function waitForRun(page: Page, headers: Record<string, string>, runId: string, status: string): Promise<void> {
  await expect.poll(async () => (await activities(page, headers)).items.find((item) => item.runId === runId)?.status, { timeout: 30_000 }).toBe(status);
}

/** Encerra as execuções que ficaram ativas ou esperando aprovação (as do cenário, ao fim, para não deixar o worker ocupado para os próximos arquivos). */
async function stopRuns(page: Page): Promise<void> {
  const headers = await apiHeaders(page);
  const request = page.context().request;
  await expect
    .poll(
      async () => {
        const view = await activities(page, headers);
        const active = [...view.pending, ...view.items.filter((item) => ['queued', 'running', 'waiting_approval'].includes(item.status))];
        // Parada por execução (a mesma do botão "Parar" de Atividades): a rota é a da conversa do bot; a API recusa com 409 a execução que já terminou.
        for (const { runId, bot } of active) await request.post(`${ORIGIN}/api/bots/${bot.id}/runs/stop?runId=${runId}`, { headers });
        return active.length;
      },
      { timeout: 30_000 },
    )
    .toBe(0);
}

interface Bot {
  id: string;
  name: string;
}

/** Cria um bot pela API com o nome exclusivo da repetição (`uniqueBotName`, E29). */
async function createBot(page: Page, headers: Record<string, string>, name: string, color: string): Promise<Bot> {
  const unique = uniqueBotName(name);
  const response = await page.context().request.post(`${ORIGIN}/api/bots`, { headers, data: { name: unique, color, model: MODEL, effort: null, stepLimit: 25 } });
  expect(response.status(), `criar o bot ${unique}`).toBe(201);
  return { id: ((await response.json()) as { id: string }).id, name: unique };
}

async function sendToBot(page: Page, headers: Record<string, string>, bot: Bot, content: string): Promise<string> {
  const response = await page.context().request.post(`${ORIGIN}/api/bots/${bot.id}/messages`, { headers, data: { content } });
  expect(response.status(), 'enviar ao bot pela API').toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** O modelo e o effort da conversa do bot (a preferência dela) e os do próprio bot (o padrão dele), lidos da API. */
async function modelsOf(page: Page, headers: Record<string, string>, bot: Bot): Promise<{ conversation: { model: string | null; effort: string | null }; bot: { model: string | null; effort: string | null } }> {
  const request = page.context().request;
  const conversation = (await (await request.get(`${ORIGIN}/api/bots/${bot.id}/conversation`, { headers })).json()) as { model: { model: string | null; effort: string | null } };
  const detail = (await (await request.get(`${ORIGIN}/api/bots/${bot.id}`, { headers })).json()) as { model: string | null; effort: string | null };
  return { conversation: { model: conversation.model.model, effort: conversation.model.effort }, bot: { model: detail.model, effort: detail.effort } };
}

/** "Como te chamar" e o fuso do dono: lê as preferências e grava de volta com os campos dados (a API aceita o objeto completo). */
async function setPreferences(page: Page, headers: Record<string, string>, change: { ownerName?: string; timeZone?: string }): Promise<void> {
  const request = page.context().request;
  const current = (await (await request.get(`${ORIGIN}/api/settings`, { headers })).json()) as { language: string; timeZone: string; ownerName: string };
  const saved = await request.put(`${ORIGIN}/api/settings`, { headers, data: { ...current, ...change } });
  expect(saved.status(), 'gravar as preferências').toBe(200);
}

/** O instante (UTC) em que o relógio de São Paulo (UTC-3) marca `hour:minute`, o próximo a partir de agora: sempre à frente, então os "há 5 min" da tela nunca caem no futuro. */
function atSaoPaulo(hour: number, minute = 0): Date {
  const now = new Date();
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour + 3, minute, 0));
  if (target.getTime() <= now.getTime()) target.setUTCDate(target.getUTCDate() + 1);
  return target;
}

const greeting = (page: Page) => page.getByRole('heading', { level: 1 });
const rail = (page: Page) => page.getByRole('navigation', { name: 'Navegação principal' });
const botsList = (page: Page) => page.getByRole('list', { name: 'Agentes', exact: true });
const botRow = (page: Page, name: string) => botsList(page).getByRole('link').filter({ hasText: name });
const pendingCard = (page: Page) => page.getByRole('region', { name: 'Aguardando você' });
const recentChats = (page: Page) => page.getByRole('region', { name: 'Chats recentes' });
const content = (page: Page) => page.locator('#conteudo');

test.afterAll(async ({ browser }) => {
  // O cenário deixa um bot "Trabalhando" e duas aprovações pendentes (de dois bots): sem isto o worker seguiria ocupado para os arquivos seguintes.
  const context = await browser.newContext();
  try {
    await stopRuns(await context.newPage());
  } finally {
    await context.close();
  }
});

test('banco sem bots: o Início mostra o vazio com "Criar agente" e, sem agente a quem escrever, nenhum campo de mensagem (A9)', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await prepare(page);
  // Sem bots, nem arquivados: o controle da pilha zera os bots e tudo o que depende deles.
  expect((await fetch(`${CONTROL}/reset-bots`, { method: 'POST' })).status).toBe(200);

  for (const [name, viewport] of [['375', MOBILE], ['1280', DESKTOP]] as const) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(greeting(page)).toHaveText('Seus agentes começam aqui');
    await expect(page.getByText('Cada agente tem nome, Alma e memória próprios, e trabalha mesmo com o app fechado.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Criar agente' })).toBeVisible();
    // A Faísca do Aion dormindo (112 px no desktop e 72 no celular, completa, com a entrada) no lugar da saudação; nada de resumo, cartão, lista de bots nem chats.
    const sleeping = page.locator('#conteudo svg.faisca').first();
    expect(await faiscaLook(sleeping)).toMatchObject({ state: 'sleep', detail: 'full', decorative: true, size: name === '375' ? [72, 72] : [112, 112], body: AION_BODY });
    await expect(page.getByRole('heading', { level: 2 })).toHaveCount(0);
    await expect(page.getByText('Tudo em dia')).toHaveCount(0);
    await expect(botsList(page)).toHaveCount(0);
    await expect(recentChats(page)).toHaveCount(0);
    // A área Artefatos saiu (cada agente tem a Biblioteca); sem nenhum bot, o Início é só o convite do primeiro bot, sem atalho para ela.
    await expect(content(page).getByRole('link', { name: /^Artefatos/ })).toHaveCount(0);
    // Sem agente ativo não há destino: nem o campo, nem o "Para", nem o aviso de provedor (que é do campo).
    await expect(homeField(page)).toHaveCount(0);
    await expect(homeTargetChip(page)).toHaveCount(0);
    await expect(page.getByText('Configure um provedor para conversar.')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `inicio-vazio-${name}`);
  }

  // No celular o diálogo é uma folha presa embaixo (passo 7 do plano do celular).
  await page.setViewportSize(MOBILE);
  await page.getByRole('button', { name: 'Criar agente' }).click();
  const newAgent = page.getByRole('dialog', { name: 'Novo agente' });
  await expect(newAgent).toBeVisible();
  await expect.poll(async () => { const box = (await newAgent.boundingBox())!; return Math.round(box.y + box.height); }).toBe(MOBILE.height);
  expect((await newAgent.boundingBox())!.width).toBe(MOBILE.width);
  await attachShot(page, testInfo, 'novo-agente-375');
  expect(problems).toEqual([]);
});

test('sem provedor o campo fica desabilitado com o aviso e "Abrir Conexões" (A9)', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await prepare(page);
  // O campo só existe com um agente ativo: um bot criado antes de tirar o provedor (o cenário com dados zera os bots de novo).
  await createBot(page, await apiHeaders(page), 'Ini Sem Provedor', '#FBBF24');
  await setProvider(page, null);

  for (const [name, viewport] of [['375', MOBILE], ['1280', DESKTOP]] as const) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByText('Configure um provedor para conversar.', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Abrir Conexões' })).toHaveAttribute('href', '/?config=conexoes');
    // Desabilitado: o campo diz o motivo no lugar da ajuda, e sem provedor não há seletor de modelo, anexo nem ditado.
    await expect(homeField(page)).toBeDisabled();
    await expect(homeField(page)).toHaveAttribute('placeholder', 'Configure um provedor para conversar.');
    await expect(page.getByRole('button', { name: 'Anexar', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Enviar mensagem' })).toBeDisabled();
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `inicio-sem-provedor-${name}`);
  }
  await page.getByRole('link', { name: 'Abrir Conexões' }).click();
  await expect(page).toHaveURL('/?config=conexoes');
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2, name: 'Conexões', exact: true })).toBeVisible();

  // O provedor de volta para os testes seguintes.
  await prepare(page);
  expect(problems).toEqual([]);
});

/** O cenário do Início com dados: 5 bots ativos (dois aguardando, trabalhando, com novidade e livre), 1 arquivado e 2 pendências. Montado uma vez. */
interface Scenario {
  waiting: Bot;
  /** O segundo bot que aguarda aprovação: a pendência dele vence depois da de `waiting` (mesmo prazo, criada depois). */
  waitingToo: Bot;
  working: Bot;
  news: Bot;
  free: Bot;
  archived: Bot;
}
let scenario: Scenario | null = null;

async function seed(page: Page): Promise<Scenario> {
  if (scenario) {
    // O cenário fica em cache entre os testes, mas cada teste tem um contexto novo: sem este login a tela cai no /login.
    await apiLogin(page.context());
    return scenario;
  }
  await prepare(page);
  // Estado próprio (registro 2026-10-27): encerra as execuções que sobraram e zera os bots, para o cenário não herdar nada do teste anterior nem de outro arquivo.
  await stopRuns(page);
  expect((await fetch(`${CONTROL}/reset-bots`, { method: 'POST' })).status).toBe(200);
  const headers = await apiHeaders(page);
  const request = page.context().request;
  const waiting = await createBot(page, headers, 'Ini Aguardando', '#FB923C');
  const waitingToo = await createBot(page, headers, 'Ini Espera', '#FBBF24');
  const working = await createBot(page, headers, 'Ini Trabalhando', '#60A5FA');
  const news = await createBot(page, headers, 'Ini Novidade', '#F472B6');
  const free = await createBot(page, headers, 'Ini Livre', '#4ADE80');
  const archived = await createBot(page, headers, 'Ini Arquivado', '#A78BFA');

  await waitForRun(page, headers, await sendToBot(page, headers, news, '[blocos]'), 'completed');
  await waitForRun(page, headers, await sendToBot(page, headers, archived, 'oi, antes de arquivar'), 'completed');
  expect((await request.post(`${ORIGIN}/api/bots/${archived.id}/archive`, { headers })).status(), 'arquivar').toBe(200);
  // Duas aprovações, uma por bot, em ordem: a de `waiting` nasce primeiro e vence primeiro (o prazo é o mesmo). O bot nasce sem conta do conector (A15, A16): sem a liberação o
  // `[gmail]` não tem ação a executar e nenhuma aprovação nasce (CONN-02). Os cabeçalhos são do login único do cenário (E22).
  for (const bot of [waiting, waitingToo]) {
    await releaseConnectorAccounts(page, bot.id, undefined, headers);
    await waitForRun(page, headers, await sendToBot(page, headers, bot, '[gmail] envie o relatório do mês'), 'waiting_approval');
  }
  await waitForRun(page, headers, await sendToBot(page, headers, working, '[demorar]'), 'running');

  expect((await activities(page, headers)).pending).toHaveLength(2);
  scenario = { waiting, waitingToo, working, news, free, archived };
  return scenario;
}

test('Início com dados em 1280 e 375 px: Faísca, saudação, pergunta e campo centrados, pendência que vence primeiro e bots com prévia e estado, sem chats recentes nem atalho de Artefatos (A7, A11, A19)', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const problems = watchPage(page);
  const data = await seed(page);
  const headers = await apiHeaders(page);
  await setPreferences(page, headers, { ownerName: 'Marco', timeZone: 'America/Sao_Paulo' });
  // 14h em São Paulo: "Boa tarde". O relógio da página é fixo, o resto (servidor, timers) segue real.
  await page.clock.setFixedTime(atSaoPaulo(14));

  // ---- Desktop: a mesma coluna centrada, sem cabeçalho próprio; o trilho marca o Início e o painel de agentes não aparece aqui (W2: a lista já está no corpo).
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await expect(greeting(page)).toHaveText('Boa tarde, Marco');
  await expect(page.getByText('1 agente trabalhando · 2 aprovações', { exact: true })).toBeVisible();
  const greetingFaisca = page.locator('#conteudo svg.faisca').first();
  expect(await faiscaLook(greetingFaisca)).toMatchObject({ state: 'idle', detail: 'full', decorative: true, size: [64, 64], body: AION_BODY });
  // Fredoka só na saudação (e no título do vazio): o resto da tela segue na fonte do app.
  expect(await greeting(page).evaluate((element) => getComputedStyle(element).fontFamily)).toContain('Fredoka');
  expect(await botRow(page, 'Ini Novidade').evaluate((element) => getComputedStyle(element).fontFamily)).not.toContain('Fredoka');
  // O destino Início do trilho (WEB-01) é o ativo; o painel de agentes é só das telas de agente (WEB-02).
  const home = rail(page).getByRole('link', { name: 'Início' });
  await expect(home).toHaveAttribute('aria-current', 'page');
  await expect(home).toHaveAttribute('href', '/');
  await expect(page.getByRole('complementary', { name: 'Agentes' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Aion' })).toHaveCount(0); // o logotipo do cabeçalho é só do celular

  // O cartão da pendência que vence primeiro (a de "Ini Aguardando"), respondível ali mesmo (WEB-06): "Permitir uma vez", "Negar" e "Ver na conversa", e
  // "Ver todas (2)" levando à tela Aprovações, onde ficam as demais.
  const card = pendingCard(page).getByRole('listitem');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(data.waiting.name);
  await expect(card).toContainText('Expira em');
  await expect(card.getByRole('button', { name: 'Permitir uma vez', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Negar', exact: true })).toBeVisible();
  expect(await card.getByRole('link', { name: 'Ver na conversa' }).getAttribute('href')).toMatch(new RegExp(`^/bots/${data.waiting.id}\\?mensagem=\\d+$`));
  await expect(pendingCard(page).getByRole('link', { name: 'Ver todas (2)' })).toHaveAttribute('href', '/pendencias');

  // Agentes (o rótulo de seção do catálogo do web): os cinco ativos em ordem alfabética, "Novo agente" (o diálogo da cor) e a prévia da última novidade de cada um.
  await expect(page.getByRole('heading', { level: 2, name: 'Agentes', exact: true })).toBeVisible();
  await expect(content(page).getByRole('button', { name: 'Novo agente' })).toBeVisible();
  await expect(botsList(page).getByRole('link')).toHaveCount(5);
  expect(await botsList(page).getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')?.split('/').pop()))).toEqual(
    [data.waiting, data.waitingToo, data.free, data.news, data.working].map((bot) => bot.id),
  );
  // Resposta final em Markdown vira a primeira linha limpa; o bot sem resposta final (só texto em escrita) e o livre dizem que não há mensagem.
  await expect(botRow(page, 'Ini Novidade')).toContainText('Seguem os blocos com código inline:');
  await expect(botRow(page, 'Ini Novidade')).not.toContainText('`');
  await expect(botRow(page, 'Ini Trabalhando')).toContainText('Nenhuma mensagem ainda');
  await expect(botRow(page, 'Ini Livre')).toContainText('Nenhuma mensagem ainda');
  // Cartão mais recente: a aprovação pendente.
  await expect(botRow(page, 'Ini Aguardando')).toContainText('Aprovação pendente');
  await expect(botRow(page, 'Ini Espera')).toContainText('Aprovação pendente');
  // Estado de exceção (só trabalhando, aguardando e erro) abrindo a segunda linha no desktop, como no catálogo do web, na cor dele; o selo é só do celular.
  // Faísca no estado ao vivo na cor do bot e a bolinha de não lido (só a novidade nunca lida).
  await expect(botRow(page, 'Ini Trabalhando').getByText('Trabalhando…', { exact: true })).toBeVisible();
  await expect(botRow(page, 'Ini Aguardando').getByText('Aguardando aprovação', { exact: true })).toHaveCSS('color', 'rgb(251, 191, 36)'); // --warning
  await expect(botRow(page, 'Ini Trabalhando').getByText('Trabalhando', { exact: true })).toBeHidden(); // o selo do celular
  await expect(botRow(page, 'Ini Novidade').getByText(/^Trabalhando/)).toHaveCount(0);
  await expect(botRow(page, 'Ini Livre').getByText('Livre', { exact: true })).toBeAttached(); // sem estado à vista: só para o leitor de tela
  expect(await faiscaLook(botRow(page, 'Ini Trabalhando').locator('svg.faisca'))).toMatchObject({ state: 'working', detail: 'small', still: false, decorative: true, size: [32, 32], body: '#60A5FA' });
  expect(await faiscaLook(botRow(page, 'Ini Aguardando').locator('svg.faisca'))).toMatchObject({ state: 'waiting', still: false, size: [32, 32], body: '#FB923C' });
  expect(await faiscaLook(botRow(page, 'Ini Livre').locator('svg.faisca'))).toMatchObject({ state: 'idle', still: true, size: [32, 32], body: '#4ADE80' });
  await expect(botRow(page, 'Ini Novidade').getByTestId('unread-dot')).toBeVisible();
  await expect(botRow(page, 'Ini Novidade')).toContainText('Novidades não lidas');
  await expect(botRow(page, 'Ini Livre').getByTestId('unread-dot')).toHaveCount(0);
  await expect(botRow(page, 'Ini Trabalhando').getByTestId('unread-dot')).toHaveCount(0);
  // O bot abre pela linha inteira.
  expect(await botRow(page, 'Ini Livre').getAttribute('href')).toBe(`/bots/${data.free.id}`);

  // Phase 18 (A19): o Início não tem atalho de Artefatos (a área saiu; cada agente tem a Biblioteca) nem "Chats recentes".
  await expect(content(page).getByRole('link', { name: /^Artefatos/ })).toHaveCount(0);
  await expect(recentChats(page)).toHaveCount(0);

  // O Início lista só os agentes ativos, como o catálogo do web: o arquivado não aparece nem tem "Arquivados" aqui (fica na aba Agentes do celular e em
  // Ajustes → Agentes, W9).
  await expect(content(page).getByRole('link').filter({ hasText: data.archived.name })).toHaveCount(0);
  await expect(content(page).getByRole('button', { name: /^Arquivados/ })).toHaveCount(0);

  // O campo "Pergunte a <agente>": o menu do "Para" (W7) lista só os agentes ativos (o arquivado fica de fora) e, sem agente aberto neste navegador, começa no
  // primeiro, marcado; Esc fecha o menu. O campo fica pronto no modelo da conversa dele (o do bot, effort Padrão), com anexo e envio.
  await expect(homeTargetChip(page, data.waiting.name)).toBeVisible();
  await expect(homeField(page, data.waiting.name)).toBeVisible();
  await homeTargetChip(page).click();
  const targets = homeTargetMenu(page).getByRole('menuitemradio');
  const activeBots = [data.waiting, data.waitingToo, data.free, data.news, data.working];
  await expect(targets).toHaveCount(activeBots.length);
  for (const [index, bot] of activeBots.entries()) await expect(targets.nth(index)).toContainText(bot.name);
  await expect(homeTargetMenu(page).getByRole('menuitemradio', { checked: true })).toContainText(data.waiting.name);
  await page.keyboard.press('Escape');
  await expect(homeTargetMenu(page)).toBeHidden();
  await expect(homeTargetChip(page, data.waiting.name)).toBeFocused();
  await expect(homeField(page)).toBeEnabled();
  await expect(page.getByRole('button', { name: MODEL, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Effort: Padrão', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anexar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar mensagem' })).toBeDisabled(); // sem texto, não envia
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('main')).toHaveCount(1);
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'inicio-dados-1280');

  // Ordem do teclado no desktop: o link de pular, a estrela e as seções.
  await page.goto('/');
  const focusOrder: string[] = [];
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press('Tab');
    focusOrder.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim() ?? ''));
  }
  expect(focusOrder).toEqual(['Pular para o conteúdo', 'Início', expect.stringMatching(/^Agentes/)]);
  // A33: todo controle do Início, do começo da tela até o campo e as linhas de pendência e de bots, mostra o anel de foco.
  await page.goto('/');
  await expectVisibleFocusOnTab(page, 14);

  // ---- Celular: o cabeçalho só com o logotipo; Configurações é a aba Ajustes da barra inferior (M1); o resto é a mesma tela.
  await page.setViewportSize(MOBILE);
  await page.goto('/');
  await expect(greeting(page)).toHaveText('Boa tarde, Marco');
  await expect(page.getByRole('main').getByRole('img', { name: 'Aion' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Configurações' })).toHaveCount(0);
  await expect(page.getByText('1 agente trabalhando · 2 aprovações', { exact: true })).toBeVisible();
  // No celular só os 3 primeiros agentes, com "Ver todos os agentes" levando à aba Agentes (M1).
  await expect(botsList(page).getByRole('link')).toHaveCount(3);
  await expect(content(page).getByRole('link', { name: 'Ver todos os agentes' })).toHaveAttribute('href', '/bots');
  await expect(recentChats(page)).toHaveCount(0);
  await expect(homeField(page)).toBeEnabled();
  // A barra inferior não tem Artefatos (M1): nenhum atalho de Artefatos no Início.
  await expect(content(page).getByRole('link', { name: /^Artefatos/ })).toHaveCount(0);
  // A pendência que vence primeiro tem Aprovar e Recusar no cartão, e "Ver todas" leva à aba Aprovações (M6).
  await expect(pendingCard(page).getByRole('button', { name: 'Permitir uma vez' })).toBeVisible();
  await expect(pendingCard(page).getByRole('button', { name: 'Negar' })).toBeVisible();
  await expect(pendingCard(page).getByRole('link', { name: 'Ver todas (2)' })).toHaveAttribute('href', '/pendencias');
  // O campo fica fixo no rodapé (M5), logo acima da barra inferior, em qualquer rolagem; com a página rolada até o fim, a lista de agentes termina acima dele
  // (nada fica escondido atrás do campo). Rola todos os ancestrais roláveis da lista, sem depender de qual deles é o contêiner de rolagem.
  // A medida é do composer inteiro: a pílula (`form.composer`, com o "+", o campo e o botão único) e, abaixo dela, a linha de modelo e effort (MOB-03); o bloco que
  // guarda as duas é o pai da pílula.
  const composerForm = content(page).locator('form.composer').locator('..');
  const barTop = (await page.getByRole('navigation', { name: 'Navegação principal' }).boundingBox())!.y;
  const formBox = (await composerForm.boundingBox())!;
  expect(barTop - (formBox.y + formBox.height), 'o composer fica perto da barra').toBeLessThan(48);
  await botsList(page).evaluate((element) => {
    for (let node = element.parentElement; node; node = node.parentElement) if (node.scrollHeight > node.clientHeight) node.scrollTop = node.scrollHeight;
  });
  const box = (await composerForm.boundingBox())!;
  const list = (await botsList(page).boundingBox())!;
  expect(box.y, 'no fim da rolagem o composer vem depois dos agentes').toBeGreaterThanOrEqual(list.y + list.height);
  expect(barTop - (box.y + box.height), 'o composer continua perto da barra').toBeLessThan(48);
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'inicio-dados-375');
  await page.evaluate(() => document.querySelector('#conteudo > div > div')?.scrollTo({ top: 10_000 }));
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'inicio-dados-375-rolado');
  await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: 'Ajustes' }).click();
  await expect(page).toHaveURL('/?config=');
  const settings = page.getByRole('dialog', { name: 'Ajustes' });
  await expect(settings).toBeVisible();
  // As 9 seções em três blocos (passo 7 do plano do celular): o app e os agentes, as regras e os avisos, a conta e os dados.
  const blocks = settings.getByRole('list');
  await expect(blocks).toHaveCount(3);
  await expect(blocks.nth(0).getByRole('link')).toHaveText([/^Geral/, /^Agentes/, /^Proatividade/, /^Conexões/]);
  await expect(blocks.nth(1).getByRole('link')).toHaveText([/^Permissões/, /^Regras globais/, /^Notificações/]);
  await expect(blocks.nth(2).getByRole('link')).toHaveText([/^Atividade e armazenamento/, /^Conta e segurança/]);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'configuracoes-375');
  expect(problems).toEqual([]);
});

test('a saudação muda em cada faixa do dia (4h59 é noite, 5h dia, 12h tarde, 18h noite), vale o fuso do dono e não o do navegador, e mostra o nome só quando preenchido (A7, A14)', async ({ page }) => {
  const problems = watchPage(page);
  await seed(page);
  const headers = await apiHeaders(page);
  await page.setViewportSize(MOBILE);

  /** Abre o Início com o relógio da página fixo no instante dado e devolve o texto da saudação. */
  const greetingAt = async (at: Date): Promise<string | null> => {
    await page.clock.setFixedTime(at);
    await page.goto('/');
    await expect(greeting(page)).not.toHaveText('');
    return greeting(page).textContent();
  };

  await setPreferences(page, headers, { ownerName: '', timeZone: 'America/Sao_Paulo' });
  expect(await greetingAt(atSaoPaulo(4, 59))).toBe('Boa noite');
  expect(await greetingAt(atSaoPaulo(5, 0))).toBe('Bom dia');
  expect(await greetingAt(atSaoPaulo(11, 59))).toBe('Bom dia');
  expect(await greetingAt(atSaoPaulo(12, 0))).toBe('Boa tarde');
  expect(await greetingAt(atSaoPaulo(17, 59))).toBe('Boa tarde');
  expect(await greetingAt(atSaoPaulo(18, 0))).toBe('Boa noite');

  // O nome aparece depois da vírgula quando "Como te chamar" está preenchido.
  await setPreferences(page, headers, { ownerName: 'Marco' });
  expect(await greetingAt(atSaoPaulo(8))).toBe('Bom dia, Marco');
  expect(await greetingAt(atSaoPaulo(21))).toBe('Boa noite, Marco');

  // O fuso é o do dono, não o do navegador (que segue em São Paulo): 14h em São Paulo são 2h do dia seguinte em Tóquio.
  expect(await greetingAt(atSaoPaulo(14))).toBe('Boa tarde, Marco');
  await setPreferences(page, headers, { timeZone: 'Asia/Tokyo' });
  expect(await greetingAt(atSaoPaulo(14))).toBe('Boa noite, Marco');
  await setPreferences(page, headers, { timeZone: 'America/Sao_Paulo', ownerName: '' });
  expect(problems).toEqual([]);
});

test('abrir o Início e digitar não gravam nada; o texto não enviado volta ao recarregar; a falha mantém o texto; enviar vai à conversa do agente escolhido em "Para" e a abre (A8)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const problems = watchPage(page);
  const data = await seed(page);
  await page.setViewportSize(MOBILE);
  await page.clock.setFixedTime(atSaoPaulo(14));

  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' && request.url().includes('/api/bots/')) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  const messages = `/api/bots/${data.free.id}/messages`;

  await page.goto('/');
  await expect(homeField(page)).toBeEnabled();
  // O destino é o bot livre (o primeiro da lista aguarda aprovação: uma mensagem a ele viraria complemento da execução).
  await chooseHomeTarget(page, data.free);
  await expect(homeField(page)).toBeEnabled();
  await homeField(page).fill('Ini pergunta direta ao Aion');
  // Abrir o Início, escolher o destino e digitar não gravam nada no servidor; o texto fica no aparelho.
  expect(writes).toEqual([]);
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), DRAFT_KEY)).toBe('Ini pergunta direta ao Aion');

  // Recarregar devolve o texto não enviado (o "Para" volta ao padrão, mas o texto é do aparelho, não do destino).
  await page.reload();
  await expect(homeField(page)).toHaveValue('Ini pergunta direta ao Aion');
  await expect(homeField(page)).toBeEnabled();
  await chooseHomeTarget(page, data.free);
  await expect(homeField(page)).toHaveValue('Ini pergunta direta ao Aion');
  await expect(homeField(page)).toBeEnabled();

  // Falha no envio (resposta simulada): o motivo aparece acima do campo e o texto e a página ficam.
  await page.route(`**${messages}`, (route) => route.fulfill({ status: 422, json: { code: 'MODEL_UNAVAILABLE', message: ERROR_CODES.MODEL_UNAVAILABLE.message } }));
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  const alert = page.getByRole('alert').filter({ hasText: ERROR_CODES.MODEL_UNAVAILABLE.message });
  await expect(alert).toBeVisible();
  await expect(homeField(page)).toHaveValue('Ini pergunta direta ao Aion');
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), DRAFT_KEY)).toBe('Ini pergunta direta ao Aion');
  await attachShot(page, testInfo, 'inicio-falha-no-envio-375');
  await page.unroute(`**${messages}`);

  // Enviar de novo: a mensagem vai à conversa do bot escolhido e ela abre; o texto guardado sai.
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await expect(page).toHaveURL(`/bots/${data.free.id}`);
  await expect(page.getByRole('log', { name: 'Conversa' })).toContainText('Resposta: Ini pergunta direta ao Aion');
  expect(await page.evaluate((key) => window.localStorage.getItem(key), DRAFT_KEY)).toBeNull();
  // O Início enviou só a mensagem (a recusada e a aceita), sem gravar modelo nenhum (o dono não mexeu nele).
  expect(writes.filter((write) => write === `POST ${messages}`)).toHaveLength(2);
  expect(writes).not.toContain(`PATCH /api/bots/${data.free.id}/conversation`);

  // De volta ao Início: o campo vazio e o "Para" no último agente aberto neste navegador (o bot livre, aberto pelo envio).
  await page.goto('/');
  await expect(homeField(page)).toHaveValue('');
  await expect(homeTargetChip(page, data.free.name)).toBeVisible();
  expect(problems).toEqual([`422 POST ${messages}`]);
});

test('o modelo e o effort escolhidos no Início só são gravados no envio, na conversa do agente de destino, e o padrão do bot não muda (A8)', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watchPage(page);
  const data = await seed(page);
  const headers = await apiHeaders(page);
  const untouched = { conversation: { model: MODEL, effort: null }, bot: { model: MODEL, effort: null } };
  expect(await modelsOf(page, headers, data.news)).toEqual(untouched);
  await page.setViewportSize(DESKTOP);

  // Effort: de "Padrão" (o da conversa do bot) para "Alto", só na tela do Início.
  await page.goto('/');
  await chooseHomeTarget(page, data.news);
  await expect(homeField(page)).toBeEnabled();
  await page.getByRole('button', { name: 'Effort: Padrão', exact: true }).click();
  const slider = page.getByRole('dialog', { name: 'Effort', exact: true }).getByRole('slider', { name: 'Effort' });
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Alto');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Effort: Alto' })).toBeVisible();
  expect(await modelsOf(page, headers, data.news)).toEqual(untouched); // nada foi gravado só por escolher
  await homeField(page).fill('Ini com effort alto');
  await homeField(page).press('Enter');
  await expect(page).toHaveURL(`/bots/${data.news.id}`);
  await expect(page.getByRole('log', { name: 'Conversa' })).toContainText('Resposta: Ini com effort alto');
  await expect(page.getByRole('button', { name: 'Effort: Alto' })).toBeVisible();
  // O envio gravou a escolha na conversa do bot, como o composer dela; o padrão do bot segue o mesmo.
  expect(await modelsOf(page, headers, data.news)).toEqual({ conversation: { model: MODEL, effort: 'high' }, bot: untouched.bot });

  // Modelo: outro modelo (sem níveis de effort). O "Para" começa no bot recém-aberto e o campo mostra a preferência gravada da conversa dele.
  await page.goto('/');
  await expect(homeTargetChip(page, data.news.name)).toBeVisible();
  await expect(homeField(page)).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Effort: Alto' })).toBeVisible();
  await page.getByRole('button', { name: MODEL, exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Selecionar modelo' });
  await picker.getByRole('list', { name: 'Modelos do OpenCode Go' }).getByRole('button', { name: /^glm-5\.3-flash( |$)/ }).click();
  await expect(picker.getByRole('list', { name: 'Modelos do OpenCode Go' }).getByRole('button', { name: /^glm-5\.3-flash/ })).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'opencode/glm-5.3-flash', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Effort:/ })).toHaveCount(0);
  expect((await modelsOf(page, headers, data.news)).conversation).toEqual({ model: MODEL, effort: 'high' });
  await homeField(page).fill('Ini com outro modelo');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await expect(page).toHaveURL(`/bots/${data.news.id}`);
  await expect(page.getByRole('log', { name: 'Conversa' })).toContainText('Resposta: Ini com outro modelo');
  await expect(page.getByRole('button', { name: 'opencode/glm-5.3-flash', exact: true })).toBeVisible();
  expect(await modelsOf(page, headers, data.news)).toEqual({ conversation: { model: 'opencode/glm-5.3-flash', effort: null }, bot: untouched.bot });
  expect(problems).toEqual([]);
});

test('anexar envia o arquivo à conversa do agente escolhido em "Para"; trocar o destino descarta o anexo e mantém o texto; o arquivo segue com a mensagem (A8)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const problems = watchPage(page);
  const data = await seed(page);
  await page.setViewportSize(MOBILE);
  const calls: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' && request.url().includes('/api/bots/')) calls.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  const attached = (name: string) => page.getByLabel('Arquivos anexados').getByText(name);
  const file = { name: 'nota-inicio.txt', mimeType: 'text/plain', buffer: Buffer.from('Conteúdo da nota do Início') };

  await page.goto('/');
  await chooseHomeTarget(page, data.news);
  await expect(homeField(page)).toBeEnabled();
  await homeField(page).fill('Ini com anexo');
  expect(calls).toEqual([]); // nada até aqui

  // Escolher o arquivo o envia à conversa do destino escolhido.
  await page.getByLabel('Escolher arquivos').setInputFiles(file);
  await expect(attached('nota-inicio.txt')).toBeVisible();
  await expect(page.getByLabel('Arquivos anexados').getByText('Lendo…')).toHaveCount(0);
  expect(calls).toEqual([`POST /api/bots/${data.news.id}/attachments`]);

  // Trocar o destino: o anexo pertence à conversa do anterior e não segue para outra (o composer remontado o exclui do servidor, sem deixá-lo pendente
  // na conversa abandonada); o texto fica.
  await chooseHomeTarget(page, data.free);
  await expect(homeField(page)).toBeEnabled();
  await expect(attached('nota-inicio.txt')).toHaveCount(0);
  await expect(homeField(page)).toHaveValue('Ini com anexo');
  await expect.poll(() => calls.filter((call) => call.startsWith(`DELETE /api/bots/${data.news.id}/attachments/`)).length).toBe(1);
  await page.getByLabel('Escolher arquivos').setInputFiles(file);
  await expect(attached('nota-inicio.txt')).toBeVisible();
  await expect(page.getByLabel('Arquivos anexados').getByText('Lendo…')).toHaveCount(0);
  expect(calls).toEqual([`POST /api/bots/${data.news.id}/attachments`, expect.stringMatching(new RegExp(`^DELETE /api/bots/${data.news.id}/attachments/[^/]+$`)), `POST /api/bots/${data.free.id}/attachments`]);
  await attachShot(page, testInfo, 'inicio-com-anexo-375');
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await expect(page).toHaveURL(`/bots/${data.free.id}`);
  await expect(page.getByRole('log', { name: 'Conversa' })).toContainText('Resposta: Ini com anexo');
  await expect(page.getByRole('log', { name: 'Conversa' }).getByText('nota-inicio.txt').first()).toBeVisible();
  expect(calls.filter((call) => call === `POST /api/bots/${data.free.id}/messages`)).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('o nome gravado em Configurações → Geral aparece na saudação do Início, e apagá-lo a deixa só com a faixa do dia (T10, A14)', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await seed(page);
  const headers = await apiHeaders(page);
  await setPreferences(page, headers, { ownerName: '', timeZone: 'America/Sao_Paulo' });
  await page.setViewportSize(MOBILE);
  try {
    // Pela tela: Início sem nome, o campo de Geral grava "Marco" ("Salvo") e a saudação o usa.
    await page.goto('/');
    await expect(greeting(page)).toHaveText(/^(Bom dia|Boa tarde|Boa noite)$/);
    await openSettings(page, 'geral');
    const name = page.getByRole('textbox', { name: 'Como te chamar' });
    await expect(name).toHaveValue('');
    await name.fill('Marco');
    await name.press('Enter');
    await expect(page.locator('label', { hasText: 'Como te chamar' }).locator('xpath=..').getByText('Salvo', { exact: true })).toBeVisible();
    // Sair do modal pela barra inferior (no celular não há X) mostra o Início, já com o nome na saudação. Com o campo em foco o teclado está aberto e a barra fica
    // escondida (UI-01): o dono fecha o teclado antes.
    await name.blur();
    await page.getByRole('dialog').getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: /^Início/ }).click();
    await expect(page).toHaveURL('/');
    await expect(greeting(page)).toHaveText(/^(Bom dia|Boa tarde|Boa noite), Marco$/);
    await attachShot(page, testInfo, 'inicio-saudacao-com-nome-375');
    expect(problems).toEqual([]);
  } finally {
    await setPreferences(page, headers, { ownerName: '' });
  }
});

test('`/bots` continua abrindo o último bot e o Início do trilho volta ao Início, com a lista de agentes no corpo e sem o painel (A11, WEB-02)', async ({ page }) => {
  const problems = watchPage(page);
  const data = await seed(page);
  await apiLogin(page.context()); // cada teste tem um contexto novo: o cenário já existe, mas o login vale para esta tela
  await page.setViewportSize(DESKTOP);

  await page.goto(`/bots/${data.free.id}`);
  await expect(page.getByRole('heading', { level: 1, name: data.free.name })).toBeVisible();
  await page.goto('/bots');
  await expect(page).toHaveURL(`/bots/${data.free.id}`);

  // Do perfil para o Início pelo trilho: a página é o Início, a lista de agentes fica no corpo (o painel de agentes só existe nas telas de agente, WEB-02) e só
  // o Início fica marcado.
  await page.goto(`/bots/${data.free.id}/perfil`);
  await rail(page).getByRole('link', { name: 'Início' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(greeting(page)).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Agentes' })).toHaveCount(0);
  await expect(content(page).getByRole('list', { name: 'Agentes', exact: true }).getByRole('link').filter({ hasText: data.free.name })).toBeVisible();
  await expect(rail(page).getByRole('link', { name: 'Início' })).toHaveAttribute('aria-current', 'page');
  await expect(rail(page).getByRole('link', { name: /^Agentes/ })).not.toHaveAttribute('aria-current', 'page');
  expect(problems).toEqual([]);
});

test('o resumo do momento omite a parte zerada e diz "Tudo em dia" quando nada trabalha nem espera (A7)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const problems = watchPage(page);
  const data = await seed(page);
  const headers = await apiHeaders(page);
  const request = page.context().request;
  await page.setViewportSize(MOBILE);

  /** Pede a parada de uma execução do bot; a API recusa com 409 a que já terminou. */
  const stop = async ({ runId, bot }: ActivityOwner): Promise<void> => {
    await request.post(`${ORIGIN}/api/bots/${bot.id}/runs/stop?runId=${runId}`, { headers });
  };
  const botState = async (id: string): Promise<string | undefined> =>
    ((await (await request.get(`${ORIGIN}/api/bots`, { headers })).json()) as { bots: { id: string; runState: string }[] }).bots.find((bot) => bot.id === id)?.runState;

  // Para o bot que trabalha: sobram as 2 aprovações, e a parte dos bots sai do resumo (sem "0 agentes trabalhando").
  const view = await activities(page, headers);
  const running = view.items.find((item) => item.bot?.id === data.working.id && item.status === 'running');
  expect(running, 'a execução do bot que trabalha').toBeDefined();
  await stop(running!);
  await expect.poll(() => botState(data.working.id), { timeout: 30_000 }).not.toBe('working');
  await page.goto('/');
  await expect(page.getByText('2 aprovações', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\d+ agentes? trabalhando/)).toHaveCount(0);

  // Para as duas aprovações (uma de cada bot que aguarda): nada trabalha e nada espera, então o resumo diz "Tudo em dia" e o cartão da pendência some.
  for (const pending of (await activities(page, headers)).pending) await stop(pending);
  await expect.poll(async () => (await activities(page, headers)).pending.length, { timeout: 30_000 }).toBe(0);
  await page.goto('/');
  await expect(page.getByText('Tudo em dia', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\d+ aprovaç(ão|ões)/)).toHaveCount(0);
  await expect(pendingCard(page)).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await attachShot(page, testInfo, 'inicio-tudo-em-dia-375');
  expect(problems).toEqual([]);
});
