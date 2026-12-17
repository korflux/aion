// Runner do E2E em pilhas paralelas (`pnpm --filter @aion/web test:e2e`): builda a pilha UMA vez (`e2e-build.ts`) e sobe um `playwright test` por
// pilha da config (`STACK_IDS` em apps/web/playwright.config.ts), todos ao mesmo tempo. Cada processo recebe `AION_E2E_SHARD` (a cadeia de grupos da
// pilha), uma faixa de portas própria (`AION_E2E_PORT_BASE` + 10 por pilha: banco, API, worker, web, proxy e falsos independentes) e
// `AION_E2E_SKIP_BUILD=1` com o mesmo `AION_E2E_BUILD_DIR`. Argumentos extras vão a todas as pilhas (ex.: um filtro de spec); a pilha sem teste
// que case com o filtro passa vazia. Sai com 1 se qualquer pilha falhar.
//
// A saída de cada pilha aparece com o prefixo `[pilha N]`; relatório e artefatos ficam em `apps/web/playwright-report/<porta>` e
// `apps/web/test-results/<porta>`.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { STACK_IDS } from '../../apps/web/playwright.config';
import { ROOT, buildE2eStack } from './e2e-build';
import { E2E_BUILD_DIR, E2E_PORT_BASE } from './e2e-env';

/** Distância entre as faixas de portas das pilhas (cada uma usa 5 portas a partir da base, ver `E2E_PORTS`). */
const STACK_PORT_STEP = 10;

const WEB_DIR = `${ROOT}apps/web`;
const playwrightCli = createRequire(`${WEB_DIR}/package.json`).resolve('@playwright/test/cli');

interface StackResult {
  id: string;
  code: number;
  seconds: number;
}

function runStack(id: string, index: number, args: readonly string[]): Promise<StackResult> {
  const started = performance.now();
  const portBase = E2E_PORT_BASE + index * STACK_PORT_STEP;
  const passWithNoTests = args.length > 0 ? ['--pass-with-no-tests'] : [];
  const child = spawn(process.execPath, [playwrightCli, 'test', ...passWithNoTests, ...args], {
    cwd: WEB_DIR,
    env: { ...process.env, AION_E2E_SHARD: id, AION_E2E_PORT_BASE: String(portBase), AION_E2E_SKIP_BUILD: '1', AION_E2E_BUILD_DIR: E2E_BUILD_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => process.stdout.write(`[pilha ${id}] ${line}\n`));
  }
  return new Promise((resolve) => {
    child.on('close', (code) => resolve({ id, code: code ?? 1, seconds: Math.round((performance.now() - started) / 1000) }));
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const buildStarted = performance.now();
  process.stdout.write(`[e2e] build da pilha em apps/web/${E2E_BUILD_DIR}...\n`);
  buildE2eStack();
  process.stdout.write(`[e2e] build pronto em ${Math.round((performance.now() - buildStarted) / 1000)} s; subindo ${STACK_IDS.length} pilhas\n`);

  const results = await Promise.all(STACK_IDS.map((id, index) => runStack(id, index, args)));
  for (const result of results) {
    const portBase = E2E_PORT_BASE + STACK_IDS.indexOf(result.id) * STACK_PORT_STEP;
    process.stdout.write(`[e2e] pilha ${result.id}: ${result.code === 0 ? 'ok' : `falhou (${result.code})`} em ${result.seconds} s; relatório em apps/web/playwright-report/${portBase}\n`);
  }
  process.exitCode = results.every((result) => result.code === 0) ? 0 : 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`[e2e] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
