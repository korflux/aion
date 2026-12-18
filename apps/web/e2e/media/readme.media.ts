// Gerador das capturas e do GIF do README (`pnpm --filter @aion/web media:readme`, config `playwright.media.config.ts`).
//
// Fluxo: semeia pela API uma conta de demonstração (nome do dono, chaves falsas, cinco agentes, rotinas, um doc, uma tabela e uma aprovação pendente),
// captura as telas em 1440x900 e 390x844 (inicio, aprovacao, rotina, tarefas, doc, biblioteca, configuracoes, celular-inicio, celular-aprovacao e alma) e grava em vídeo o fluxo "pedido -> aprovação -> resposta", convertido em GIF pelo ffmpeg do PATH.
// A interface é a real; só o texto é de demonstração. O modelo falso é comandado por marcadores no texto da mensagem (`[gmail]`,
// `[rotina:...]`) e responde "Resposta: <pedido>", então `DISPLAY_RULES` reescreve esses textos NA TELA (só no DOM do navegador, nunca no
// banco) para a conversa ler como uma conversa de verdade. Ao mudar a tela, rode de novo e confira as imagens antes de commitar.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { apiHeaders, ensureCredential, expect, ORIGIN, releaseConnectorAccounts, test, waitForHydration } from '../support/fixtures';

const OUT = fileURLToPath(new URL('../../../../docs/media/', import.meta.url));
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

/** Pedido do GIF: o texto digitado na tela, que a rota de envio completa com o marcador antes de chegar à API. */
const GIF_REQUEST = 'Envia o resumo da semana para a equipe por e-mail.';

/**
 * Regras de exibição, aplicadas em ordem a cada nó de texto (e a cada nó novo, por MutationObserver). O marcador some do pedido, e a
 * resposta-eco do modelo falso vira a resposta de demonstração do pedido correspondente.
 */
const DISPLAY_RULES: [string, string][] = [
  // Depois da ação aprovada, o modelo falso ecoa o resultado do Composio falso.
  ['^Encontrei: Resultado do conector[\\s\\S]*$', 'Pronto. Enviei o resumo da semana para a equipe, com os três destaques e os próximos passos.'],
  ['^Resposta: Resume os e-mails.*$', 'Li 14 e-mails novos. Dois pedem resposta hoje: o contrato da agência e a reunião de quinta.'],
  ['^Resposta: Organiza o roteiro.*$', 'Montei o roteiro de Lisboa em 4 dias e salvei no doc "Viagem a Lisboa".'],
  ['^Resposta: Monta um plano.*$', 'Plano de estudos pronto: 3 blocos por semana, com revisão aos domingos.'],
  // Depois de criar a rotina, o modelo falso ecoa o resultado da ferramenta ("Encontrei: Rotina criada e ATIVA: ...").
  ['^Encontrei: Rotina criada e ATIVA: "([^"]+)".*$', 'Pronto: criei a tarefa "$1", que já está valendo. Se não quiser, recuse ou edite pelo cartão.'],
  // Depois de mudar a Alma, ele ecoa o resultado do `edit_soul`.
  ['^Encontrei: Alma atualizada[\\s\\S]*$', 'Combinado: as revisões ficam para os domingos, em sessões de 30 minutos.'],
  ['\\s*\\[(?:gmail|rotina:[^\\]]*)\\]', ''],
  ['^opencode/', ''],
];

/** Instala as regras de exibição antes de qualquer script da página. Roda no navegador. */
async function installDisplayRules(page: Page): Promise<void> {
  await page.addInitScript((rules: [string, string][]) => {
    const compiled = rules.map(([source, replacement]) => [new RegExp(source, 'g'), replacement] as const);
    const rewrite = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        let text = node.textContent ?? '';
        for (const [pattern, replacement] of compiled) text = text.replace(pattern, replacement);
        if (text !== node.textContent) node.textContent = text;
        return;
      }
      if (node.nodeName === 'TEXTAREA' || node.nodeName === 'INPUT') return;
      node.childNodes.forEach(rewrite);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') rewrite(record.target);
        record.addedNodes.forEach(rewrite);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
    document.addEventListener('DOMContentLoaded', () => rewrite(document.body));
  }, DISPLAY_RULES);
}

