// Ambiente OFFLINE das provas do banco de testes (`tests/aion-bench*.test.ts`): modelo roteirizado, livro de gasto em memória, o PostgreSQL do
// `globalSetup` e o sandbox falso do Python. Fica aqui para as três partes da prova (separadas para correrem em paralelo no Vitest) usarem o mesmo.
import { startFakeSandbox, type FakeSandbox } from '@aion/core/testing';
import { afterAll, beforeAll, inject } from 'vitest';
import { PHASE_CAP_USD, SpendLedger, type BenchEnv, type BenchOptions } from './aion-bench';

let sandbox: FakeSandbox | undefined;

/** Sobe o sandbox falso antes dos testes do arquivo e o derruba no fim. Chamar uma vez, no topo do arquivo de teste. */
export function useOfflineSandbox(): void {
  beforeAll(async () => {
    sandbox = await startFakeSandbox();
  });
  afterAll(async () => {
    await sandbox?.stop();
    sandbox = undefined;
  });
}

/** O sandbox do arquivo em execução (os testes trocam o `handler` dele). Só existe entre o `beforeAll` e o `afterAll` de `useOfflineSandbox`. */
export function offlineSandbox(): FakeSandbox {
  if (!sandbox) throw new Error('offlineSandbox() fora de useOfflineSandbox()');
  return sandbox;
}

/** Ambiente offline do banco de testes. `capUsd` e `usageMultiplier` servem à prova do teto. */
export function offlineEnv({ capUsd = PHASE_CAP_USD, usageMultiplier = 1 }: { capUsd?: number; usageMultiplier?: number } = {}): BenchEnv {
  return {
    mode: 'offline',
    adminUrl: inject('adminDatabaseUrl'),
    provider: null,
    apiKey: 'offline-bench-key-0000',
    ledger: SpendLedger.open({ file: null, capUsd }),
    sandbox: offlineSandbox(),
    runTimeoutMs: 30_000,
    usageMultiplier,
  };
}

/** Opções da rodada offline: conjunto de otimização, uma repetição, concorrência 3, sem o gate final. */
export const options = (overrides: Partial<BenchOptions> = {}): BenchOptions => ({ set: 'optimization', repeats: 1, only: [], concurrency: 3, finalGate: false, ...overrides });
