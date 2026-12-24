// Prova das migrations que rodam sozinhas a cada deploy: aplicação única e serializada, atomicidade,
// plano de rollback executável em todas e trava de migration destrutiva (a 0028, que remove `bots.mascot`, é a primeira do registro).
// Provas com dados de uma migration isolada só para as recentes (0055 em diante, as que ainda se reverteriam): produção já aplicou as anteriores,
// com outras por cima. As das migrations 0016 a 0052 saíram em 2026-12-13 (otimização dos testes); o rollback de todas segue provado no banco vazio.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { migrateTestDatabase } from '../testing/migrate';
import { createTestDatabase, type TestDatabase } from '../testing/postgres';
import { DESTRUCTIVE_SQL_PATTERN, MigrationError, runMigrations, type Migration } from './migrator';
import { MIGRATIONS } from './migrations';
import { createPool, type Pool } from './pool';

/** Registro até a migration `id` inclusive: o estado do banco naquele ponto, para provar uma migration isolada. */
const upTo = (id: string): readonly Migration[] => MIGRATIONS.filter((migration) => migration.id <= id);

const databases: TestDatabase[] = [];
const pools: Pool[] = [];

/** Banco vazio e exclusivo do teste, para que um teste nunca dependa do estado de outro. */
async function freshPool(): Promise<Pool> {
  const database = await createTestDatabase(inject('adminDatabaseUrl'));
  databases.push(database);
  const pool = createPool(database.url, { applicationName: 'migrator-test', max: 4 });
  pools.push(pool);
  return pool;
}

const userTables = async (pool: Pool): Promise<string[]> =>
  (
    await pool.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    )
  ).rows.map((row) => row.tablename);

afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.end()));
  await Promise.all(databases.map((database) => database.drop()));
});