type Headers = Record<string, string>;

async function createBot(page: Page, headers: Headers, name: string, color: string): Promise<string> {
  const response = await page.context().request.post(`${ORIGIN}/api/bots`, {
    headers,
    data: { name, color, model: 'opencode/deepseek-v4.1-flash', effort: null, stepLimit: 25 },
  });
  expect(response.status(), `criar ${name}`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function say(page: Page, headers: Headers, botId: string, content: string): Promise<void> {
  const response = await page.context().request.post(`${ORIGIN}/api/bots/${botId}/messages`, { headers, data: { content } });
  expect(response.status(), 'enviar mensagem').toBe(201);
}

/** Espera a conversa do bot conter o trecho (resposta final ou cartão), lendo a API. */
async function waitConversation(page: Page, headers: Headers, botId: string, fragment: string): Promise<void> {
  await expect
    .poll(async () => JSON.stringify(await (await page.context().request.get(`${ORIGIN}/api/bots/${botId}/conversation`, { headers })).json()).includes(fragment), {
      timeout: 60_000,
    })
    .toBe(true);
}

async function shot(page: Page, name: string): Promise<void> {
  // A Faísca e os indicadores animam; meio segundo deixa a tela assentar depois da navegação.
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

test('capturas e GIF do README', async ({ page, browser }) => {
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize(DESKTOP);
  await installDisplayRules(page);

  // Semeadura: dono, chaves falsas (o provedor e o Composio falsos aceitam `valid-*`) e cinco bots.
  await ensureCredential(page, 'provider', 'valid-media-provider-1111', { replace: true });
  await ensureCredential(page, 'connector', 'valid-media-composio-2222', { replace: true });
  const headers = await apiHeaders(page);
  const settings = (await (await page.context().request.get(`${ORIGIN}/api/settings`, { headers })).json()) as Record<string, unknown>;
  await page.context().request.put(`${ORIGIN}/api/settings`, { headers, data: { ...settings, ownerName: 'Alex', timeZone: 'America/Sao_Paulo' } });

  const mail = await createBot(page, headers, 'Assistente de e-mail', '#60A5FA');
  const finance = await createBot(page, headers, 'Financeiro', '#4ADE80');
  const news = await createBot(page, headers, 'Notícias', '#F472B6');
  const travel = await createBot(page, headers, 'Viagens', '#FB923C');
  const study = await createBot(page, headers, 'Estudos', '#A78BFA');
  await releaseConnectorAccounts(page, mail, undefined, headers);
  await releaseConnectorAccounts(page, finance, undefined, headers);
  // Nome da conta do Gmail no Aion (sem ele, a tela mostra o rótulo automático "Gmail · ca_…1").
  const accounts = (await (await page.context().request.get(`${ORIGIN}/api/connector/accounts`, { headers })).json()) as { accounts: { id: string; version: number }[] };
  const gmail = accounts.accounts.find((account) => account.id === 'ca_1')!;
  await page.context().request.patch(`${ORIGIN}/api/connector/accounts/ca_1`, { headers, data: { name: 'Gmail pessoal', expectedVersion: gmail.version } });
  await say(page, headers, mail, 'Resume os e-mails de hoje.');
  await waitConversation(page, headers, mail, 'Resposta:');

  await say(page, headers, news, 'Quero receber as notícias do mercado toda manhã [rotina:Notícias do mercado|07:30]');
  await say(page, headers, finance, 'Me lembra de revisar o orçamento toda sexta [rotina:Revisar orçamento|17:00]');
  await say(page, headers, travel, 'Organiza o roteiro de Lisboa em 4 dias.');
  await say(page, headers, study, 'Monta um plano de estudos de estatística.');
  await waitConversation(page, headers, news, 'Notícias do mercado');
  await waitConversation(page, headers, finance, 'Revisar orçamento');
  await waitConversation(page, headers, travel, 'Resposta:');
  await waitConversation(page, headers, study, 'Resposta:');
  // Pendência no Início: o Financeiro pede para enviar um e-mail e fica aguardando a aprovação.
  await say(page, headers, finance, 'Manda o relatório de gastos para a contabilidade [gmail]');
  await waitConversation(page, headers, finance, '"status":"pending"');

  const doc = await page.context().request.post(`${ORIGIN}/api/docs`, {
    headers,
    data: {
      title: 'Viagem a Lisboa',
      content: [
        '# Viagem a Lisboa',
        '',
        'Roteiro de 4 dias, montado pelo agente **Viagens**.',
        '',
        '| Dia | Manhã | Tarde |',
        '|---|---|---|',
        '| 1 | Alfama e Castelo de São Jorge | Miradouro da Graça |',
        '| 2 | Belém e Jerónimos | LX Factory |',
        '| 3 | Sintra | Cabo da Roca |',
        '| 4 | Chiado e Bairro Alto | Pôr do sol no Tejo |',
        '',
        '## Pendências',
        '',
        '- [x] Passagens',
        '- [ ] Reservar o hotel em Alfama',
        '- [ ] Comprar o passe de transporte',
      ].join('\n'),
      botIds: [travel],
      operationId: randomUUID(),
    },
  });
  expect(doc.status(), 'criar o doc').toBe(201);
  const docId = ((await doc.json()) as { id: string }).id;
  // Uma tabela do Viagens, para a Biblioteca mostrar os dois tipos (doc e tabela) do agente.
  const table = await page.context().request.post(`${ORIGIN}/api/bots/${travel}/tables`, {
    headers,
    data: { name: 'Reservas de Lisboa', columns: [{ name: 'Item', type: 'text' }, { name: 'Situação', type: 'text' }], operationId: randomUUID() },
  });
  expect(table.status(), 'criar a tabela').toBe(201);

  // Telas no desktop.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^(Bom dia|Boa tarde|Boa noite)/);
  await shot(page, 'inicio');

  await page.goto(`/bots/${finance}`);
  await expect(page.getByRole('region', { name: 'Aprovação pendente' })).toBeVisible();
  // O perfil ao lado nasce fechado e o navegador lembra a escolha: aberto aqui, segue aberto na conversa do Notícias.
  const profileToggle = page.getByRole('button', { name: 'Perfil', exact: true });
  await waitForHydration(profileToggle);
  await profileToggle.click();
  await expect(page.getByRole('tab', { name: 'Alma' })).toBeVisible();
  // O ponteiro sai de cima do botão para a captura não mostrar o estado de hover.
  await page.mouse.move(0, 0);
  await shot(page, 'aprovacao');

  await page.goto(`/bots/${news}`);
  await expect(page.getByText('Notícias do mercado').first()).toBeVisible();
  // O perfil segue aberto ao lado, na Alma; a aba Tarefas mostra a tarefa que o cartão da conversa anuncia.
  await page.getByRole('tab', { name: 'Tarefas' }).click();
  await expect(page.getByRole('tab', { name: 'Tarefas' })).toHaveAttribute('aria-selected', 'true');
  await page.mouse.move(0, 0);
  await shot(page, 'rotina');

  // As tarefas programadas vivem dentro do agente: a lista na aba Tarefas do perfil (visível na captura acima) e o editor em `/bots/:id/tarefas/:routineId`.
  // Os docs e as tabelas ficam na Biblioteca de cada um.
  const routines = (await (await page.context().request.get(`${ORIGIN}/api/routines?botId=${news}`, { headers })).json()) as { routines: { id: string }[] };
  await page.goto(`/bots/${news}/tarefas/${routines.routines[0]!.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Notícias do mercado' })).toBeVisible();
  await shot(page, 'tarefas');

  await page.goto(`/docs/${docId}`);
  await expect(page.getByText('Alfama e Castelo de São Jorge')).toBeVisible();
  await shot(page, 'doc');

  await page.goto(`/bots/${travel}/biblioteca`);
  await expect(page.getByText('Reservas de Lisboa')).toBeVisible();
  await shot(page, 'biblioteca');

  // Configurações é um modal sobre a tela atual (`?config=<seção>`); Permissões guarda as regras globais por ação.
  await page.goto('/?config=permissoes');
  await expect(page.getByRole('heading', { level: 2, name: 'Permissões' })).toBeVisible();
  await shot(page, 'configuracoes');

  // Celular.
  await page.setViewportSize(MOBILE);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^(Bom dia|Boa tarde|Boa noite)/);
  await shot(page, 'celular-inicio');
  await page.goto(`/bots/${finance}`);
  await expect(page.getByRole('region', { name: 'Aprovação pendente' })).toBeVisible();
  await shot(page, 'celular-aprovacao');

  // Alma: o dono escreve o texto e o agente aprende uma preferência sozinho (o marcador `[alma:]` faz o modelo falso chamar `edit_soul`). Fica depois das
  // telas do Início, porque a resposta muda a prévia do Estudos na lista dos agentes.
  const soul = await page.context().request.put(`${ORIGIN}/api/bots/${study}/soul`, {
    headers,
    data: {
      content: [
        'Sou o agente de estudos do Alex.',
        '',
        '## Objetivo',
        'Ajudar a aprender estatística até o fim do semestre, com um plano semanal e revisões curtas.',
        '',
        '## Como trabalhar',
        '- Explicar cada conceito com um exemplo do dia a dia.',
        '- Propor exercícios curtos no fim de cada bloco.',
      ].join('\n'),
      expectedVersion: 0,
    },
  });
  expect(soul.status(), 'gravar a Alma').toBe(200);
  await say(page, headers, study, '[alma:Revisar aos domingos, em sessões de 30 minutos.]');
  await waitConversation(page, headers, study, 'soul_updated');
  await page.setViewportSize(DESKTOP);
  await page.goto(`/bots/${study}/alma`);
  await expect(page.getByText('Revisar aos domingos, em sessões de 30 minutos.').filter({ visible: true }).first()).toBeVisible();
  await shot(page, 'alma');

  // GIF: o dono pede pelo composer, o bot trabalha, pede aprovação, o dono permite e o bot conclui. A rota de envio acrescenta o
  // marcador do modelo falso ao texto digitado, e as regras de exibição o escondem de volta.
  const videoDir = join(OUT, '.video');
  rmSync(videoDir, { recursive: true, force: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 760 },
    recordVideo: { dir: videoDir, size: { width: 1280, height: 760 } },
    colorScheme: 'dark',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    storageState: await page.context().storageState(),
  });
  const demo = await context.newPage();
  await installDisplayRules(demo);
  await demo.route('**/api/bots/*/messages', async (route) => {
    const body = route.request().postDataJSON() as { content?: string } | null;
    if (route.request().method() !== 'POST' || !body?.content) return route.continue();
    await route.continue({ postData: JSON.stringify({ ...body, content: `${body.content} [gmail]` }) });
  });
  await demo.goto(`/bots/${mail}`);
  const composer = demo.getByRole('textbox', { name: 'Mensagem' });
  await waitForHydration(composer);
  await demo.waitForTimeout(700);
  await composer.pressSequentially(GIF_REQUEST, { delay: 35 });
  await demo.waitForTimeout(300);
  await composer.press('Enter');
  const card = demo.getByRole('region', { name: 'Aprovação pendente' });
  await expect(card).toBeVisible();
  await demo.waitForTimeout(1800);
  await card.getByRole('button', { name: 'Permitir uma vez' }).hover();
  await demo.waitForTimeout(500);
  await card.getByRole('button', { name: 'Permitir uma vez' }).click();
  await expect(demo.getByText(/^Trabalhou por/)).toBeVisible();
  await demo.waitForTimeout(2500);
  await context.close();

  const [video] = readdirSync(videoDir).filter((file) => file.endsWith('.webm'));
  expect(video, 'vídeo gravado').toBeDefined();
  const palette = join(videoDir, 'palette.png');
  const filters = 'fps=12,scale=960:-1:flags=lanczos';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(videoDir, video!), '-vf', `${filters},palettegen=stats_mode=diff`, palette]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(videoDir, video!), '-i', palette, '-lavfi', `${filters}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5`, join(OUT, 'demo-aprovacao.gif')]);
  rmSync(videoDir, { recursive: true, force: true });
});
