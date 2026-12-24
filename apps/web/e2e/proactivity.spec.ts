// E2E da proatividade, a escolha e os ajustes (passo 2 de `docs/plano-proatividade.md`), contra a pilha de produção: a pergunta abre sobre o Início até ser respondida
// (boas-vindas sem agente, novidade com agente), não fecha sem escolha e leva a Ajustes; em Ajustes, arrastar até o 0 e voltar não desliga, soltar no 0 desliga, religar
// volta ao nível, e o silêncio e as fontes ficam gravados. Na conversa, a anotação, a mensagem que o agente começou e os cancelamentos (passo 3). axe e prints em 375 e 1280.
//
// A escolha é uma só no banco: a pilha nasce com ela respondida e este arquivo a volta a "sem resposta" pelo controle; termina respondida.
import type { Page } from '@playwright/test';
import { E2E_PORTS } from '../../../tests/support/e2e-env';
import { apiHeaders, apiLogin, attachShot, expect, expectNoA11yViolations, expectNoHorizontalScroll, openSettings, ORIGIN, test, watchPage } from './support/fixtures';

test.describe.configure({ mode: 'serial' });

const CONTROL = `http://127.0.0.1:${E2E_PORTS.control}`;
const VIEWPORTS = [['375', { width: 375, height: 812 }], ['1280', { width: 1280, height: 860 }]] as const;
const control = async (action: string) => {
  const response = await fetch(`${CONTROL}/${action}`, { method: 'POST' });
  expect(response.status, await response.text()).toBe(200);
};
const question = (page: Page) => page.getByRole('dialog', { name: 'O Aion pode puxar conversa?' });
const level = (page: Page) => page.getByRole('slider', { name: 'Quanto ele puxa conversa' });

/** Abre o Início sem resposta gravada, em cada largura, e registra a pergunta. */
async function seeQuestion(page: Page, tag: string, shot: (name: string) => Promise<void>): Promise<void> {
  for (const [name, viewport] of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(question(page).getByText(tag, { exact: true })).toBeVisible();
    await expect(question(page).getByText('O modo proativo pode gastar mais tokens. Você muda isso em Ajustes.')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await shot(`escolha-${tag.toLowerCase()}-${name}`);
  }
}

test('primeiro acesso: a pergunta dá as boas-vindas, não fecha com Esc nem toque fora, exige uma opção e volta ao recarregar', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await apiLogin(page.context());
  await control('reset-bots');
  await control('ask-proactivity');
  await seeQuestion(page, 'Boas-vindas', (name) => attachShot(page, testInfo, name));

  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
  await expect(question(page)).toBeVisible();
  await question(page).getByRole('button', { name: 'Continuar' }).click();
  await expect(question(page).getByRole('alert')).toHaveText('Escolha uma das opções.');
  await page.reload();
  await expect(question(page)).toBeVisible();
  expect(problems).toEqual([]);
});

test('quem já usa vê a novidade; "Só quando eu chamar" leva a Ajustes desligado e a pergunta não volta', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  const headers = await apiHeaders(page);
  expect((await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { color: '#60A5FA' } })).status()).toBe(201);
  await seeQuestion(page, 'Novidade', (name) => attachShot(page, testInfo, name));

  await question(page).getByRole('radio', { name: 'Só quando eu chamar' }).check();
  await question(page).getByRole('button', { name: 'Continuar' }).click();
  await expect(page).toHaveURL('/?config=proatividade');
  await expect(page.getByRole('switch', { name: 'Proatividade', exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(level(page)).toHaveAttribute('aria-valuetext', '0, Desligado');
  await attachShot(page, testInfo, 'ajustes-desligado-1280');
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: 'Agentes' })).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('"Proativo" liga no nível 5; passar pelo 0 arrastando não desliga, soltar nele desliga, e religar volta ao nível', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  await apiLogin(page.context());
  await control('ask-proactivity');
  await page.setViewportSize(VIEWPORTS[1][1]);
  await page.goto('/');
  await question(page).getByRole('radio', { name: 'Proativo' }).check();
  await question(page).getByRole('button', { name: 'Continuar' }).click();
  const power = page.getByRole('switch', { name: 'Proatividade', exact: true });
  await expect(power).toHaveAttribute('aria-checked', 'true');
  await expect(level(page)).toHaveAttribute('aria-valuetext', '5, Equilibrado');

  // Cada marca fica em 11 + n/10 da largura útil (o polegar tem 22 px).
  const box = (await level(page).boundingBox())!;
  const at = (n: number) => box.x + 11 + ((box.width - 22) * n) / 10;
  const y = box.y + box.height / 2;
  const drag = async (from: number, ...stops: number[]) => {
    await page.mouse.move(at(from), y);
    await page.mouse.down();
    for (const stop of stops) await page.mouse.move(at(stop), y, { steps: 4 });
  };
  await drag(5, 0);
  await expect(level(page)).toHaveAttribute('aria-valuetext', '0, Desligado');
  await expect(power).toHaveAttribute('aria-checked', 'true');
  await page.mouse.move(at(7), y, { steps: 4 });
  await page.mouse.up();
  await expect(level(page)).toHaveAttribute('aria-valuetext', '7, Presente');
  await expect(page.getByText('Até 5 mensagens por dia, somando os agentes')).toBeVisible();

  await drag(7, 0);
  await page.mouse.up();
  await expect(power).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('Ao religar, o nível volta para 7.')).toBeVisible();
  await power.click();
  await expect(level(page)).toHaveAttribute('aria-valuetext', '7, Presente');
  await level(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(level(page)).toHaveAttribute('aria-valuetext', '6, Equilibrado');

  await page.getByRole('switch', { name: 'Olhar o e-mail' }).click();
  await page.getByLabel('Início do silêncio').fill('23:30');
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/settings/proactivity') && response.request().postData()?.includes('quietFrom') === true);
  await page.getByLabel('Início do silêncio').blur();
  expect((await saved).status()).toBe(200);

  for (const [name, viewport] of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await openSettings(page, 'proatividade');
    await expect(level(page)).toHaveAttribute('aria-valuetext', '6, Equilibrado');
    await expect(page.getByLabel('Início do silêncio')).toHaveValue('23:30');
    await expect(page.getByRole('switch', { name: 'Olhar o e-mail' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: 'Olhar a agenda' })).toHaveAttribute('aria-checked', 'false');
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `ajustes-ligado-${name}`);
  }
  expect(problems).toEqual([]);
});

