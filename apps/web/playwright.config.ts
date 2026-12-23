// Playwright (E2E da web). Sobe a pilha real de produção (tests/support/e2e-stack.ts) e roda contra ela.
// Chromium apenas: o aceite de T1 pede layout, teclado e axe, não compatibilidade entre navegadores.
//
// Pilhas paralelas: o app tem dono único, então quase todo spec mexe em estado global (bots, chaves, regras, TOTP) e os specs de uma mesma pilha
// rodam numa cadeia serial de grupos. Para não pagar a cadeia inteira em série (~30 min), os grupos são repartidos em cinco pilhas
// independentes (`STACKS`), cada uma com banco, portas, worker e web próprios; o runner `tests/support/e2e-run.ts` (`pnpm test:e2e`) builda uma vez
// e sobe as cinco ao mesmo tempo, cada uma com `AION_E2E_SHARD=<n>` e uma faixa de portas. Sem `AION_E2E_SHARD`, a config monta uma cadeia só
// com todos os grupos, na ordem das pilhas (é o que roda com `playwright test` direto, por exemplo para um spec com `--no-deps`).
import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';
import { E2E_ORIGIN, E2E_PORT_BASE } from '../../tests/support/e2e-env';

type Project = NonNullable<PlaywrightTestConfig['projects']>[number];

/**
 * Grupos de specs que mexem em estado global, cada um num projeto serial. O que cada um muda e por que fica onde está na cadeia da pilha:
 * - bots: cria bots e supõe o provedor desconfigurado; o shell (projeto paralelo) supõe a seção Bots vazia, por isso vem depois dele.
 * - models: chave do provedor, favoritos e testes de modelo são estado global; depois de bots.
 * - conversation: chave do provedor e favoritos, que o seletor também lê; depois dos dois.
 * - approvals (com as páginas do perfil): chave do Composio e regras de aprovação globais.
 * - memory: cria bots e grava a memória global, lida por todos os bots.
 * - routines: o painel lista todas as rotinas e o worker dispara as agendadas.
 * - notifications: dispositivos de push são estado global; usa o Chromium completo no modo sem tela, o único que respeita a permissão de
 *   notificações que o service worker exige.
 * - activities: lista as execuções e aprovações de todos os bots.
 * - attachments e files: uploads e a gestão global dos anexos.
 * - python: cria arquivos gerados (que Arquivos lista) e troca a saúde do sandbox falso da pilha.
 * - tables (com Artefatos): criam bots, tabelas e docs, e Artefatos lista todos do banco.
 * - context e context-maintenance (com a rolagem única da conversa, que cria bot e grava a chave do provedor falso): globais e bots.
 * - home: lista todos os bots e pendências, zera os bots pelo controle da pilha no primeiro teste e troca o provedor; depois de quem cria esse estado.
 * - settings-keys: cria bots, nomeia e libera contas do Composio e troca as chaves do provedor e do conector; depois do Início, que zera os bots.
 * - vault: cria o cofre, que é um só por banco, e os itens que a lista mostra; os outros grupos não leem o cofre.
 * - proactivity: volta a pergunta do Início a "sem resposta", que abriria sobre o Início dos outros specs.
 * - totp: muda o login do dono (com ele ativo, o login de outro teste pediria código); sempre o último da sua pilha.
 */
const GROUPS = {
  bots: /bots\.spec\.ts$/,
  models: /model-selector\.spec\.ts$/,
  conversation: /conversation\.spec\.ts$/,
  approvals: /(approvals|agent-profile|agent-pages)\.spec\.ts$/,
  memory: /memory\.spec\.ts$/,
  routines: /routines\.spec\.ts$/,
  notifications: /notifications\.spec\.ts$/,
  activities: /activities\.spec\.ts$/,
  attachments: /attachments\.spec\.ts$/,
  files: /files\.spec\.ts$/,
  python: /python\.spec\.ts$/,
  tables: /(tables|artifacts)\.spec\.ts$/,
  context: /context-preferences\.spec\.ts$/,
  'context-maintenance': /(context-maintenance|conversation-scroll)\.spec\.ts$/,
  home: /home\.spec\.ts$/,
  'settings-keys': /settings-keys\.spec\.ts$/,
  vault: /vault\.spec\.ts$/,
  proactivity: /proactivity\.spec\.ts$/,
  totp: /totp\.spec\.ts$/,
} as const;
type Group = keyof typeof GROUPS;

/** Os specs sem estado global (shell, login, idioma): projeto paralelo, sempre o primeiro da pilha 1. */
const PARALLEL = 'chromium';

