// E2E do cofre em Ajustes (plano do cofre, passo 3), contra a pilha de produção com o Have I Been Pwned FALSO (`FAKE_LEAKED_PASSWORD` é a única senha que
// ele dá como vazada). Prova, no navegador real, em 1440 e 375 px:
// - a primeira vez: o que o cofre faz, a senha do cofre com o medidor (fraca não libera), a chave de recuperação mostrada uma vez e só liberada com "Guardei";
// - criar um login com a senha gerada no servidor, abrir o item, revelar e copiar, e a senha nunca na URL nem no HTML antes do clique;
// - os filtros Tipo e Situação (menus no desktop, chips no celular), o grupo de reutilizadas e o selo Vazada com "Estou ciente";
// - trancar e o "Destrancar" pedido pela própria ação de revelar; os ajustes do cofre, com a chave de acesso de um agente (passo 4);
// - em 1024 px, lista e item sem rolagem horizontal; no celular, lista, item e formulário, com axe;
// - na conversa (passo 5): o cartão do item que o agente mostrou, com a senha só depois do clique; o rascunho do agente abrindo o formulário preenchido e virando
//   item; e o aviso "Isto parece uma senha" no campo do Início, sem o texto no `localStorage`, com "Salvar no cofre" levando a senha ao formulário.
//
// O cofre é global (dono único) e só se cria uma vez por banco: o arquivo é serial, no projeto `chromium-vault`, e os testes seguintes partem do cofre criado no
// primeiro. Cada teste abre uma sessão nova, que começa trancada (a chave aberta vale por sessão).
import { FAKE_LEAKED_PASSWORD, tableMarker } from '../../../packages/core/src/testing/fake-upstreams';
import type { Page, TestInfo } from '@playwright/test';
import { ORIGIN, apiHeaders, attachShot, ensureCredential, expect, expectNoA11yViolations, expectNoHorizontalScroll, test, uniqueBotName } from './support/fixtures';

test.describe.configure({ mode: 'serial' });

const VAULT_PASSWORD = 'correto cavalo bateria grampo 42';
const REUSED = 'Repetida!Forte#2026xQ';

const dialog = (page: Page) => page.getByTestId('settings-dialog');

/** Destranca a sessão da página pela API (os testes que não provam o "Destrancar" na tela). */
async function unlockByApi(page: Page): Promise<Record<string, string>> {
  const headers = await apiHeaders(page);
  const response = await page.context().request.post(`${ORIGIN}/api/vault/unlock`, { headers, data: { password: VAULT_PASSWORD } });
  expect(response.status(), 'destrancar pela API').toBe(200);
  return headers;
}

async function createByApi(page: Page, headers: Record<string, string>, data: Record<string, unknown>): Promise<string> {
  const response = await page.context().request.post(`${ORIGIN}/api/vault/items`, { headers, data });
  expect(response.status(), `criar ${String(data.name)}`).toBe(201);
  return ((await response.json()) as { item: { id: string } }).item.id;
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await attachShot(page, testInfo, name);
}

test('primeira vez: criar o cofre com senha forte e guardar a chave de recuperação (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await apiHeaders(page);
  await page.goto('/?config=cofre');
  const settings = dialog(page);
  await expect(settings.getByRole('heading', { name: 'Guarde logins e senhas no Aion' })).toBeVisible();
  await shot(page, testInfo, 'cofre-vazio-1440');

  await settings.getByRole('button', { name: 'Criar o cofre' }).click();
  await settings.getByLabel('Senha do cofre').fill('senha12345');
  await settings.getByLabel('Repita a senha').fill('senha12345');
  await expect(settings.getByText('Ainda fácil de adivinhar', { exact: false })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Criar o cofre' })).toBeDisabled();

  await settings.getByLabel('Senha do cofre').fill(VAULT_PASSWORD);
  await settings.getByLabel('Repita a senha').fill(VAULT_PASSWORD);
  await expect(settings.getByText('Boa para proteger o cofre inteiro.')).toBeVisible();
  await shot(page, testInfo, 'cofre-criar-1440');
  await settings.getByRole('button', { name: 'Criar o cofre' }).click();

  const key = settings.getByLabel('Chave de recuperação');
  await expect(key).toBeVisible();
  await expect(key).toHaveText(/^([0-9A-Z]{6}){8}$/);
  const open = settings.getByRole('button', { name: 'Abrir o cofre' });
  await expect(open).toBeDisabled();
  await shot(page, testInfo, 'cofre-recuperacao-1440');
  await settings.getByLabel('Guardei a chave num lugar seguro').check();
  await open.click();

  await expect(settings.getByText('O cofre está vazio')).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Destrancado · Trancar' })).toBeVisible();
  // A senha do cofre e a chave nunca vão para a URL.
  expect(page.url()).not.toContain(encodeURIComponent(VAULT_PASSWORD));
});

