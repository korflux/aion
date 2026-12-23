// E2E da página do cofre (`/cofre`, plano do cofre: passo 3 e a V16 do passo 8), contra a pilha de produção com o Have I Been Pwned FALSO (`FAKE_LEAKED_PASSWORD` é a única senha que
// ele dá como vazada). Prova, no navegador real, em 1440 e 375 px:
// - a primeira vez: o que o cofre faz, a senha do cofre com o medidor (fraca não libera), a chave de recuperação mostrada uma vez e só liberada com "Guardei";
// - criar um login com a senha gerada no servidor, abrir o item, revelar e copiar, e a senha nunca na URL nem no HTML antes do clique;
// - os filtros Tipo e Situação (menus no desktop, chips no celular), o grupo de reutilizadas e o selo Vazada com "Estou ciente";
// - trancar e o "Destrancar" pedido pela própria ação de revelar; os ajustes do cofre, com a chave de acesso de um agente (passo 4);
// - em 1024 px, lista e item sem rolagem horizontal; no celular, lista, item e formulário, com axe;
// - na conversa (passo 5): o cartão do item que o agente mostrou, com a senha só depois do clique; o rascunho do agente abrindo o formulário preenchido e virando
//   item; e o aviso "Isto parece uma senha" no campo do Início, sem o texto no `localStorage`, com "Salvar no cofre" levando a senha ao formulário;
// - o destino (V16): Cofre no pé do trilho e na barra do celular, a seção fora de Ajustes e o endereço antigo `?config=cofre&item=` abrindo a página.
//
// O cofre é global (dono único) e só se cria uma vez por banco: o arquivo é serial, no projeto `chromium-vault`, e os testes seguintes partem do cofre criado no
// primeiro. Cada teste abre uma sessão nova, que começa trancada (a chave aberta vale por sessão).
import { readFileSync } from 'node:fs';
import { FAKE_LEAKED_PASSWORD, tableMarker } from '../../../packages/core/src/testing/fake-upstreams';
import type { Page, TestInfo } from '@playwright/test';
import { ORIGIN, apiHeaders, attachShot, ensureCredential, expect, expectNoA11yViolations, expectNoHorizontalScroll, test, uniqueBotName } from './support/fixtures';

test.describe.configure({ mode: 'serial' });

const VAULT_PASSWORD = 'correto cavalo bateria grampo 42';
const REUSED = 'Repetida!Forte#2026xQ';

/** O conteúdo da página (o `<main>` do shell); diálogos e folhas abrem por cima, fora dele. */
const vaultPage = (page: Page) => page.locator('#conteudo');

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
  await page.goto('/cofre');
  const vault = vaultPage(page);
  await expect(vault.getByRole('heading', { name: 'Guarde logins e senhas no Aion' })).toBeVisible();
  await shot(page, testInfo, 'cofre-vazio-1440');

  await vault.getByRole('button', { name: 'Criar o cofre' }).click();
  await vault.getByLabel('Senha do cofre').fill('senha12345');
  await vault.getByLabel('Repita a senha').fill('senha12345');
  await expect(vault.getByText('Ainda fácil de adivinhar', { exact: false })).toBeVisible();
  await expect(vault.getByRole('button', { name: 'Criar o cofre' })).toBeDisabled();

  await vault.getByLabel('Senha do cofre').fill(VAULT_PASSWORD);
  await vault.getByLabel('Repita a senha').fill(VAULT_PASSWORD);
  await expect(vault.getByText('Boa para proteger o cofre inteiro.')).toBeVisible();
  await shot(page, testInfo, 'cofre-criar-1440');
  await vault.getByRole('button', { name: 'Criar o cofre' }).click();

  const key = vault.getByLabel('Chave de recuperação');
  await expect(key).toBeVisible();
  await expect(key).toHaveText(/^([0-9A-Z]{6}){8}$/);
  const proceed = vault.getByRole('button', { name: 'Continuar' });
  await expect(proceed).toBeDisabled();
  await shot(page, testInfo, 'cofre-recuperacao-1440');
  await vault.getByLabel('Guardei a chave num lugar seguro').check();
  await proceed.click();

  // Setup (V17): quem pode usar o cofre, logo depois da chave; cada chave grava na hora e "Concluir" abre o cofre.
  await expect(vault.getByRole('heading', { name: 'Quem pode usar o cofre' })).toBeVisible();
  await expect(vault.getByText('Agente novo nasce sem acesso e pode pedir na conversa.', { exact: false })).toBeVisible();
  await shot(page, testInfo, 'cofre-setup-agentes-1440');
  await vault.getByRole('button', { name: 'Concluir' }).click();

  await expect(vault.getByText('O cofre está vazio')).toBeVisible();
  await expect(vault.getByRole('button', { name: 'Destrancado · Trancar' })).toBeVisible();
  // A senha do cofre e a chave nunca vão para a URL.
  expect(page.url()).not.toContain(encodeURIComponent(VAULT_PASSWORD));
});

