// Build da pilha do E2E: bundles de produção da API e do worker (tsup) e o Next standalone em `E2E_BUILD_DIR`, com a cópia dos estáticos que o
// standalone não traz (o mesmo passo do Dockerfile da web). Usado pela pilha (`e2e-stack.ts`, quando roda sozinha) e pelo runner das pilhas paralelas
// (`e2e-run.ts`), que builda uma vez e sobe as pilhas sem buildar de novo (AION_E2E_SKIP_BUILD=1), porque builds simultâneos no mesmo
// diretório se derrubam (lock do `next build` e EBUSY na cópia).
import { cpSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { E2E_BUILD_DIR } from './e2e-env';
import { runPnpm } from './processes';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Pasta do servidor standalone do Next dentro do build da pilha. */
export const standaloneDir = (): string => `${ROOT}apps/web/${E2E_BUILD_DIR}/standalone/apps/web`;

/** Builda API, worker e web (Next em `E2E_BUILD_DIR`) e copia estáticos e `public` para o standalone. */
export function buildE2eStack(): void {
  process.env.AION_E2E_BUILD_DIR = E2E_BUILD_DIR;
  runPnpm(['--filter', '@aion/api', '--filter', '@aion/worker', '--filter', '@aion/web', 'build'], ROOT);
  const standalone = standaloneDir();
  cpSync(`${ROOT}apps/web/${E2E_BUILD_DIR}/static`, `${standalone}/${E2E_BUILD_DIR}/static`, { recursive: true });
  if (existsSync(`${ROOT}apps/web/public`)) cpSync(`${ROOT}apps/web/public`, `${standalone}/public`, { recursive: true });
}