test('criar um login com senha gerada, revelar, trancar e destrancar pela ação (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await unlockByApi(page);
  await page.goto('/?config=cofre');
  const settings = dialog(page);
  await settings.getByRole('button', { name: 'Novo item' }).click();
  await page.getByRole('menuitem', { name: 'Login' }).click();
  await expect(page).toHaveURL(/config=cofre&item=novo-login/);
  await expect(settings.getByRole('heading', { name: 'Novo login' })).toBeVisible();

  await settings.getByLabel('Nome', { exact: true }).fill('Amazon');
  await settings.getByLabel('Endereço do site').fill('amazon.com.br');
  await settings.getByLabel('Usuário').fill('marco@exemplo.com');
  await settings.getByRole('button', { name: 'Gerar senha' }).click();
  const password = settings.getByLabel('Senha', { exact: true });
  await expect(password).toHaveValue(/.{20}/);
  await settings.getByRole('button', { name: 'Ajustar o gerador' }).click();
  await expect(settings.getByRole('radiogroup', { name: 'Tipo de senha' })).toBeVisible();
  await shot(page, testInfo, 'cofre-novo-gerador-1440');
  const generated = await password.inputValue();
  await settings.getByRole('button', { name: 'Salvar no cofre' }).click();

  await expect(settings.getByRole('heading', { level: 3, name: 'Amazon' })).toBeVisible();
  await expect(page).toHaveURL(/config=cofre&item=[0-9a-f-]{36}$/);
  // Antes de revelar, a senha não está na página nem na URL.
  expect(await page.content()).not.toContain(generated);
  expect(page.url()).not.toContain(encodeURIComponent(generated));
  await settings.getByRole('button', { name: 'Revelar senha' }).click();
  await expect(settings.getByText(generated, { exact: true })).toBeVisible();
  await shot(page, testInfo, 'cofre-item-revelado-1440');
  await settings.getByRole('button', { name: 'Esconder senha' }).click();
  await expect(settings.getByText(generated, { exact: true })).toHaveCount(0);

  // Trancado, revelar abre o "Destrancar"; a senha errada é recusada, a certa repete o pedido e mostra a senha.
  await settings.getByRole('button', { name: 'Destrancado · Trancar' }).click();
  await expect(settings.getByRole('button', { name: 'Trancado · Destrancar' })).toBeVisible();
  await settings.getByRole('button', { name: 'Revelar senha' }).click();
  const unlock = page.getByRole('dialog', { name: 'Destrancar o cofre' });
  await expect(unlock).toBeVisible();
  await shot(page, testInfo, 'cofre-destrancar-1440');
  await unlock.getByLabel('Senha do cofre').fill('errada errada errada');
  await unlock.getByRole('button', { name: 'Destrancar' }).click();
  await expect(unlock.getByText('Senha do cofre incorreta.')).toBeVisible();
  await unlock.getByLabel('Senha do cofre').fill(VAULT_PASSWORD);
  await unlock.getByRole('button', { name: 'Destrancar' }).click();
  await expect(unlock).toBeHidden();
  await expect(settings.getByText(generated, { exact: true })).toBeVisible();
});