test('criar um login com senha gerada, revelar, trancar e destrancar pela ação (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await unlockByApi(page);
  await page.goto('/cofre');
  const vault = vaultPage(page);
  await vault.getByRole('button', { name: 'Novo item' }).click();
  await page.getByRole('menuitem', { name: 'Login' }).click();
  await expect(page).toHaveURL(/\/cofre\?item=novo-login$/);
  await expect(vault.getByRole('heading', { name: 'Novo login' })).toBeVisible();

  await vault.getByLabel('Nome', { exact: true }).fill('Amazon');
  await vault.getByLabel('Endereço do site').fill('amazon.com.br');
  await vault.getByLabel('Usuário').fill('marco@exemplo.com');
  await vault.getByRole('button', { name: 'Gerar senha' }).click();
  const password = vault.getByLabel('Senha', { exact: true });
  await expect(password).toHaveValue(/.{20}/);
  await vault.getByRole('button', { name: 'Ajustar o gerador' }).click();
  await expect(vault.getByRole('radiogroup', { name: 'Tipo de senha' })).toBeVisible();
  await shot(page, testInfo, 'cofre-novo-gerador-1440');
  const generated = await password.inputValue();
  await vault.getByRole('button', { name: 'Salvar no cofre' }).click();

  await expect(vault.getByRole('heading', { level: 3, name: 'Amazon' })).toBeVisible();
  await expect(page).toHaveURL(/\/cofre\?item=[0-9a-f-]{36}$/);
  // Antes de revelar, a senha não está na página nem na URL.
  expect(await page.content()).not.toContain(generated);
  expect(page.url()).not.toContain(encodeURIComponent(generated));
  await vault.getByRole('button', { name: 'Revelar senha' }).click();
  await expect(vault.getByText(generated, { exact: true })).toBeVisible();
  await shot(page, testInfo, 'cofre-item-revelado-1440');
  await vault.getByRole('button', { name: 'Esconder senha' }).click();
  await expect(vault.getByText(generated, { exact: true })).toHaveCount(0);

  // Trancado, revelar abre o "Destrancar"; a senha errada é recusada, a certa repete o pedido e mostra a senha.
  await vault.getByRole('button', { name: 'Destrancado · Trancar' }).click();
  await expect(vault.getByRole('button', { name: 'Trancado · Destrancar' })).toBeVisible();
  await vault.getByRole('button', { name: 'Revelar senha' }).click();
  const unlock = page.getByRole('dialog', { name: 'Destrancar o cofre' });
  await expect(unlock).toBeVisible();
  await shot(page, testInfo, 'cofre-destrancar-1440');
  await unlock.getByLabel('Senha do cofre').fill('errada errada errada');
  await unlock.getByRole('button', { name: 'Destrancar' }).click();
  await expect(unlock.getByText('Senha do cofre incorreta.')).toBeVisible();
  await unlock.getByLabel('Senha do cofre').fill(VAULT_PASSWORD);
  await unlock.getByRole('button', { name: 'Destrancar' }).click();
  await expect(unlock).toBeHidden();
  await expect(vault.getByText(generated, { exact: true })).toBeVisible();
});