test('o agente anota e puxa conversa: a linha com Desfazer, a origem no cabeçalho da resposta e "Acompanhando" no perfil, com Cancelar', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  const headers = await apiHeaders(page);
  const created = await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { color: '#F472B6' } });
  const bot = (await created.json()) as { id: string; name: string };
  await control(`proactive-scene?bot=${bot.id}`);
  const undo = page.getByRole('button', { name: 'Desfazer acompanhamento: Depois da consulta' });
  const drop = page.getByRole('button', { name: 'Cancelar acompanhamento: Depois da consulta' });

  for (const [name, viewport] of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto(`/bots/${bot.id}`);
    await expect(page.getByText(/^Vai acompanhar: Depois da consulta, /)).toBeVisible();
    await expect(undo).toBeVisible();
    await expect(page.getByText('Proposta para a Ana', { exact: true })).toBeVisible();
    await expect(page.locator('p', { hasText: 'E-mail de Carlos' }).locator('svg.lucide-mail')).toBeVisible();
    await expect(page.getByRole('log', { name: 'Conversa' }).getByText('A Ana ainda espera a proposta. Conseguiu terminar?')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `proativa-conversa-${name}`);
    if (name === '375') await page.goto(`/bots/${bot.id}/perfil?aba=tarefas`);
    else {
      const open = page.getByRole('button', { name: 'Perfil', exact: true });
      if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click();
      await page.getByRole('tab', { name: 'Tarefas' }).click();
    }
    await expect(drop).toBeVisible();
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `proativa-acompanhando-${name}`);
  }
  // Cancelar no perfil muda a lista e a linha da conversa ao lado (SSE), e a linha não oferece mais Desfazer.
  await drop.click();
  await expect(drop).toHaveCount(0);
  await expect(page.getByText('Acompanhamento cancelado').first()).toBeVisible();
  await expect(undo).toHaveCount(0);

  // O Desfazer da conversa, com um segundo acompanhamento.
  await control(`proactive-scene?bot=${bot.id}`);
  await page.goto(`/bots/${bot.id}`);
  await undo.click();
  await expect(undo).toHaveCount(0);
  // Recarregada, a conversa mostra os dois cancelamentos gravados.
  await page.reload();
  await expect(page.getByText('Acompanhamento cancelado')).toHaveCount(2);
  expect(problems).toEqual([]);
});