describe('migrations', () => {
  it('aplicam uma única vez mesmo com duas instâncias subindo juntas, e a segunda subida não faz nada', async () => {
    const pool = await freshPool();
    const [first, second] = await Promise.all([migrateTestDatabase(pool), migrateTestDatabase(pool)]);

    // Cada migration foi aplicada por exatamente uma das duas execuções concorrentes.
    expect([...first, ...second].sort()).toEqual(MIGRATIONS.map((m) => m.id).sort());
    expect(await migrateTestDatabase(pool)).toEqual([]);
    expect(await userTables(pool)).toEqual(
      expect.arrayContaining(['app_state', 'audit_log', 'login_failures', 'login_locks', 'schema_migrations', 'sessions']),
    );
  });

  it('uma migration que falha no meio não deixa nada aplicado nem registrado', async () => {
    const pool = await freshPool();
    const broken: Migration = {
      id: '9000_quebrada',
      description: 'falha depois de criar uma tabela',
      up: 'CREATE TABLE parcial (id int); SELECT funcao_que_nao_existe();',
      rollback: 'DROP TABLE parcial;',
    };
    await expect(runMigrations(pool, { migrations: [broken] })).rejects.toBeInstanceOf(MigrationError);
    expect(await userTables(pool)).not.toContain('parcial');
    expect((await pool.query('SELECT 1 FROM schema_migrations')).rowCount).toBe(0);
  });

  it('A11: a 0055 prefixa opencode/ nas 9 colunas e no cartão model_without_tools, sem perder nem duplicar linha, e rodar o up de novo não prefixa duas vezes', async () => {
    const pool = await freshPool();
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0055_provider_model_ids')!;
    await migrateTestDatabase(pool, { migrations: MIGRATIONS.filter((candidate) => candidate.id < migration.id) });
    // Banco de produção antes da 0055: os três ids reais do catálogo do OpenCode Go, uma coluna nula por tabela quando ela aceita nulo, e uma linha em cada um dos 9 lugares.
    const ids = { deepseek: 'deepseek-v4.1-flash', haiku: 'claude-haiku-5-5', mimo: 'mimo-v2.6-pro' };
    await pool.query("INSERT INTO bots (name, name_key, color, model, created_at, updated_at) VALUES ('B1','b1','#60A5FA',$1,now(),now()), ('B2','b2','#60A5FA',$2,now(),now()), ('B3','b3','#60A5FA',$3,now(),now()), ('B4','b4','#60A5FA',NULL,now(),now())", [ids.deepseek, ids.haiku, ids.mimo]);
    await pool.query('INSERT INTO general_chat_settings (model, updated_at) VALUES ($1, now())', [ids.deepseek]);
    const conversation = (await pool.query<{ id: string }>('INSERT INTO conversations (created_at, preferred_model) VALUES (now(), $1) RETURNING id', [ids.haiku])).rows[0]!.id;
    await pool.query('INSERT INTO conversations (created_at) VALUES (now())');
    await pool.query('UPDATE app_settings SET summary_model = $1', [ids.mimo]);
    await pool.query("INSERT INTO context_summary_refusals (conversation_id, impression, model, outcome, created_at) VALUES ($1, 'impressao-a', $2, 'empty', now())", [conversation, ids.deepseek]);
    await pool.query('INSERT INTO model_profiles (model_id, created_at, updated_at) VALUES ($1, now(), now()), ($2, now(), now()), ($3, now(), now())', [ids.deepseek, ids.haiku, ids.mimo]);
    const run = (await pool.query<{ id: string }>("INSERT INTO runs (conversation_id, input, created_at, status, last_model) VALUES ($1, 'pedido', now(), 'completed', $2) RETURNING id", [conversation, ids.deepseek])).rows[0]!.id;
    await pool.query("INSERT INTO model_call_usage (id, conversation_id, run_id, purpose, model, protocol, state, input_tokens, output_tokens, created_at) VALUES ($1, $2, $3, 'main', $4, 'chat_completions', 'completed', 100, 5, now()), ($5, $2, $3, 'summary', $6, 'messages', 'completed', 200, 9, now())", [randomUUID(), conversation, run, ids.deepseek, randomUUID(), ids.haiku]);
    await pool.query("INSERT INTO messages (conversation_id, run_id, role, kind, status, content, data, created_at) VALUES ($1, $2, 'system', 'card', 'done', '', $3, now()), ($1, $2, 'system', 'card', 'done', '', $4, now())", [conversation, run, JSON.stringify({ type: 'model_without_tools', model: ids.mimo }), JSON.stringify({ type: 'memory_updated', model: 'nao-e-cartao-de-modelo' })]);
    const snapshot = async () => ({
      bots: (await pool.query<{ model: string | null }>('SELECT model FROM bots ORDER BY name')).rows.map((row) => row.model),
      general: (await pool.query<{ model: string }>('SELECT model FROM general_chat_settings')).rows.map((row) => row.model),
      preferred: (await pool.query<{ preferred_model: string | null }>('SELECT preferred_model FROM conversations')).rows.map((row) => row.preferred_model).sort(),
      summary: (await pool.query<{ summary_model: string | null }>('SELECT summary_model FROM app_settings')).rows.map((row) => row.summary_model),
      refusals: (await pool.query<{ model: string }>('SELECT model FROM context_summary_refusals')).rows.map((row) => row.model),
      profiles: (await pool.query<{ model_id: string }>('SELECT model_id FROM model_profiles ORDER BY model_id')).rows.map((row) => row.model_id),
      usage: (await pool.query<{ model: string }>('SELECT model FROM model_call_usage ORDER BY model')).rows.map((row) => row.model),
      lastModel: (await pool.query<{ last_model: string | null }>('SELECT last_model FROM runs')).rows.map((row) => row.last_model),
      cards: (await pool.query<{ type: string; model: string }>("SELECT data->>'type' AS type, data->>'model' AS model FROM messages WHERE kind = 'card' ORDER BY data->>'type'")).rows,
    });
    const before = await snapshot();
    const total = async (table: string) => Number((await pool.query<{ total: string }>(`SELECT count(*) AS total FROM ${table}`)).rows[0]!.total);
    const counts = async () => [await total('bots'), await total('conversations'), await total('model_profiles'), await total('model_call_usage'), await total('messages'), await total('context_summary_refusals')];
    const countsBefore = await counts();
    expect(before.bots).toEqual(['deepseek-v4.1-flash', 'claude-haiku-5-5', 'mimo-v2.6-pro', null]); // a foto de antes é a do banco antigo, sem prefixo

    // A tabela do dono: deepseek -> opencode/deepseek, haiku -> opencode/haiku, mimo -> opencode/mimo, nulo -> nulo; só o cartão model_without_tools muda dentro de messages.data.
    expect(await migrateTestDatabase(pool, { migrations: upTo(migration.id) })).toEqual([migration.id]);
    const after = await snapshot();
    expect(after).toEqual({
      bots: ['opencode/deepseek-v4.1-flash', 'opencode/claude-haiku-5-5', 'opencode/mimo-v2.6-pro', null],
      general: ['opencode/deepseek-v4.1-flash'],
      preferred: [null, 'opencode/claude-haiku-5-5'],
      summary: ['opencode/mimo-v2.6-pro'],
      refusals: ['opencode/deepseek-v4.1-flash'],
      profiles: ['opencode/claude-haiku-5-5', 'opencode/deepseek-v4.1-flash', 'opencode/mimo-v2.6-pro'],
      usage: ['opencode/claude-haiku-5-5', 'opencode/deepseek-v4.1-flash'],
      lastModel: ['opencode/deepseek-v4.1-flash'],
      cards: [{ type: 'memory_updated', model: 'nao-e-cartao-de-modelo' }, { type: 'model_without_tools', model: 'opencode/mimo-v2.6-pro' }],
    });
    expect(await counts()).toEqual(countsBefore);

    // Idempotente: o SQL repetido não duplica o prefixo, e um id que já traga `anthropic/` (do catálogo novo) nunca é prefixado.
    await pool.query("UPDATE bots SET model = 'anthropic/claude-haiku-5-5' WHERE name = 'B2'");
    await pool.query(migration.up);
    expect(await snapshot()).toEqual({ ...after, bots: ['opencode/deepseek-v4.1-flash', 'anthropic/claude-haiku-5-5', 'opencode/mimo-v2.6-pro', null] });
    expect(await counts()).toEqual(countsBefore);
  });

  it('0055: os CHECKs de tamanho sobem de 200 para 209 nas 7 colunas, o perfil ganha hidden_at e a credencial aceita o kind anthropic com a coluna do saldo esgotado', async () => {
    const pool = await freshPool();
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0055_provider_model_ids')!;
    await migrateTestDatabase(pool, { migrations: MIGRATIONS.filter((candidate) => candidate.id < migration.id) });
    const longId = (length: number) => `opencode/${'m'.repeat(length - 'opencode/'.length)}`;
    // Antes: o CHECK de 200 recusa o id de 209, e a credencial anthropic não existe.
    await expect(pool.query('INSERT INTO model_profiles (model_id, created_at, updated_at) VALUES ($1, now(), now())', [longId(209)])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query("INSERT INTO credentials (kind, secret_sealed, masked, created_at, updated_at) VALUES ('anthropic', 'v1.x.y.z', 'abcd', now(), now())")).rejects.toMatchObject({ code: '23514' });
    expect((await pool.query("SELECT 1 FROM information_schema.columns WHERE (table_name = 'model_profiles' AND column_name = 'hidden_at') OR (table_name = 'credentials' AND column_name = 'credits_exhausted_at')")).rowCount).toBe(0);

    await migrateTestDatabase(pool, { migrations: upTo(migration.id) });
    const definitions = (await pool.query<{ conname: string; def: string }>(
      'SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ANY($1::text[]) ORDER BY conname',
      [['bots_model_check', 'general_chat_settings_model_check', 'conversations_preferred_model_check', 'app_settings_summary_model_check', 'context_summary_refusals_model_check', 'model_profiles_model_id_check', 'runs_last_model_check']])).rows;
    expect(definitions).toHaveLength(7);
    for (const { conname, def } of definitions) expect(def, conname).toContain('209');
    // Os nulos continuam aceitos onde a coluna aceita nulo, e vazio continua recusado.
    await pool.query("INSERT INTO bots (name, name_key, color, model, created_at, updated_at) VALUES ('Longo','longo','#60A5FA',$1,now(),now()), ('Sem modelo','sem-modelo','#60A5FA',NULL,now(),now())", [longId(209)]);
    await expect(pool.query("INSERT INTO bots (name, name_key, color, model, created_at, updated_at) VALUES ('Maior','maior','#60A5FA',$1,now(),now())", [longId(210)])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query("INSERT INTO bots (name, name_key, color, model, created_at, updated_at) VALUES ('Vazio','vazio','#60A5FA','',now(),now())")).rejects.toMatchObject({ code: '23514' });
    await pool.query('INSERT INTO model_profiles (model_id, created_at, updated_at) VALUES ($1, now(), now())', [longId(209)]);
    // hidden_at nasce nulo (visível) e a credencial da Anthropic entra, com a coluna do saldo esgotado nula.
    expect((await pool.query('SELECT hidden_at FROM model_profiles')).rows).toEqual([{ hidden_at: null }]);
    await pool.query("INSERT INTO credentials (kind, secret_sealed, masked, created_at, updated_at) VALUES ('anthropic', 'v1.x.y.z', 'abcd', now(), now())");
    expect((await pool.query("SELECT credits_exhausted_at FROM credentials WHERE kind = 'anthropic'")).rows).toEqual([{ credits_exhausted_at: null }]);
    await expect(pool.query("INSERT INTO credentials (kind, secret_sealed, masked, created_at, updated_at) VALUES ('outro', 'v1.x.y.z', 'abcd', now(), now())")).rejects.toMatchObject({ code: '23514' });
    expect(migration.destructive).toBeFalsy(); // aditiva: roda no deploy sem o pedido do dono
  });

  it('0056 junta instruções e objetivo na Alma sem cortar texto, guarda a versão 1 do dono, separa as versões por documento, e o rollback só roda sem perda', async () => {
    const pool = await freshPool();
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0056_agent_soul')!;
    await migrateTestDatabase(pool, { migrations: MIGRATIONS.filter((candidate) => candidate.id < migration.id) });
    // Antes da 0056: quatro bots com as combinações de instruções e objetivo (o pior caso no limite dos dois) e uma memória versionada.
    const bots: Record<string, string> = {};
    const legacy: [string, string, string][] = [
      ['Ambos', 'Responda curto.', 'Fechar o trimestre.'],
      ['Instrucoes', 'Só instruções.', ''],
      ['Objetivo', '', 'Só objetivo.'],
      ['Vazio', '', ''],
      ['Cheio', 'i'.repeat(8000), 'o'.repeat(2000)],
    ];
    for (const [name, instructions, objective] of legacy) {
      const id = randomUUID();
      bots[name] = id;
      await pool.query("INSERT INTO bots (id, name, name_key, color, instructions, created_at, updated_at) VALUES ($1, $2, lower($2), '#60A5FA', $3, '2026-01-02T03:04:05Z', now())", [id, name, instructions]);
      await pool.query('INSERT INTO bot_memories (bot_id, created_at) VALUES ($1, now())', [id]);
      await pool.query('INSERT INTO bot_objectives (bot_id, content, version) VALUES ($1, $2, $3)', [id, objective, objective === '' ? 0 : 1]);
    }
    await pool.query("INSERT INTO memory_versions (bot_id, version, content, author, added, removed, created_at) VALUES ($1, 1, 'fato', 'bot', 1, 0, now())", [bots.Ambos]);
    await pool.query("UPDATE bot_memories SET content = 'fato', version = 1 WHERE bot_id = $1", [bots.Ambos]);

    expect(await migrateTestDatabase(pool, { migrations: upTo(migration.id) })).toEqual([migration.id]);
    const souls = async () =>
      Object.fromEntries(
        (await pool.query<{ name: string; content: string; version: number; updated_by: string | null }>('SELECT b.name, s.content, s.version, s.updated_by FROM bot_souls s JOIN bots b ON b.id = s.bot_id')).rows.map((row) => [row.name, row]),
      );
    const after = await souls();
    expect(after.Ambos).toMatchObject({ content: 'Responda curto.\n\n## Objetivo\nFechar o trimestre.', version: 1, updated_by: 'owner' });
    expect(after.Instrucoes).toMatchObject({ content: 'Só instruções.', version: 1 });
    expect(after.Objetivo).toMatchObject({ content: '## Objetivo\nSó objetivo.', version: 1 });
    expect(after.Vazio).toMatchObject({ content: '', version: 0, updated_by: null });
    // O pior caso passa do limite da regra (10.000) e entra inteiro: a migração nunca corta texto.
    expect(after.Cheio!.content).toHaveLength(10014);
    // A versão 1 de cada Alma não vazia está no histórico, separada da memória do mesmo bot, que continua intacta.
    const versions = (await pool.query<{ bot_id: string; document: string; version: number; author: string; added: number }>('SELECT bot_id, document, version, author, added FROM memory_versions ORDER BY document, version')).rows;
    expect(versions.filter((row) => row.document === 'memory')).toEqual([{ bot_id: bots.Ambos, document: 'memory', version: 1, author: 'bot', added: 1 }]);
    expect(versions.filter((row) => row.document === 'soul')).toHaveLength(4);
    expect(versions.find((row) => row.document === 'soul' && row.bot_id === bots.Ambos)).toMatchObject({ version: 1, author: 'owner', added: 4 });
    // Memória e Alma do mesmo bot têm numeração própria; a global só pode ser memória.
    await pool.query("INSERT INTO memory_versions (bot_id, document, version, content, author, added, removed, created_at) VALUES ($1, 'soul', 2, 'x', 'bot', 1, 1, now())", [bots.Ambos]);
    await expect(pool.query("INSERT INTO memory_versions (bot_id, document, version, content, author, added, removed, created_at) VALUES ($1, 'soul', 2, 'y', 'bot', 1, 1, now())", [bots.Ambos])).rejects.toMatchObject({ code: '23505' });
    await expect(pool.query("INSERT INTO memory_versions (bot_id, document, version, content, author, added, removed, created_at) VALUES (NULL, 'soul', 1, 'y', 'owner', 1, 0, now())")).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query("INSERT INTO memory_versions (bot_id, version, content, author, added, removed, created_at) VALUES ($1, 2, $2, 'bot', 1, 0, now())", [bots.Ambos, 'm'.repeat(8001)])).rejects.toMatchObject({ code: '23514' });
    // Nome e aprendizado: os bots antigos já têm nome (nunca perguntam), e a chave nasce ligada.
    expect((await pool.query('SELECT count(*)::int AS total FROM bots WHERE named_at = created_at')).rows[0]).toEqual({ total: 5 });
    expect((await pool.query('SELECT soul_autolearn FROM app_settings')).rows).toEqual([{ soul_autolearn: true }]);

    // Com a Alma mudada depois da migração, o rollback recusa e não toca em nada.
    await expect(pool.query(migration.rollback)).rejects.toThrow(/Preserve a Alma/);
    await pool.query("DELETE FROM memory_versions WHERE document = 'soul' AND version = 2");
    await pool.query("UPDATE bot_souls SET content = 'outro texto' WHERE bot_id = $1", [bots.Instrucoes]);
    await expect(pool.query(migration.rollback)).rejects.toThrow(/Preserve a Alma/);
    await pool.query("UPDATE bot_souls SET content = 'Só instruções.' WHERE bot_id = $1", [bots.Instrucoes]);
    // Um cartão da Alma na conversa também segura o rollback (o código antigo não saberia desenhá-lo).
    const conversation = (await pool.query<{ id: string }>('INSERT INTO conversations (bot_id, created_at) VALUES ($1, now()) RETURNING id', [bots.Ambos])).rows[0]!.id;
    const card = (await pool.query<{ id: string }>("INSERT INTO messages (conversation_id, role, kind, status, content, data, created_at) VALUES ($1, 'system', 'card', 'done', '', '{\"type\":\"soul_updated\"}', now()) RETURNING id", [conversation])).rows[0]!.id;
    await expect(pool.query(migration.rollback)).rejects.toThrow(/Preserve os cartões/);
    await pool.query('DELETE FROM messages WHERE id = $1', [card]);

    // Sem perda: o rollback apaga só o que a 0056 criou, roda duas vezes e a reaplicação recria a Alma igual.
    await pool.query(migration.rollback);
    await pool.query(migration.rollback);
    await pool.query('DELETE FROM schema_migrations WHERE id = $1', [migration.id]);
    expect(await userTables(pool)).not.toContain('bot_souls');
    expect((await pool.query('SELECT bot_id, version, content FROM memory_versions')).rows).toEqual([{ bot_id: bots.Ambos, version: 1, content: 'fato' }]);
    expect((await pool.query("SELECT count(*)::int AS total FROM information_schema.columns WHERE (table_name = 'bots' AND column_name = 'named_at') OR (table_name = 'app_settings' AND column_name = 'soul_autolearn')")).rows[0]).toEqual({ total: 0 });
    expect(await migrateTestDatabase(pool, { migrations: upTo(migration.id) })).toEqual([migration.id]);
    expect((await souls()).Ambos).toMatchObject({ content: 'Responda curto.\n\n## Objetivo\nFechar o trimestre.', version: 1 });
  });

  it('0057 acrescenta kept_at aos anexos, e o rollback recusa enquanto houver arquivo guardado na Biblioteca', async () => {
    const pool = await freshPool();
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0057_library_kept_files')!;
    await migrateTestDatabase(pool, { migrations: upTo(migration.id) });
    const column = async () => (await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'attachments' AND column_name = 'kept_at'")).rows;
    expect(await column()).toEqual([{ is_nullable: 'YES' }]);
    // Arquivo guardado: o rollback recusa (sem `kept_at` a limpeza dos pendentes o apagaria) e nada muda.
    const conversation = (await pool.query<{ id: string }>('INSERT INTO conversations (created_at) VALUES (now()) RETURNING id')).rows[0]!.id;
    const file = (await pool.query<{ id: string }>("INSERT INTO attachments (conversation_id, kind, name, original_bytes, stored_bytes, extracted_text, kept_at) VALUES ($1, 'document', 'nota.txt', 4, 4, 'nota', now()) RETURNING id", [conversation])).rows[0]!.id;
    await expect(pool.query(migration.rollback)).rejects.toThrow(/Preserve os arquivos guardados/);
    expect(await column()).toEqual([{ is_nullable: 'YES' }]);
    // Sem arquivo guardado, o rollback passa, repete sem erro e a reaplicação devolve a coluna.
    await pool.query('UPDATE attachments SET kept_at = NULL WHERE id = $1', [file]);
    await pool.query(migration.rollback);
    await pool.query(migration.rollback);
    expect(await column()).toEqual([]);
    expect((await pool.query('SELECT count(*)::int AS total FROM attachments')).rows[0]).toEqual({ total: 1 });
    await pool.query(migration.up);
    expect(await column()).toEqual([{ is_nullable: 'YES' }]);
  });

  it('0058 transforma as sessões salvas do Chat geral em docs sem agente pelo caminho ativo, respeita os limites dos docs e o rollback apaga só o que criou', async () => {
    const pool = await freshPool();
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0058_general_chat_sessions_to_docs')!;
    await migrateTestDatabase(pool, { migrations: MIGRATIONS.filter((candidate) => candidate.id < migration.id) });
    const conversation = async (fields: { saved?: boolean; title?: string | null; bot?: boolean } = {}) => {
      const botId = fields.bot ? (await pool.query<{ id: string }>("INSERT INTO bots (id, name, name_key, color, created_at, updated_at) VALUES ($1, 'Alfa', 'alfa', '#60A5FA', now(), now()) RETURNING id", [randomUUID()])).rows[0]!.id : null;
      return (await pool.query<{ id: string }>('INSERT INTO conversations (bot_id, title, saved, created_at) VALUES ($1, $2, $3, now()) RETURNING id', [botId, botId ? null : (fields.title ?? null), botId ? false : (fields.saved ?? false)])).rows[0]!.id;
    };
    const owner = async (conversationId: string, content: string, extra: { parentRunId?: string; versionSeq?: number; runId?: string; opens?: boolean; status?: string } = {}) =>
      (await pool.query<{ id: string }>(
        "INSERT INTO messages (conversation_id, role, kind, status, opens_round, run_id, parent_run_id, version_seq, content, created_at) VALUES ($1, 'user', 'text', $2, $3, $4, $5, $6, $7, now()) RETURNING id",
        [conversationId, extra.status ?? 'done', extra.opens ?? true, extra.runId ?? null, extra.parentRunId ?? null, extra.versionSeq ?? null, content],
      )).rows[0]!.id;
    const run = async (conversationId: string, triggerId: string, versionSeq: number | null = null) =>
      (await pool.query<{ id: string }>("INSERT INTO runs (conversation_id, bot_id, status, input, trigger_message_id, version_seq, created_at) VALUES ($1, NULL, 'completed', 'x', $2, $3, now()) RETURNING id", [conversationId, triggerId, versionSeq])).rows[0]!.id;
    const reply = async (conversationId: string, runId: string, content: string, kind: 'text' | 'activity' = 'text') => {
      await pool.query(
        "INSERT INTO messages (conversation_id, role, kind, status, step, run_id, content, created_at) VALUES ($1, 'assistant', $2, $3, 1, $4, $5, now())",
        [conversationId, kind, kind === 'text' ? 'done' : 'completed', runId, content],
      );
    };

    // Sessão salva com duas versões da primeira mensagem (vale a segunda), uma resposta antiga fora do caminho, uma atividade, um complemento e uma descartada.
    const plan = await conversation({ saved: true, title: 'Plano' });
    const first = await owner(plan, 'pergunta antiga', { versionSeq: 1 });
    await reply(plan, await run(plan, first), 'resposta antiga');
    const firstNew = await owner(plan, 'pergunta nova', { versionSeq: 2 });
    const answerRun = await run(plan, firstNew);
    await reply(plan, answerRun, 'resultado da busca', 'activity');
    await reply(plan, answerRun, 'resposta nova');
    const second = await owner(plan, 'segunda', { parentRunId: answerRun });
    const secondRun = await run(plan, second);
    await owner(plan, 'complemento', { runId: secondRun, opens: false });
    await owner(plan, 'descartada', { runId: secondRun, opens: false, status: 'discarded' });
    await reply(plan, secondRun, 'final');
    // Sessão salva longa: duas respostas de 60.000 caracteres não cabem num doc só e viram "parte 2"; a sem título vira "Chat geral".
    const long = await conversation({ saved: true });
    const longOpen = await owner(long, 'resuma');
    const longRun = await run(long, longOpen);
    await reply(long, longRun, 'a'.repeat(60_000));
    await reply(long, longRun, 'b'.repeat(60_000));
    // Fora da conversão: sessão temporária, sessão salva vazia e a conversa de um agente.
    await owner(await conversation({ saved: false, title: 'Temporária' }), 'não vira doc');
    await conversation({ saved: true, title: 'Vazia' });
    await owner(await conversation({ bot: true }), 'conversa do agente');

    const docs = async () => (await pool.query<{ title: string; content: string; version: number; updated_by: string }>('SELECT title, content, version, updated_by FROM docs ORDER BY title')).rows;
    expect(await migrateTestDatabase(pool, { migrations: upTo(migration.id) })).toEqual([migration.id]);
    const created = await docs();
    expect(created.map((doc) => doc.title)).toEqual(['Chat geral', 'Chat geral (parte 2)', 'Plano']);
    expect(created.find((doc) => doc.title === 'Plano')).toEqual({
      title: 'Plano',
      content: '**Você:** pergunta nova\n\n**Aion:** resposta nova\n\n**Você:** segunda\n\n**Você:** complemento\n\n**Aion:** final',
      version: 1,
      updated_by: 'owner',
    });
    expect(created.find((doc) => doc.title === 'Chat geral')?.content).toBe(`**Você:** resuma\n\n**Aion:** ${'a'.repeat(60_000)}`);
    expect(created.find((doc) => doc.title === 'Chat geral (parte 2)')?.content).toBe(`**Aion:** ${'b'.repeat(60_000)}`);
    // Sem agente, com a versão 1 no histórico e um recibo só de metadados por doc.
    expect((await pool.query('SELECT count(*)::int AS total FROM doc_bot_access')).rows[0]).toEqual({ total: 0 });
    expect((await pool.query("SELECT count(*)::int AS total FROM doc_versions WHERE version = 1 AND author = 'owner'")).rows[0]).toEqual({ total: 3 });
    const receipts = (await pool.query<{ result: Record<string, unknown> }>("SELECT result FROM doc_mutation_receipts WHERE actor = 'migration:0058' ORDER BY result->>'part'")).rows;
    expect(receipts).toHaveLength(3);
    for (const receipt of receipts) expect(Object.keys(receipt.result).sort()).toEqual(['conversationId', 'part']);
    // Repetível: o SQL de novo não duplica, e as sessões continuam intactas.
    await pool.query(migration.up);
    expect(await docs()).toHaveLength(3);
    expect((await pool.query('SELECT count(*)::int AS total FROM conversations WHERE bot_id IS NULL')).rows[0]).toEqual({ total: 4 });

    // Rollback: recusa enquanto o dono tiver editado um dos docs; sem edição, apaga só os docs dela, repete sem erro e a reaplicação os recria.
    await pool.query("INSERT INTO docs (id, title, content, updated_by) VALUES ($1, 'Do dono', 'texto', 'owner')", [randomUUID()]);
    await pool.query("UPDATE docs SET version = 2 WHERE title = 'Plano'");
    await expect(pool.query(migration.rollback)).rejects.toThrow(/Preserve os docs das sessões do Chat geral/);
    expect(await docs()).toHaveLength(4);
    await pool.query("UPDATE docs SET version = 1 WHERE title = 'Plano'");
    await pool.query(migration.rollback);
    await pool.query(migration.rollback);
    expect((await docs()).map((doc) => doc.title)).toEqual(['Do dono']);
    expect((await pool.query("SELECT count(*)::int AS total FROM doc_mutation_receipts WHERE actor = 'migration:0058'")).rows[0]).toEqual({ total: 0 });
    await pool.query(migration.up);
    expect((await docs()).map((doc) => doc.title)).toEqual(['Chat geral', 'Chat geral (parte 2)', 'Do dono', 'Plano']);

    // Sem vagas para as partes: para com o erro e não grava nada.
    await pool.query(migration.rollback);
    await pool.query("INSERT INTO docs (id, title, updated_by) SELECT gen_random_uuid(), 'Ocupa ' || n, 'owner' FROM generate_series(1, 98) n");
    await expect(pool.query(migration.up)).rejects.toThrow(/precisam de 3 docs novos e só há 1 vaga\(s\)/);
    expect((await pool.query('SELECT count(*)::int AS total FROM docs')).rows[0]).toEqual({ total: 99 });
    expect((await pool.query("SELECT count(*)::int AS total FROM doc_mutation_receipts WHERE actor = 'migration:0058'")).rows[0]).toEqual({ total: 0 });
  });

  it('0059 recusa o rollback com item no cofre ou cartão do cofre na conversa e, sem eles, apaga o cofre, os acessos, os rascunhos e os ajustes', async () => {
    const pool = await freshPool();
    await migrateTestDatabase(pool);
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0059_vault')!;
    await pool.query(`INSERT INTO vault_items (kind, name, secret_sealed, created_by) VALUES ('note', 'Nota', 'x', 'owner')`);
    await expect(pool.query(migration.rollback)).rejects.toThrow(/O cofre tem itens/);
    expect((await pool.query('SELECT count(*)::int AS n FROM vault_items')).rows[0]).toEqual({ n: 1 });
    await pool.query('DELETE FROM vault_items');
    const bot = (await pool.query<{ id: string }>("INSERT INTO bots (name, name_key, color, created_at, updated_at) VALUES ('Cofre', 'cofre', '#60A5FA', now(), now()) RETURNING id")).rows[0]!.id;
    await pool.query('INSERT INTO vault_bot_access (bot_id) VALUES ($1)', [bot]);
    await pool.query("INSERT INTO vault_drafts (bot_id, kind, name, expires_at) VALUES ($1, 'login', 'Amazon', now() + interval '1 day')", [bot]);
    const conversation = (await pool.query<{ id: string }>('INSERT INTO conversations (bot_id, created_at) VALUES ($1, now()) RETURNING id', [bot])).rows[0]!.id;
    const card = (await pool.query<{ id: string }>("INSERT INTO messages (conversation_id, role, kind, status, content, data, created_at) VALUES ($1, 'system', 'card', 'done', '', '{\"type\":\"vault_item\"}', now()) RETURNING id", [conversation])).rows[0]!.id;
    await expect(pool.query(migration.rollback)).rejects.toThrow(/cartões do cofre/);
    await pool.query('DELETE FROM messages WHERE id = $1', [card]);
    await pool.query(migration.rollback);
    expect((await pool.query("SELECT to_regclass('vault_items') AS items, to_regclass('vault_keys') AS keys, to_regclass('vault_bot_access') AS access, to_regclass('vault_drafts') AS drafts")).rows[0]).toEqual({ items: null, keys: null, access: null, drafts: null });
    expect((await pool.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name LIKE 'vault_%'")).rows[0]).toEqual({ n: 0 });
  });

  it('0060 acrescenta a proatividade sem escolher pelo dono, e o rollback tira só o que criou, repete sem erro e reaplica', async () => {
    const pool = await freshPool();
    await migrateTestDatabase(pool);
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0060_proactivity')!;
    const columns = async () => (await pool.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE column_name LIKE 'proactivity_%'")).rows[0];
    expect((await pool.query('SELECT proactivity_enabled AS enabled, proactivity_level AS level, proactivity_email AS email, proactivity_calendar AS calendar FROM app_settings')).rows).toEqual([{ enabled: null, level: 5, email: false, calendar: false }]);
    expect(await columns()).toEqual({ n: 6 });
    const bot = (await pool.query<{ id: string }>("INSERT INTO bots (name, name_key, color, created_at, updated_at) VALUES ('Lia', 'lia', '#60A5FA', now(), now()) RETURNING id")).rows[0]!.id;
    await pool.query("INSERT INTO proactive_followups (bot_id, subject, due_at) VALUES ($1, 'consulta', now())", [bot]);
    await expect(pool.query('UPDATE app_settings SET proactivity_level = 0')).rejects.toThrow(/check constraint/); // o 0 da tela é a chave desligada
    await expect(pool.query("UPDATE proactive_followups SET status = 'done'")).rejects.toThrow(/check constraint/); // resolvido exige a hora
    await pool.query(migration.rollback);
    await pool.query(migration.rollback);
    expect(await columns()).toEqual({ n: 0 });
    expect((await pool.query("SELECT to_regclass('proactive_followups') AS followups, to_regclass('proactive_decisions') AS decisions, to_regclass('proactive_cursors') AS cursors")).rows).toEqual([{ followups: null, decisions: null, cursors: null }]);
    expect((await pool.query('SELECT count(*)::int AS n FROM bots')).rows).toEqual([{ n: 1 }]);
    await pool.query(migration.up);
    expect(await columns()).toEqual({ n: 6 });
  });

  it('0061 liga os agentes que já existem; o rollback deixa as etapas como acompanhamentos soltos, repete sem erro e reaplica', async () => {
    const pool = await freshPool();
    await migrateTestDatabase(pool);
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0061_proactive_topics')!;
    const bot = (await pool.query<{ id: string; proactive: boolean }>("INSERT INTO bots (name, name_key, color, created_at, updated_at) VALUES ('Lia', 'lia', '#60A5FA', now(), now()) RETURNING id, proactive")).rows[0]!;
    expect(bot.proactive).toBe(true);
    const topic = (await pool.query<{ id: string }>("INSERT INTO proactive_topics (bot_id, title, source) VALUES ($1, 'Viagem', 'conversation') RETURNING id", [bot.id])).rows[0]!.id;
    await pool.query("INSERT INTO proactive_followups (bot_id, topic_id, subject, due_at) VALUES ($1, $2, 'Mala', now())", [bot.id, topic]);
    await expect(pool.query("UPDATE proactive_topics SET event_state = 'creating'")).rejects.toThrow(/check constraint/); // compromisso exige horário e conta
    await pool.query(migration.rollback);
    await pool.query(migration.rollback);
    expect((await pool.query('SELECT subject, status FROM proactive_followups')).rows).toEqual([{ subject: 'Mala', status: 'pending' }]);
    expect((await pool.query("SELECT to_regclass('proactive_topics') AS topics")).rows).toEqual([{ topics: null }]);
    await pool.query(migration.up);
    await pool.query(migration.up);
    expect((await pool.query('SELECT proactive FROM bots')).rows).toEqual([{ proactive: true }]);
  });

  it('todas têm plano de rollback executável que devolve o banco ao vazio, e o up pode rodar de novo depois', async () => {
    const pool = await freshPool();
    await migrateTestDatabase(pool);
    for (const migration of [...MIGRATIONS].reverse()) {
      expect(migration.rollback.trim().length).toBeGreaterThan(0);
      // O rollback da 0046 devolve 128k ao global dos bots (o valor de antes dela, decisão 26 da spec da phase 11) e a guarda da 0033 trata qualquer global fora
      // do padrão original (32k) como escolha do dono e recusa. Este teste modela o dono que nunca escolheu nada, então volta o global ao padrão original antes da 0033.
      if (migration.id === '0033_context_preferences') await pool.query('UPDATE app_settings SET bot_context_window_tokens = 32768, general_chat_context_window_tokens = 32768');
      await pool.query(migration.rollback);
      await pool.query('DELETE FROM schema_migrations WHERE id = $1', [migration.id]);
    }
    expect(await userTables(pool)).toEqual(['schema_migrations']);
    expect(await migrateTestDatabase(pool)).toEqual(MIGRATIONS.map((m) => m.id));
  });

  it('toda chave estrangeira tem um índice que começa pela coluna dela (o PostgreSQL não o cria sozinho)', async () => {
    const pool = await freshPool();
    await migrateTestDatabase(pool);
    // Atende a FK um índice cuja primeira coluna é a da FK e que vale para qualquer linha não nula (o parcial `IS NOT NULL` serve:
    // a conferência da FK só procura valores não nulos). Índice parcial por outra condição não atende (ex.: só execuções ativas).
    const uncovered = await pool.query<{ tabela: string; coluna: string }>(
      `SELECT c.conrelid::regclass::text AS tabela, a.attname AS coluna
       FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
         AND NOT EXISTS (
           SELECT 1 FROM pg_index i
           WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
             AND (i.indpred IS NULL OR pg_get_expr(i.indpred, i.indrelid) = '(' || a.attname || ' IS NOT NULL)'))
       ORDER BY 1, 2`,
    );
    expect(uncovered.rows).toEqual([]);
  });

  it('o registro é ordenado e único, e SQL destrutivo só entra declarado e com pedido explícito do dono', async () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
    for (const migration of MIGRATIONS) {
      expect(migration.id).toMatch(/^\d{4}_[a-z0-9_]+$/);
      // Se o `up` parece destrutivo, a migration precisa se declarar destrutiva.
      if (DESTRUCTIVE_SQL_PATTERN.test(migration.up)) expect(migration.destructive).toBe(true);
    }

    const pool = await freshPool();
    await migrateTestDatabase(pool);
    const destructive: Migration = {
      id: '9999_remove_estado',
      description: 'remove app_state',
      up: 'DROP TABLE app_state;',
      rollback: 'CREATE TABLE app_state (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());',
      destructive: true,
    };
    const all = [...MIGRATIONS, destructive];

    // Sem o pedido explícito, bloqueia e não toca em nada.
    await expect(runMigrations(pool, { migrations: all })).rejects.toThrow(/destrutiva bloqueada/);
    expect(await userTables(pool)).toContain('app_state');
    // Com o pedido explícito, aplica.
    expect(await runMigrations(pool, { migrations: all, allowDestructive: true })).toEqual(['9999_remove_estado']);
    expect(await userTables(pool)).not.toContain('app_state');
  });
});
