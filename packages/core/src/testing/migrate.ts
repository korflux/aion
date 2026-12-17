// Migração dos bancos de teste: ponto único que aplica TODO o registro de migrations, inclusive as destrutivas.
//
// O padrão do migrator (e do config de produção) é recusar migration `destructive` sem AION_ALLOW_DESTRUCTIVE_MIGRATIONS=true. Um banco de teste é
// descartável e precisa do schema final, então os testes migram por aqui, com a permissão ligada, em vez de repetir `allowDestructive: true` em cada
// chamada. O teste que prova a recusa sem a permissão (migrator.test.ts e security.test.ts) chama `runMigrations` direto, de propósito.
//
// Template migrado: aplicar as ~60 migrations custa ~0,5 s por banco, e a suíte cria centenas deles. `createMigratedTestDatabase` migra UMA vez por
// cluster um banco-template e clona dele cada banco de teste (`CREATE DATABASE ... TEMPLATE`, cópia de arquivos, sem reaplicar SQL). Quem prova a
// própria migração (migrator, rollbacks, uma migration isolada, a subida da API sobre banco vazio) continua com `createTestDatabase` vazio.
import { createHash } from 'node:crypto';
import pg from 'pg';
import { MIGRATIONS } from '../db/migrations';
import { runMigrations, type RunMigrationsOptions } from '../db/migrator';
import { createPool, type Pool } from '../db/pool';
import { createTestDatabase, type TestDatabase } from './postgres';

/** Aplica as migrations pendentes num banco de teste com `allowDestructive: true`; as demais opções (registro, logger) passam como estão. */
export const migrateTestDatabase = (pool: Pool, options: Omit<RunMigrationsOptions, 'allowDestructive'> = {}): Promise<string[]> =>
  runMigrations(pool, { ...options, allowDestructive: true });

/** Chave do advisory lock que serializa a criação do template entre os processos de teste (diferente da do migrator). */
const TEMPLATE_LOCK_KEY = 7_265_341_002;

/**
 * Nome do template, derivado do registro (id e SQL de cada migration): migration nova ou editada dá outro nome, então um cluster reaproveitado
 * (`AION_TEST_DATABASE_URL`) nunca clona schema velho.
 * ponytail: num cluster externo reaproveitado, cada versão do registro deixa um template `aion_tpl_*` para trás; apagar os antigos à mão se o espaço pesar.
 */
const TEMPLATE_NAME = `aion_tpl_${createHash('sha256')
  .update(JSON.stringify(MIGRATIONS.map((migration) => [migration.id, migration.up])))
  .digest('hex')
  .slice(0, 16)}`;

/** Promessa do template por cluster, para que cada processo pague o lock uma vez só. */
const templates = new Map<string, Promise<string>>();

/**
 * Garante o template migrado no cluster de `adminUrl` e devolve o nome dele. Vários processos de teste chamam ao mesmo tempo: o advisory lock deixa um
 * criar e os outros acharem pronto. Pronto é `datistemplate`, marcado só no fim; um template pela metade (processo morto no meio) é recriado. O template
 * fica com conexões bloqueadas, condição do PostgreSQL para clonar sem "being accessed by other users".
 */
function ensureMigratedTemplate(adminUrl: string): Promise<string> {
  let pending = templates.get(adminUrl);
  if (!pending) {
    pending = buildTemplate(adminUrl);
    pending.catch(() => templates.delete(adminUrl));
    templates.set(adminUrl, pending);
  }
  return pending;
}

async function buildTemplate(adminUrl: string): Promise<string> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query('SELECT pg_advisory_lock($1)', [TEMPLATE_LOCK_KEY]);
    const found = await admin.query<{ datistemplate: boolean }>('SELECT datistemplate FROM pg_database WHERE datname = $1', [TEMPLATE_NAME]);
    if (found.rows[0]?.datistemplate) return TEMPLATE_NAME;
    if (found.rows[0]) await admin.query(`DROP DATABASE ${TEMPLATE_NAME} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEMPLATE_NAME} TEMPLATE template0 ENCODING 'UTF8'`);
    const url = new URL(adminUrl);
    url.pathname = `/${TEMPLATE_NAME}`;
    const pool = createPool(url.toString(), { applicationName: 'aion-test-template', max: 1 });
    try {
      await migrateTestDatabase(pool);
    } finally {
      await pool.end();
    }
    await admin.query(`ALTER DATABASE ${TEMPLATE_NAME} WITH IS_TEMPLATE true ALLOW_CONNECTIONS false`);
    return TEMPLATE_NAME;
  } finally {
    await admin.query('SELECT pg_advisory_unlock($1)', [TEMPLATE_LOCK_KEY]).catch(() => undefined);
    await admin.end();
  }
}

/** Banco de teste único já com o schema final (todo o registro, inclusive as destrutivas), clonado do template migrado do cluster. */
export async function createMigratedTestDatabase(adminUrl: string): Promise<TestDatabase> {
  return createTestDatabase(adminUrl, { template: await ensureMigratedTemplate(adminUrl) });
}