test('o assunto com etapas: bloco na conversa, janela e folha das etapas, uma linha no perfil, tirar etapa e Parar de cuidar', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  const headers = await apiHeaders(page);
  const created = await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { color: '#F472B6' } });
  const bot = (await created.json()) as { id: string; name: string };
  await control(`proactive-scene?bot=${bot.id}`);
  const card = page.getByRole('region', { name: 'Vai cuidar: Viagem para Londrina' });
  const steps = page.getByRole('dialog', { name: /Viagem para Londrina/ });

  for (const [name, viewport] of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto(`/bots/${bot.id}`);
    await expect(card).toContainText('Vai cuidar: Viagem para Londrina, 4 etapas');
    await expectNoHorizontalScroll(page);
    await expectNoA11yViolations(page);
    await card.scrollIntoViewIfNeeded();
    await attachShot(page, testInfo, `assunto-conversa-${name}`);
    await card.getByRole('button', { name: 'Ver etapas' }).click();
    await expect(steps.getByRole('listitem')).toHaveCount(4);
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `assunto-etapas-${name}`);
    await page.keyboard.press('Escape');
    await expect(steps).toHaveCount(0);
  }

  // Desktop, com o perfil ao lado: tirar uma etapa no perfil muda o bloco da conversa (SSE).
  const open = page.getByRole('button', { name: 'Perfil', exact: true });
  if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click();
  await page.getByRole('tab', { name: 'Tarefas' }).click();
  const row = page.getByRole('button', { name: /Viagem para Londrina.*Próxima: .* · Preparar a mala/ });
  await expect(row).toBeVisible();
  await attachShot(page, testInfo, 'assunto-perfil-1280');
  await row.click();
  await steps.getByRole('button', { name: 'Tirar etapa: Conferir documento, reserva e carona' }).click();
  await expect(steps.getByRole('listitem')).toHaveCount(3);
  await steps.getByRole('button', { name: 'Parar de cuidar' }).click();
  await expect(steps).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await expect(page.getByText('Não vai cuidar. Continua na agenda')).toBeVisible();

  await control(`proactive-scene?bot=${bot.id}`);
  await page.goto(`/bots/${bot.id}`);
  await card.getByRole('button', { name: 'Ver etapas' }).click();
  await steps.getByRole('button', { name: 'Parar de cuidar' }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Não vai cuidar. Continua na agenda')).toHaveCount(2);

  // A chave do agente em Ajustes.
  await control(`proactive-scene?bot=${bot.id}`);
  for (const [name, viewport] of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await openSettings(page, 'proatividade');
    const power = page.getByRole('switch', { name: `Proatividade de ${bot.name}`, exact: true });
    await expect(power).toBeVisible();
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `ajustes-agentes-${name}`);
    if (name === '375') continue;
    await power.click();
    await expect(power).toHaveAttribute('aria-checked', 'false');
    await page.goto(`/bots/${bot.id}`);
    await expect(page.getByText('Não vai cuidar. Continua na agenda')).toHaveCount(3);
  }
  expect(problems).toEqual([]);
});

test('"Menos mensagens assim" no menu da mensagem, com Desfazer, e as últimas decisões em Ajustes levam à mensagem', async ({ page }, testInfo) => {
  const problems = watchPage(page);
  const headers = await apiHeaders(page);
  const created = await page.request.post(`${ORIGIN}/api/bots`, { headers, data: { color: '#F472B6' } });
  const bot = (await created.json()) as { id: string; name: string };
  await control(`proactive-scene?bot=${bot.id}`);
  const more = page.getByRole('button', { name: 'Mais ações da mensagem' }).last();
  const less = (role: 'menuitem' | 'button', name: string) => page.getByRole(role, { name, exact: true });

  for (const [name, viewport] of VIEWPORTS) {
    const role = name === '375' ? 'button' : 'menuitem';
    await page.setViewportSize(viewport);
    await page.goto(`/bots/${bot.id}`);
    await more.click();
    await expect(less(role, 'Menos mensagens assim')).toBeVisible();
    await page.waitForTimeout(300); // a folha termina de subir antes do print e do axe
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `proativa-menu-${name}`);
    await less(role, 'Menos mensagens assim').click();
    await expect(page.getByText(`Certo. ${bot.name} vai levar isso em conta.`)).toBeVisible();
    await page.waitForTimeout(400); // a folha termina de descer e o aviso, de entrar
    await attachShot(page, testInfo, `proativa-menos-${name}`);
    // O estado é do servidor: recarregada, a opção já é a de voltar atrás.
    await page.reload();
    await more.click();
    await less(role, 'Desfazer menos mensagens assim').click();
    await expect(page.getByText('Desfeito. Mensagens assim podem voltar.')).toBeVisible();

    await page.goto('/?config=proatividade');
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Últimas decisões').scrollIntoViewIfNeeded();
    await expect(dialog.getByText(`${bot.name} ficou em silêncio`)).toBeVisible();
    await expect(dialog.getByText(/^\S+, \d\d:\d\d · Pendência com a Ana$/)).toBeVisible();
    await dialog.getByText('Nada que precisasse de você').scrollIntoViewIfNeeded();
    await expectNoA11yViolations(page);
    await attachShot(page, testInfo, `proativa-decisoes-${name}`);
    await dialog.getByRole('link', { name: `Ver a mensagem de ${bot.name}` }).click();
    await expect(page).toHaveURL(new RegExp(`/bots/${bot.id}`));
    await expect(page.getByRole('log', { name: 'Conversa' }).getByText('A Ana ainda espera a proposta. Conseguiu terminar?')).toBeVisible();
  }

  // O Desfazer do próprio aviso também volta atrás.
  await more.click();
  await less('menuitem', 'Menos mensagens assim').click();
  await page.getByRole('button', { name: 'Desfazer', exact: true }).last().click();
  await expect(page.getByText('Desfeito. Mensagens assim podem voltar.')).toBeVisible();
  await more.click();
  await expect(less('menuitem', 'Menos mensagens assim')).toBeVisible();
  expect(problems).toEqual([]);
});