test('filtros Tipo e Situação, grupo de reutilizadas, vazada com "Estou ciente" e ajustes do cofre (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const headers = await unlockByApi(page);
  await createByApi(page, headers, { kind: 'login', name: 'Netflix', url: 'netflix.com', username: 'marco@exemplo.com', password: REUSED });
  await createByApi(page, headers, { kind: 'login', name: 'iFood', url: 'ifood.com.br', username: 'marco@exemplo.com', password: REUSED });
  const leakedId = await createByApi(page, headers, { kind: 'password', name: 'Roteador antigo', password: FAKE_LEAKED_PASSWORD });
  await createByApi(page, headers, { kind: 'note', name: 'Códigos de recuperação', note: 'abc-123 def-456' });

  await page.goto('/?config=cofre');
  const settings = dialog(page);
  await expect(settings.getByRole('list', { name: 'Itens do cofre' }).getByRole('listitem')).toHaveCount(5);
  await shot(page, testInfo, 'cofre-lista-1440');

  await settings.getByRole('button', { name: 'Tipo: Tudo' }).click();
  await page.getByRole('menuitemradio', { name: /^Login/ }).click();
  await expect(settings.getByRole('list', { name: 'Itens do cofre' }).getByRole('listitem')).toHaveCount(3);
  await settings.getByRole('button', { name: 'Situação: Qualquer' }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Reutilizada\s*2$/ })).toBeVisible();
  await page.getByRole('menuitemradio', { name: /^Reutilizada/ }).click();
  const group = settings.getByRole('region', { name: 'Mesma senha em 2 itens' });
  await expect(group).toBeVisible();
  await shot(page, testInfo, 'cofre-reutilizadas-1440');
  await group.getByRole('button', { name: 'Aceitar o grupo' }).click();
  await expect(settings.getByText('Nenhum item com esta busca ou estes filtros.')).toBeVisible();
  await settings.getByRole('button', { name: 'Limpar filtros' }).click();

  await page.goto(`/?config=cofre&item=${leakedId}`);
  await expect(settings.getByText('Esta senha apareceu em 7 vazamentos')).toBeVisible();
  await settings.getByRole('button', { name: 'Estou ciente' }).click();
  await expect(settings.getByText('O selo só sai quando a senha mudar', { exact: false })).toBeVisible();
  await shot(page, testInfo, 'cofre-vazada-1440');

  await settings.getByRole('button', { name: 'Ajustes do cofre' }).click();
  await expect(settings.getByRole('heading', { name: 'Ajustes do cofre' })).toBeVisible();
  await settings.getByLabel('Trancar sozinho depois de').selectOption('15');
  await expect(settings.getByLabel('Trancar sozinho depois de')).toHaveValue('15');
  // Agentes com acesso: o agente nasce sem acesso e a chave grava na hora.
  const agentName = `Agente do cofre ${Date.now()}`;
  const created = await page.context().request.post(`${ORIGIN}/api/bots`, { headers: await apiHeaders(page), data: { name: agentName, color: '#60A5FA' } });
  expect(created.status(), 'criar o agente').toBe(201);
  await page.goto('/?config=cofre');
  await settings.getByRole('button', { name: 'Ajustes do cofre' }).click();
  const access = settings.getByRole('switch', { name: `Acesso de ${agentName} ao cofre` });
  await expect(access).toHaveAttribute('aria-checked', 'false');
  await access.click();
  await expect(access).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByRole('list', { name: 'Agentes com acesso ao cofre' }).getByText('Pode achar e preparar itens')).toBeVisible();
  await shot(page, testInfo, 'cofre-ajustes-1440');
  await expectNoA11yViolations(page);

  // 1024 px: a lista e o item seguem lado a lado dentro do modal, sem rolagem horizontal.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/?config=cofre');
  await expect(settings.getByRole('list', { name: 'Itens do cofre' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-lista-1024');
  await settings.getByRole('button', { name: /Netflix/ }).click();
  await expect(settings.getByRole('heading', { level: 3, name: 'Netflix' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-item-1024');
});

test('conversa: cartão do item, rascunho do agente e aviso de senha no campo (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await ensureCredential(page, 'provider', 'valid-e2e-cofre-1111');
  const headers = await unlockByApi(page);
  const secret = 'Cartao#Teste2026x';
  const itemId = await createByApi(page, headers, { kind: 'login', name: 'Banco do cofre', url: 'banco.exemplo.com', username: 'dono@exemplo.com', password: secret });
  const name = uniqueBotName('Agente cofre');
  const created = await page.context().request.post(`${ORIGIN}/api/bots`, { headers, data: { name, color: '#60A5FA', model: 'opencode/glm-5.1', effort: null, stepLimit: 25 } });
  expect(created.status(), 'criar o agente').toBe(201);
  const botId = ((await created.json()) as { id: string }).id;
  expect((await page.context().request.put(`${ORIGIN}/api/vault/access`, { headers, data: { botId, allowed: true } })).status(), 'liberar o cofre').toBe(200);
  const send = async (content: string) => expect((await page.context().request.post(`${ORIGIN}/api/bots/${botId}/messages`, { headers, data: { content } })).status(), 'enviar').toBe(201);

  // Item: o cartão mostra o nome e o usuário mascarado; a senha só existe na página depois de "Revelar senha".
  await send(tableMarker('vault_offer', { itemId }));
  await page.goto(`/bots/${botId}`);
  const itemCard = page.getByRole('region', { name: 'Banco do cofre' });
  await expect(itemCard).toBeVisible({ timeout: 15_000 });
  await expect(itemCard.getByText('Login · banco.exemplo.com')).toBeVisible();
  expect(await page.content()).not.toContain(secret);
  await itemCard.getByRole('button', { name: 'Revelar senha' }).click();
  await expect(itemCard.getByText(secret)).toBeVisible();
  await shot(page, testInfo, 'cofre-cartao-item-1440');
  await itemCard.getByRole('button', { name: 'Esconder senha' }).click();
  await expect(itemCard.getByText(secret)).toHaveCount(0);

  // Rascunho: o agente prepara, o dono abre o formulário preenchido, gera a senha e salva; o cartão passa a dizer que o rascunho foi usado.
  await send(tableMarker('vault_prepare', { kind: 'login', name: 'Mercado', url: 'mercado.exemplo.com', username: 'dono@exemplo.com', siteRule: { maxLength: 16, sets: { upper: true, lower: true, digits: true, symbols: false }, symbols: '' } }));
  const draftCard = page.getByRole('region', { name: `${name} preparou um login` });
  await expect(draftCard).toBeVisible({ timeout: 15_000 });
  await expect(draftCard.getByText('Regra sugerida: até 16 caracteres, sem símbolos.', { exact: false })).toBeVisible();
  await shot(page, testInfo, 'cofre-cartao-rascunho-1440');
  await expectNoA11yViolations(page);
  await draftCard.getByRole('link', { name: 'Abrir o formulário' }).click();
  const settings = dialog(page);
  await expect(settings.getByText(`Preparado por ${name}`)).toBeVisible();
  await expect(settings.getByLabel('Nome')).toHaveValue('Mercado');
  await settings.getByRole('button', { name: 'Gerar' }).click();
  await shot(page, testInfo, 'cofre-rascunho-formulario-1440');
  await settings.getByRole('button', { name: 'Salvar no cofre' }).click();
  await expect(settings.getByRole('heading', { level: 3, name: 'Mercado' })).toBeVisible();
  await page.goto(`/bots/${botId}`);
  await expect(page.getByRole('region', { name: `${name} preparou um login · rascunho usado, descartado ou vencido` })).toBeVisible();

  // Aviso de senha no campo do Início: aparece, o texto não fica no aparelho e "Salvar no cofre" leva a senha ao formulário de senha nova.
  await page.goto('/');
  const field = page.getByRole('textbox', { name: /^Pergunte a / });
  await field.fill('a senha do wifi é Casa#2024!');
  const warning = page.getByRole('status').filter({ hasText: 'Isto parece uma senha' });
  await expect(warning).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(window.localStorage))).not.toContain('Casa#2024!');
  await shot(page, testInfo, 'cofre-aviso-senha-1440');
  await field.fill('qual meu login do banco?');
  await expect(warning).toHaveCount(0);
  await field.fill('a senha do wifi é Casa#2024!');
  await warning.getByRole('link', { name: 'Salvar no cofre' }).click();
  await expect(settings.getByRole('heading', { level: 3, name: 'Nova senha' })).toBeVisible();
  await expect(settings.getByLabel('Senha', { exact: true })).toHaveValue('Casa#2024!');
  expect(page.url()).not.toContain('Casa');
});

test('celular: lista com chips, item e formulário sem rolagem horizontal, com axe (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await unlockByApi(page);
  await page.goto('/?config=cofre');
  const settings = dialog(page);
  await expect(settings.getByRole('group', { name: 'Tipo' })).toBeVisible();
  await expect(settings.getByRole('group', { name: 'Situação' }).getByRole('button', { name: /^Vazada · 1$/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await shot(page, testInfo, 'cofre-lista-375');

  await settings.getByRole('button', { name: /Amazon/ }).click();
  await expect(settings.getByRole('heading', { level: 3, name: 'Amazon' })).toBeVisible();
  await expect(settings.getByRole('link', { name: 'Voltar ao cofre' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-item-375');
  await settings.getByRole('link', { name: 'Voltar ao cofre' }).click();

  await settings.getByRole('button', { name: 'Novo item' }).click();
  await page.getByRole('button', { name: /^PIN/ }).click();
  await expect(settings.getByRole('heading', { name: 'Novo PIN' })).toBeVisible();
  await settings.getByLabel('Nome', { exact: true }).fill('Cartão');
  await settings.getByLabel('PIN', { exact: true }).fill('12a34');
  await expect(settings.getByLabel('PIN', { exact: true })).toHaveValue('1234');
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-pin-375');
  // Alteração não salva: voltar pergunta antes de descartar.
  await settings.getByRole('link', { name: 'Voltar ao cofre' }).click();
  const discard = page.getByRole('dialog', { name: 'Descartar as alterações?' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Descartar' }).click();
  await expect(page).toHaveURL(/config=cofre$/);
});