test('filtros Tipo e Situação, grupo de reutilizadas, vazada com "Estou ciente" e ajustes do cofre (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const headers = await unlockByApi(page);
  await createByApi(page, headers, { kind: 'login', name: 'Netflix', url: 'netflix.com', username: 'marco@exemplo.com', password: REUSED });
  await createByApi(page, headers, { kind: 'login', name: 'iFood', url: 'ifood.com.br', username: 'marco@exemplo.com', password: REUSED });
  const leakedId = await createByApi(page, headers, { kind: 'password', name: 'Roteador antigo', password: FAKE_LEAKED_PASSWORD });
  await createByApi(page, headers, { kind: 'note', name: 'Códigos de recuperação', note: 'abc-123 def-456' });

  await page.goto('/cofre');
  const vault = vaultPage(page);
  await expect(vault.getByRole('list', { name: 'Itens do cofre' }).getByRole('listitem')).toHaveCount(5);
  await shot(page, testInfo, 'cofre-lista-1440');

  await vault.getByRole('button', { name: 'Tipo: Tudo' }).click();
  await page.getByRole('menuitemradio', { name: /^Login/ }).click();
  await expect(vault.getByRole('list', { name: 'Itens do cofre' }).getByRole('listitem')).toHaveCount(3);
  await vault.getByRole('button', { name: 'Situação: Qualquer' }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Reutilizada\s*2$/ })).toBeVisible();
  await page.getByRole('menuitemradio', { name: /^Reutilizada/ }).click();
  const group = vault.getByRole('region', { name: 'Mesma senha em 2 itens' });
  await expect(group).toBeVisible();
  await shot(page, testInfo, 'cofre-reutilizadas-1440');
  await group.getByRole('button', { name: 'Aceitar o grupo' }).click();
  await expect(vault.getByText('Nenhum item com esta busca ou estes filtros.')).toBeVisible();
  await vault.getByRole('button', { name: 'Limpar filtros' }).click();

  await page.goto(`/cofre?item=${leakedId}`);
  await expect(vault.getByText('Esta senha apareceu em 7 vazamentos')).toBeVisible();
  await vault.getByRole('button', { name: 'Estou ciente' }).click();
  await expect(vault.getByText('O selo só sai quando a senha mudar', { exact: false })).toBeVisible();
  await shot(page, testInfo, 'cofre-vazada-1440');

  await vault.getByRole('button', { name: 'Ajustes do cofre' }).click();
  await expect(vault.getByRole('heading', { name: 'Ajustes do cofre' })).toBeVisible();
  await vault.getByLabel('Trancar sozinho depois de').selectOption('15');
  await expect(vault.getByLabel('Trancar sozinho depois de')).toHaveValue('15');
  // Agentes com acesso: o agente nasce sem acesso e a chave grava na hora.
  const agentName = `Agente do cofre ${Date.now()}`;
  // Reaproveita a sessão destrancada: `apiHeaders` entraria de novo, numa sessão nova em que o cofre começa trancado.
  const created = await page.context().request.post(`${ORIGIN}/api/bots`, { headers, data: { name: agentName, color: '#60A5FA' } });
  expect(created.status(), 'criar o agente').toBe(201);
  await page.goto('/cofre');
  await vault.getByRole('button', { name: 'Ajustes do cofre' }).click();
  const access = vault.getByRole('switch', { name: `Acesso de ${agentName} ao cofre` });
  await expect(access).toHaveAttribute('aria-checked', 'false');
  await access.click();
  await expect(access).toHaveAttribute('aria-checked', 'true');
  await expect(vault.getByRole('list', { name: 'Agentes com acesso ao cofre' }).getByText('Pode achar e preparar itens')).toBeVisible();
  await shot(page, testInfo, 'cofre-ajustes-1440');
  await expectNoA11yViolations(page);

  // Exportar .txt (V19): aviso, contagem por tipo e a senha de novo; a errada é recusada sem baixar, a certa baixa o arquivo do Kaspersky.
  await vault.getByRole('button', { name: 'Exportar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Exportar .txt' });
  await expect(dialog.getByText('O arquivo sai sem proteção')).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Itens que vão no arquivo' })).toContainText('Senhas e PINs');
  await dialog.getByLabel('Senha do cofre').fill('senha errada');
  await dialog.getByRole('button', { name: /^Exportar \d+ ite/ }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Senha atual do cofre incorreta.');
  await expectNoA11yViolations(page);
  await shot(page, testInfo, 'cofre-exportar-1440');
  await dialog.getByLabel('Senha do cofre').fill(VAULT_PASSWORD);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: /^Exportar \d+ ite/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^aion-cofre-\d{4}-\d{2}-\d{2}\.txt$/);
  const exported = readFileSync(await download.path(), 'utf8');
  expect(exported.startsWith('Websites\r\n')).toBe(true);
  expect(exported).toContain(`Website name: Netflix\r\nWebsite URL: netflix.com\r\nLogin name: \r\nLogin: marco@exemplo.com\r\nPassword: ${REUSED}`);
  expect(exported).toContain('Name: Códigos de recuperação\r\nText: abc-123 def-456');
  await expect(dialog).toHaveCount(0);
  // O texto exportado não fica na página depois do download.
  expect(await page.content()).not.toContain(REUSED);

  // Importar .txt (V20): a prévia mostra o que entra e a duplicata (já no cofre, desligada); ligada, ela entra como item novo.
  const importFile = [
    'Websites', '', 'Website name: Netflix', 'Website URL: https://www.netflix.com/', 'Login name: ', 'Login: marco@exemplo.com', 'Password: Outra#Senha-91', 'Comment: ', '', '---', '',
    'Website name: Padaria', 'Website URL: https://padaria.exemplo.com/', 'Login name: ', 'Login: cliente', 'Password: Pao#Quente-2024', 'Comment: ', '', '---', '',
    'Website name: Sem senha', 'Website URL: https://semsenha.exemplo.com/', 'Login name: ', 'Login: alguem', 'Password: ', 'Comment: ', '', '---', '',
    'Notes', '', 'Name: Recado', 'Text: lembrar do pão', '', '---', '', '',
  ].join('\r\n');
  await vault.getByRole('button', { name: 'Importar', exact: true }).click();
  const importing = page.getByRole('dialog', { name: 'Importar do Kaspersky' });
  await importing.locator('input[type="file"]').setInputFiles({ name: 'kaspersky.txt', mimeType: 'text/plain', buffer: Buffer.from(importFile) });
  await expect(importing.getByText('3 itens lidos')).toBeVisible();
  const duplicate = importing.getByRole('switch', { name: 'Importar netflix.com mesmo assim' });
  await expect(duplicate).toHaveAttribute('aria-checked', 'false');
  await expect(importing.getByText('1 item sem senha ficou de fora.')).toBeVisible();
  await expect(importing.getByRole('button', { name: 'Importar 2 itens' })).toBeEnabled();
  await expectNoA11yViolations(page);
  await shot(page, testInfo, 'cofre-importar-previa-1440');
  await duplicate.click();
  await importing.getByRole('button', { name: 'Importar 3 itens' }).click();
  await expect(importing).toHaveCount(0);
  await expect(page.getByText('3 itens importados', { exact: false })).toBeVisible();
  expect(await page.content()).not.toContain('Pao#Quente-2024');

  // 1024 px: a lista e o item seguem lado a lado na página do cofre, sem rolagem horizontal.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/cofre');
  await expect(vault.getByRole('list', { name: 'Itens do cofre' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-lista-1024');
  // Dois "Netflix" depois da importação acima: abre o primeiro.
  await vault.getByRole('button', { name: /Netflix/ }).first().click();
  await expect(vault.getByRole('heading', { level: 3, name: 'Netflix' })).toBeVisible();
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
  // Celular: o cartão cabe em 375 px, com as ações dividindo a largura e sem rolagem horizontal.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(itemCard.getByRole('link', { name: 'Ver no cofre' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-cartao-item-375');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Rascunho: o agente prepara, o dono abre o formulário preenchido, gera a senha e salva; o cartão passa a dizer que o rascunho foi usado.
  await send(tableMarker('vault_prepare', { kind: 'login', name: 'Mercado', url: 'mercado.exemplo.com', username: 'dono@exemplo.com', siteRule: { maxLength: 16, sets: { upper: true, lower: true, digits: true, symbols: false }, symbols: '' } }));
  const draftCard = page.getByRole('region', { name: `${name} preparou um login` });
  await expect(draftCard).toBeVisible({ timeout: 15_000 });
  await expect(draftCard.getByText('Regra sugerida: até 16 caracteres, sem símbolos.', { exact: false })).toBeVisible();
  await shot(page, testInfo, 'cofre-cartao-rascunho-1440');
  await expectNoA11yViolations(page);
  await draftCard.getByRole('link', { name: 'Abrir o formulário' }).click();
  const vault = vaultPage(page);
  await expect(vault.getByText(`Preparado por ${name}`)).toBeVisible();
  await expect(vault.getByLabel('Nome')).toHaveValue('Mercado');
  await vault.getByRole('button', { name: 'Gerar' }).click();
  await shot(page, testInfo, 'cofre-rascunho-formulario-1440');
  await vault.getByRole('button', { name: 'Salvar no cofre' }).click();
  await expect(vault.getByRole('heading', { level: 3, name: 'Mercado' })).toBeVisible();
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
  await expect(vault.getByRole('heading', { level: 3, name: 'Nova senha' })).toBeVisible();
  await expect(vault.getByLabel('Senha', { exact: true })).toHaveValue('Casa#2024!');
  expect(page.url()).not.toContain('Casa');
});

test('pedido de acesso (V18): o agente sem acesso pede, o dono libera no cartão e o agente passa a usar o cofre (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await ensureCredential(page, 'provider', 'valid-e2e-cofre-1111');
  const headers = await unlockByApi(page);
  const name = uniqueBotName('Agente pede');
  const created = await page.context().request.post(`${ORIGIN}/api/bots`, { headers, data: { name, color: '#F472B6', model: 'opencode/glm-5.1', effort: null, stepLimit: 25 } });
  expect(created.status(), 'criar o agente').toBe(201);
  const botId = ((await created.json()) as { id: string }).id;
  const send = async (content: string) => expect((await page.context().request.post(`${ORIGIN}/api/bots/${botId}/messages`, { headers, data: { content } })).status(), 'enviar').toBe(201);
  const allowed = async () => ((await (await page.context().request.get(`${ORIGIN}/api/vault/access`, { headers })).json()) as { bots: { id: string; allowed: boolean }[] }).bots.find((bot) => bot.id === botId)?.allowed;
  expect(await allowed()).toBe(false);

  await send(tableMarker('vault_request_access', {}));
  await page.goto(`/bots/${botId}`);
  const request = page.getByRole('region', { name: `Liberar o cofre para ${name}?` });
  await expect(request).toBeVisible({ timeout: 15_000 });
  await expect(request.getByText('Senha, nota e campos secretos nunca chegam ao agente.', { exact: false })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await shot(page, testInfo, 'cofre-pedido-375');
  await request.getByRole('button', { name: 'Liberar' }).click();
  await expect(page.getByRole('region', { name: `Cofre liberado para ${name}` })).toBeVisible();
  expect(await allowed()).toBe(true);
});

test('celular: lista com chips, item e formulário sem rolagem horizontal, com axe (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await unlockByApi(page);
  await page.goto('/cofre');
  const vault = vaultPage(page);
  await expect(vault.getByRole('group', { name: 'Tipo' })).toBeVisible();
  // Aba própria na barra (V16), ativa nesta página.
  await expect(page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: 'Cofre' })).toHaveAttribute('aria-current', 'page');
  await expect(vault.getByRole('group', { name: 'Situação' }).getByRole('button', { name: /^Vazada · 1$/ })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
  await shot(page, testInfo, 'cofre-lista-375');

  await vault.getByRole('button', { name: /Amazon/ }).click();
  await expect(vault.getByRole('heading', { level: 3, name: 'Amazon' })).toBeVisible();
  await expect(vault.getByRole('button', { name: 'Voltar ao cofre' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-item-375');
  await vault.getByRole('button', { name: 'Voltar ao cofre' }).click();

  await vault.getByRole('button', { name: 'Novo item' }).click();
  await page.getByRole('button', { name: /^PIN/ }).click();
  await expect(vault.getByRole('heading', { name: 'Novo PIN' })).toBeVisible();
  await vault.getByLabel('Nome', { exact: true }).fill('Cartão');
  await vault.getByLabel('PIN', { exact: true }).fill('12a34');
  await expect(vault.getByLabel('PIN', { exact: true })).toHaveValue('1234');
  await expectNoHorizontalScroll(page);
  await shot(page, testInfo, 'cofre-pin-375');
  // Alteração não salva: voltar pergunta antes de descartar.
  await vault.getByRole('button', { name: 'Voltar ao cofre' }).click();
  const discard = page.getByRole('dialog', { name: 'Descartar as alterações?' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Descartar' }).click();
  await expect(page).toHaveURL(/\/cofre$/);
});

test('destino próprio (V16): Cofre no pé do trilho, fora de Ajustes, e o endereço antigo abre a página (1440)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await unlockByApi(page);
  await page.goto('/');
  const rail = page.getByRole('navigation', { name: 'Navegação principal' });
  await rail.getByRole('link', { name: 'Cofre' }).click();
  await expect(page).toHaveURL(/\/cofre$/);
  await expect(rail.getByRole('link', { name: 'Cofre' })).toHaveAttribute('aria-current', 'page');
  await expect(vaultPage(page).getByRole('heading', { level: 1, name: 'Cofre' })).toBeVisible();

  // Ajustes tem 9 seções, sem o Cofre.
  await page.goto('/?config=geral');
  await expect(page.getByRole('navigation', { name: 'Seções de Configurações' }).getByRole('link', { name: 'Cofre' })).toHaveCount(0);

  // O endereço antigo da seção, com um item, leva à página do cofre com o mesmo item.
  await page.goto('/?config=cofre&item=ajustes');
  await expect(page).toHaveURL(/\/cofre\?item=ajustes$/);
  await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
});

test('lista longa no desktop: o item escolhido no fim da lista aparece sem voltar ao topo (1440)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const headers = await unlockByApi(page);
  // 30 notas com prefixo próprio: a lista passa da altura da tela, e a última fica lá embaixo.
  const prefix = `Rolagem ${Date.now().toString(36)}`;
  for (let n = 1; n <= 30; n += 1) await createByApi(page, headers, { kind: 'note', name: `${prefix} ${String(n).padStart(2, '0')}`, note: 'nota de teste' });
  await page.goto('/cofre');
  const vault = page.locator('#conteudo');
  await vault.getByRole('searchbox', { name: 'Buscar no cofre' }).fill(prefix);
  const last = vault.getByRole('button', { name: new RegExp(`${prefix} 30`) });
  await last.scrollIntoViewIfNeeded();
  await last.click();
  const heading = vault.getByRole('heading', { level: 3, name: `${prefix} 30` });
  await expect(heading).toBeInViewport();
  await shot(page, testInfo, 'cofre-lista-longa-1440');
});