/**
 * As pilhas e a cadeia de cada uma, equilibradas pelo tempo medido em 2026-12-13 (com quatro pilhas a da conversa levava 479 s e definia o total,
 * por isso a conversa ficou sozinha na 2). Os ids seguem a ordem da cadeia única (sem `AION_E2E_SHARD`), em que o TOTP é o último. Cada
 * pilha começa com o banco vazio, então a ordem só importa dentro dela. Grupo novo entra na pilha mais leve, respeitando as regras de `GROUPS`.
 */
const STACKS: Record<string, readonly (Group | typeof PARALLEL)[]> = {
  '1': [PARALLEL, 'bots', 'models', 'vault', 'proactivity'],
  '2': ['conversation'],
  '3': ['approvals', 'memory', 'routines', 'notifications'],
  '4': ['activities', 'attachments', 'files', 'python', 'context', 'context-maintenance'],
  '5': ['tables', 'home', 'settings-keys', 'totp'],
};

/** Ids das pilhas, lidos pelo runner (`tests/support/e2e-run.ts`), que sobe uma por id. */
export const STACK_IDS = Object.keys(STACKS);

const shard = process.env.AION_E2E_SHARD;
if (shard !== undefined && !(shard in STACKS)) throw new Error(`AION_E2E_SHARD inválido: ${shard} (use ${Object.keys(STACKS).join(', ')})`);
const chain = shard === undefined ? Object.values(STACKS).flat() : STACKS[shard]!;

// Um worker por projeto de estado global: com `--repeat-each` cada repetição de um arquivo é um grupo de testes à parte (a repetição entra
// no hash do worker), e com 2 workers duas repetições rodariam ao mesmo tempo no MESMO banco (E29), brigando pelo estado que o arquivo
// supõe só dele (pendências, rotinas, bots). Sem repetição cada projeto tem um arquivo serial, ou seja, um worker: nada muda.
const ONE_AT_A_TIME = 1;
const ALL_SERIAL = new RegExp(Object.values(GROUPS).map((pattern) => pattern.source).join('|'));

const projectName = (name: Group | typeof PARALLEL): string => (name === PARALLEL ? PARALLEL : `chromium-${name}`);

/** Cada projeto depende do anterior da cadeia (a dependência é transitiva no Playwright): se um falha, os seguintes da pilha não rodam. */
const projects: Project[] = chain.map((name, index): Project => {
  const dependencies = index === 0 ? [] : [projectName(chain[index - 1]!)];
  if (name === PARALLEL) return { name: PARALLEL, testIgnore: ALL_SERIAL, dependencies, use: { ...devices['Desktop Chrome'] } };
  return {
    name: projectName(name),
    testMatch: GROUPS[name],
    workers: ONE_AT_A_TIME,
    dependencies,
    use: { ...devices['Desktop Chrome'], ...(name === 'notifications' ? { channel: 'chromium' } : {}) },
  };
});

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // Poucos navegadores em paralelo: cada um baixa dezenas de chunks do Next, e com muitos a máquina fica
  // disputando CPU e disco (visto: chunks levando de 3 a 5 s), o que gera falsos negativos de tempo.
  workers: 2,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  // No CI uma segunda tentativa transforma um flake isolado em "flaky" no relatório (com o trace da primeira), em vez de derrubar o job e esconder
  // os projetos seguintes da cadeia (E27). Local não repete: a falha tem de aparecer.
  retries: process.env.CI ? 1 : 0,
  // Saídas por faixa de portas: o Playwright limpa o `outputDir` ao começar, e execuções simultâneas (as pilhas do runner, ou dois agentes no mesmo
  // checkout) apagariam os artefatos umas das outras.
  reporter: [['list'], ['html', { open: 'never', outputFolder: `playwright-report/${E2E_PORT_BASE}` }]],
  outputDir: `test-results/${E2E_PORT_BASE}`,
  use: {
    baseURL: E2E_ORIGIN,
    trace: 'retain-on-failure',
    // Pt-BR, como o dono usa; afeta formatação de datas e a tradução nativa de controles.
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  },
  projects,
  webServer: {
    command: 'pnpm exec tsx ../../tests/support/e2e-stack.ts',
    url: `${E2E_ORIGIN}/login`,
    // Nunca reusa um servidor que já esteja na porta (E4): o E2E de outro processo, ou de outra versão do código, daria um resultado que não
    // é deste commit. Com a porta ocupada o Playwright falha de forma explícita; `AION_E2E_PORT_BASE` escolhe outra faixa.
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
