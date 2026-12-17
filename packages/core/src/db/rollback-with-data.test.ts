// Prova dos planos de rollback das migrations mais recentes (0053, 0054 e 0055: entregas de push, "Mostrar conteúdo" e ids provedor/modelo) com o
// banco CHEIO (R22): o teste do migrator só roda os rollbacks num banco vazio, e estes mexem em dados. O rollback precisa terminar sem violar nenhuma
// chave estrangeira e deixar intacto o que não é da migration.
//
// Só as migrations recentes têm essa prova: produção já aplicou todas as anteriores, com outras por cima, e voltar uma delas exigiria desfazer todas as
// posteriores antes. As provas com dados das migrations 0010 a 0032 saíram em 2026-12-13 (otimização dos testes); o plano de rollback de TODAS continua
// executável pelo teste do migrator. Migration nova com rollback que mexe em dados entra aqui, e a mais antiga sai quando deixar de ser a que se reverteria.
import { describe, expect, it } from 'vitest';
import { PushService } from '../push/service';
import { ORIGIN, createRunsWorld } from '../runs/test-support';
import { MIGRATIONS } from './migrations';

describe('rollback da 0053 com entregas, registros do aparelho e motivos de descarte novos', () => {
  it('apaga só as tabelas novas, devolve cada código novo ao estado anterior, restaura o CHECK antigo e roda de novo (A14)', async () => {
    const data = await createRunsWorld();
    try {
      data.engine.start();
      const bot = await data.createBot({ name: 'Bot da 0053' });
      await data.waitForStatus(await data.send(bot, 'conversa que sobrevive'), 'completed');
      await data.engine.stop();
      const count = async (sql: string): Promise<number> => Number((await data.pool.query<{ total: string }>(sql)).rows[0]?.total);
      const seed = async (status: string, reason: string | null, botId: string | null = bot.id): Promise<string> =>
        (
          await data.pool.query<{ id: string }>(
            "INSERT INTO push_events (kind, bot_id, status, drop_reason, created_at, finished_at) VALUES ('run_completed', $1, $2, $3, now(), now()) RETURNING id::text AS id",
            [botId, status, reason],
          )
        ).rows[0]!.id;
      const events = {
        noDevice: await seed('dropped', 'no_device'),
        noDestination: await seed('dropped', 'no_destination', null),
        noAccount: await seed('dropped', 'no_fcm_account'),
        exhausted: await seed('dropped', 'attempts_exhausted'),
        presence: await seed('dropped', 'presence'),
        sent: await seed('sent', null),
      };
      const device = '3f0c1a52-8f7e-4d0e-9c1e-6a2b8d4e7f10';
      await data.pool.query("INSERT INTO push_deliveries (event_id, device_id, attempt, http_status, outcome, created_at) VALUES ($1, $2, 1, 404, 'rejected_token', now())", [events.sent, device]);
      await data.pool.query("INSERT INTO push_receipts (event_id, device_id, state, reason, created_at) VALUES ($1, $2, 'suppressed', 'invalid', now())", [events.sent, device]);
      const messages = await count('SELECT count(*) AS total FROM messages');
      const stateOf = async () =>
        Object.fromEntries(
          (await data.pool.query<{ id: string; status: string; drop_reason: string | null }>('SELECT id::text AS id, status, drop_reason FROM push_events WHERE id = ANY($1::bigint[])', [Object.values(events)])).rows.map((row) => [row.id, [row.status, row.drop_reason]]),
        );

      const migration = MIGRATIONS.find((candidate) => candidate.id === '0053_push_delivery')!;
      expect(migration.destructive).toBeFalsy(); // aditiva: roda no deploy sem o pedido do dono
      await data.pool.query(migration.rollback);
      expect(await count("SELECT count(*) AS total FROM pg_tables WHERE tablename IN ('push_deliveries', 'push_receipts')")).toBe(0);
      expect(await stateOf()).toEqual({
        [events.noDevice]: ['sent', null], // como o código anterior gravava
        [events.noDestination]: ['sent', null],
        [events.noAccount]: ['dropped', null],
        [events.exhausted]: ['dropped', null],
        [events.presence]: ['dropped', 'presence'], // código antigo intacto
        [events.sent]: ['sent', null],
      });
      expect(await count('SELECT count(*) AS total FROM messages')).toBe(messages);
      expect((await data.pool.query('SELECT name FROM bots WHERE id = $1', [bot.id])).rows).toEqual([{ name: 'Bot da 0053' }]);
      // O CHECK da 0022 voltou: o código novo é recusado, os seis antigos seguem aceitos.
      await expect(seed('dropped', 'no_device')).rejects.toThrow(/push_events_check/);
      await seed('dropped', 'muted');

      await data.pool.query(migration.rollback); // idempotente
      await data.pool.query(migration.up);
      await seed('dropped', 'attempts_exhausted'); // o CHECK novo aceita de novo
      expect(await count('SELECT count(*) AS total FROM push_deliveries') + (await count('SELECT count(*) AS total FROM push_receipts'))).toBe(0); // as tabelas voltam vazias
    } finally {
      await data.cleanup();
    }
  });
});

// A 0054 (phase 16, passo 4; A14) com os dois interruptores já desligados e as demais preferências preenchidas: o rollback remove SÓ as duas colunas novas de `app_settings`,
// preserva idioma, fuso, nome do dono, a pesquisa na web, os dispositivos, os eventos, as entregas e os registros do aparelho da 0053, é idempotente e o `up` roda de novo
// com os dois ligados (o padrão).
describe('rollback da 0054 com os interruptores "Mostrar conteúdo" desligados', () => {
  it('remove só as duas colunas novas, preserva o resto de app_settings e do push, e o up volta com os dois ligados (A14)', async () => {
    const data = await createRunsWorld();
    try {
      const push = new PushService({ pool: data.pool, config: { enabled: false } });
      await push.registerDevice('device-0054', ORIGIN);
      const bot = await data.createBot({ name: 'Bot da 0054' });
      const event = (await data.pool.query<{ id: string }>("INSERT INTO push_events (kind, bot_id, status, created_at, finished_at) VALUES ('run_completed', $1, 'sent', now(), now()) RETURNING id::text AS id", [bot.id])).rows[0]!.id;
      await data.pool.query("INSERT INTO push_deliveries (event_id, device_id, attempt, http_status, outcome, created_at) VALUES ($1, '3f0c1a52-8f7e-4d0e-9c1e-6a2b8d4e7f10', 1, 200, 'accepted', now())", [event]);
      await push.setContent(false, ORIGIN);
      await data.pool.query('UPDATE app_settings SET push_content_general_chat = false'); // a chave do antigo Chat geral: nada mais a grava
      await data.pool.query("UPDATE app_settings SET owner_name = 'Dono da 0054', web_search_enabled = false");
      const columns = async (): Promise<string[]> =>
        (await data.pool.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name LIKE 'push_content_%' ORDER BY column_name")).rows.map((row) => row.column_name);
      expect(await columns()).toEqual(['push_content_bots', 'push_content_general_chat']);
      const others = async () => (await data.pool.query('SELECT owner_name, web_search_enabled, language, time_zone FROM app_settings')).rows;
      const before = await others();
      const count = async (sql: string): Promise<number> => Number((await data.pool.query<{ total: string }>(sql)).rows[0]?.total);
      const counts = async () => [await count('SELECT count(*) AS total FROM push_devices'), await count('SELECT count(*) AS total FROM push_events'), await count('SELECT count(*) AS total FROM push_deliveries'), await count('SELECT count(*) AS total FROM bots')];
      const countsBefore = await counts();

      const migration = MIGRATIONS.find((candidate) => candidate.id === '0054_push_content')!;
      expect(migration.destructive).toBeFalsy(); // aditiva: roda no deploy sem o pedido do dono
      await data.pool.query(migration.rollback);
      expect(await columns()).toEqual([]);
      expect(await others()).toEqual(before);
      expect(await counts()).toEqual(countsBefore);
      expect(await count("SELECT count(*) AS total FROM pg_tables WHERE tablename IN ('push_deliveries', 'push_receipts')")).toBe(2); // as tabelas da 0053 ficam

      await data.pool.query(migration.rollback); // idempotente
      await data.pool.query(migration.up);
      expect(await push.contentSettings()).toEqual({ enabled: true });
      expect((await data.pool.query('SELECT push_content_general_chat FROM app_settings')).rows).toEqual([{ push_content_general_chat: true }]);
      expect(await others()).toEqual(before);
    } finally {
      await data.cleanup();
    }
  });
});

// A 0055 (phase 17, passo 2; A12 e A13) sobre dados reais do motor: um bot com conversa concluída (execução, uso de modelo, mensagens), o Chat geral com modelo padrão, o modelo do
// resumo, uma recusa de resumo, perfis de modelo, o cartão `model_without_tools` e as duas chaves. O `up` roda de novo sobre esse banco (idempotente) para o prefixar, como o deploy faria
// com os dados de produção. Sem `anthropic/` gravado e sem a chave `anthropic` (que o dono remove antes), o rollback devolve os ids aos de antes (A12); com `anthropic/` em QUALQUER das 9 colunas, OU com a
// chave `anthropic` ainda gravada, ele recusa antes de alterar linha (A13) e o estado fica byte a byte o mesmo (a decisão do dono: o rollback recusa em vez de perder dado).
describe('rollback da 0055 com ids provedor/modelo gravados', () => {
  /** As 9 colunas do id e o SQL que lê o que está gravado em cada uma: a foto é comparada por igualdade. */
  const SNAPSHOTS = {
    bots: 'SELECT model FROM bots ORDER BY name',
    general_chat_settings: 'SELECT model FROM general_chat_settings',
    conversations: 'SELECT preferred_model FROM conversations ORDER BY id',
    app_settings: 'SELECT summary_model FROM app_settings',
    context_summary_refusals: 'SELECT model FROM context_summary_refusals ORDER BY impression',
    model_profiles: 'SELECT model_id FROM model_profiles ORDER BY model_id',
    model_call_usage: 'SELECT model FROM model_call_usage ORDER BY id',
    runs: 'SELECT last_model FROM runs ORDER BY id',
    card: "SELECT data->>'model' AS model FROM messages WHERE kind = 'card' AND data->>'type' = 'model_without_tools'",
  } as const;
  /** Um UPDATE que grava `anthropic/...` numa linha de cada alvo. */
  const WRITE_ANTHROPIC: Record<keyof typeof SNAPSHOTS, string> = {
    bots: "UPDATE bots SET model = 'anthropic/claude-haiku-5-5' WHERE name = 'Bot da 0055'",
    general_chat_settings: "UPDATE general_chat_settings SET model = 'anthropic/claude-haiku-5-5'",
    conversations: "UPDATE conversations SET preferred_model = 'anthropic/claude-haiku-5-5' WHERE id = (SELECT id FROM conversations ORDER BY id LIMIT 1)",
    app_settings: "UPDATE app_settings SET summary_model = 'anthropic/claude-haiku-5-5'",
    context_summary_refusals: "UPDATE context_summary_refusals SET model = 'anthropic/claude-haiku-5-5'",
    model_profiles: "UPDATE model_profiles SET model_id = 'anthropic/claude-haiku-5-5' WHERE model_id = 'opencode/claude-haiku-5-5'",
    model_call_usage: "UPDATE model_call_usage SET model = 'anthropic/claude-haiku-5-5' WHERE id = (SELECT id FROM model_call_usage ORDER BY id LIMIT 1)",
    runs: "UPDATE runs SET last_model = 'anthropic/claude-haiku-5-5' WHERE id = (SELECT id FROM runs ORDER BY id LIMIT 1)",
    card: "UPDATE messages SET data = jsonb_set(data, '{model}', '\"anthropic/claude-haiku-5-5\"') WHERE kind = 'card' AND data->>'type' = 'model_without_tools'",
  };

  /** Banco com dados do motor, já com os ids `opencode/...` (o `up` repetido prefixa o que o motor gravou sem prefixo, que é o estado de antes do código novo). */
  async function seeded() {
    const data = await createRunsWorld();
    const migration = MIGRATIONS.find((candidate) => candidate.id === '0055_provider_model_ids')!;
    data.engine.start();
    const bot = await data.createBot({ name: 'Bot da 0055' });
    await data.waitForStatus(await data.send(bot, 'conversa que sobrevive'), 'completed');
    await data.engine.stop();
    const conversation = (await data.pool.query<{ id: string }>('SELECT id FROM conversations WHERE bot_id = $1', [bot.id])).rows[0]!.id;
    const run = (await data.pool.query<{ id: string }>('SELECT id FROM runs WHERE conversation_id = $1 ORDER BY id LIMIT 1', [conversation])).rows[0]!.id;
    await data.pool.query("UPDATE bots SET model = 'deepseek-v4.1-flash' WHERE id = $1", [bot.id]);
    await data.pool.query("INSERT INTO general_chat_settings (model, updated_at) VALUES ('claude-haiku-5-5', now()) ON CONFLICT (singleton) DO UPDATE SET model = excluded.model");
    await data.pool.query("UPDATE app_settings SET summary_model = 'mimo-v2.6-pro'");
    await data.pool.query("UPDATE conversations SET preferred_model = 'deepseek-v4.1-flash' WHERE id = $1", [conversation]);
    await data.pool.query("INSERT INTO context_summary_refusals (conversation_id, impression, model, outcome, created_at) VALUES ($1, 'impressao-0055', 'deepseek-v4.1-flash', 'empty', now())", [conversation]);
    await data.pool.query("INSERT INTO model_profiles (model_id, created_at, updated_at) VALUES ('deepseek-v4.1-flash', now(), now()), ('claude-haiku-5-5', now(), now()) ON CONFLICT DO NOTHING");
    await data.pool.query("INSERT INTO messages (conversation_id, run_id, role, kind, status, content, data, created_at) VALUES ($1, $2, 'system', 'card', 'done', '', '{\"type\":\"model_without_tools\",\"model\":\"mimo-v2.6-pro\"}', now())", [conversation, run]);
    await data.pool.query("UPDATE runs SET last_model = 'deepseek-v4.1-flash' WHERE id = $1", [run]);
    await data.pool.query("INSERT INTO credentials (kind, secret_sealed, masked, created_at, updated_at) VALUES ('provider', 'v1.a.b.c', 'abcd', now(), now()) ON CONFLICT (kind) DO NOTHING");
    await data.pool.query(migration.up);
    await data.pool.query("INSERT INTO credentials (kind, secret_sealed, masked, created_at, updated_at) VALUES ('anthropic', 'v1.x.y.z', 'wxyz', now(), now())");
    const snapshot = async () => Object.fromEntries(await Promise.all(Object.entries(SNAPSHOTS).map(async ([key, sql]) => [key, (await data.pool.query(sql)).rows])));
    const other = async () => ({
      messages: Number((await data.pool.query<{ total: string }>('SELECT count(*) AS total FROM messages')).rows[0]!.total),
      credentials: (await data.pool.query('SELECT kind FROM credentials ORDER BY kind')).rows,
      bots: (await data.pool.query('SELECT name FROM bots ORDER BY name')).rows,
    });
    return { data, migration, snapshot, other };
  }

  it('A12: sem anthropic/ gravado e sem a chave anthropic, o rollback devolve os ids aos de antes, remove só as colunas novas, preserva o resto e o up roda de novo', async () => {
    const { data, migration, snapshot, other } = await seeded();
    try {
      const prefixed = await snapshot();
      for (const [key, rows] of Object.entries(prefixed)) for (const row of rows as Record<string, unknown>[]) for (const value of Object.values(row)) expect(String(value), key).toMatch(/^opencode\//);
      const preserved = await other();
      expect(preserved.credentials).toEqual([{ kind: 'anthropic' }, { kind: 'provider' }]);
      // O dono remove a chave da Anthropic antes (com ela gravada o rollback recusa, ver A13).
      await data.pool.query("DELETE FROM credentials WHERE kind = 'anthropic'");
      const withoutKey = await other();

      await data.pool.query(migration.rollback);
      await data.pool.query(migration.rollback); // idempotente
      const restored = await snapshot();
      for (const [key, rows] of Object.entries(restored)) for (const row of rows as Record<string, unknown>[]) for (const value of Object.values(row)) expect(String(value), key).not.toContain('/');
      // Os ids voltam aos exatos de antes (tabela da spec) e nada é apagado: a chave do provedor, o bot e todas as mensagens ficam.
      expect(restored.bots).toEqual([{ model: 'deepseek-v4.1-flash' }]);
      expect(restored.general_chat_settings).toEqual([{ model: 'claude-haiku-5-5' }]);
      expect(restored.app_settings).toEqual([{ summary_model: 'mimo-v2.6-pro' }]);
      expect(restored.card).toEqual([{ model: 'mimo-v2.6-pro' }]);
      expect(restored.model_profiles).toEqual([{ model_id: 'claude-haiku-5-5' }, { model_id: 'deepseek-v4.1-flash' }, { model_id: 'glm-5.1' }]); // glm-5.1 é o perfil que o motor de teste cria
      expect(await other()).toEqual(withoutKey); // a chave do provedor, o bot e todas as mensagens ficam
      expect(withoutKey.credentials).toEqual([{ kind: 'provider' }]);
      expect((await data.pool.query("SELECT column_name FROM information_schema.columns WHERE (table_name = 'model_profiles' AND column_name = 'hidden_at') OR (table_name = 'credentials' AND column_name = 'credits_exhausted_at')")).rowCount).toBe(0);
      await expect(data.pool.query("INSERT INTO credentials (kind, secret_sealed, masked, created_at, updated_at) VALUES ('anthropic', 'v1.x.y.z', 'wxyz', now(), now())")).rejects.toMatchObject({ code: '23514' });
      await expect(data.pool.query('INSERT INTO model_profiles (model_id, created_at, updated_at) VALUES ($1, now(), now())', ['m'.repeat(201)])).rejects.toMatchObject({ code: '23514' });

      await data.pool.query(migration.up); // o up roda de novo e prefixa outra vez
      expect(await snapshot()).toEqual(prefixed);
    } finally {
      await data.cleanup();
    }
  });

  it.each(Object.keys(SNAPSHOTS) as (keyof typeof SNAPSHOTS)[])('A13: com anthropic/ gravado em %s, o rollback recusa antes de alterar linha e o estado fica igual', async (target) => {
    const { data, migration, snapshot, other } = await seeded();
    try {
      // Sem a chave anthropic gravada, para provar que SÓ este id já basta para recusar.
      await data.pool.query("DELETE FROM credentials WHERE kind = 'anthropic'");
      await data.pool.query(WRITE_ANTHROPIC[target]);
      const before = await snapshot();
      expect(JSON.stringify(before[target])).toContain('anthropic/claude-haiku-5-5');
      const preserved = await other();

      await expect(data.pool.query(migration.rollback)).rejects.toThrow(/Rollback da 0055 recusado/);
      expect(await snapshot()).toEqual(before);
      expect(await other()).toEqual(preserved); // nada foi alterado
      // Os CHECKs seguem em 209: o rollback não chegou a trocá-los.
      expect((await data.pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'bots_model_check'")).rows[0]!.def).toContain('209');
    } finally {
      await data.cleanup();
    }
  });

  it('A13: com a chave anthropic gravada e nenhum id anthropic/, o rollback também recusa antes de alterar linha, preserva a chave cifrada e só roda depois de o dono a remover', async () => {
    const { data, migration, snapshot, other } = await seeded();
    try {
      const before = await snapshot();
      for (const [key, rows] of Object.entries(before)) for (const row of rows as Record<string, unknown>[]) for (const value of Object.values(row)) expect(String(value), key).not.toContain('anthropic/');
      const sealed = (await data.pool.query<{ secret_sealed: string; masked: string }>("SELECT secret_sealed, masked FROM credentials WHERE kind = 'anthropic'")).rows;
      expect(sealed).toEqual([{ secret_sealed: 'v1.x.y.z', masked: 'wxyz' }]);
      const preserved = await other();

      await expect(data.pool.query(migration.rollback)).rejects.toThrow(/Rollback da 0055 recusado.*chave da Anthropic/);
      await expect(data.pool.query(migration.rollback)).rejects.toThrow(/Rollback da 0055 recusado/); // repetir também recusa
      expect(await snapshot()).toEqual(before);
      expect(await other()).toEqual(preserved);
      expect((await data.pool.query<{ secret_sealed: string; masked: string }>("SELECT secret_sealed, masked FROM credentials WHERE kind = 'anthropic'")).rows).toEqual(sealed);
      expect((await data.pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'credentials_kind_check'")).rows[0]!.def).toContain('anthropic');

      // Removida a chave pelo dono, o rollback segue.
      await data.pool.query("DELETE FROM credentials WHERE kind = 'anthropic'");
      await data.pool.query(migration.rollback);
      expect((await data.pool.query("SELECT 1 FROM credentials WHERE kind = 'provider'")).rowCount).toBe(1);
      expect((await snapshot()).bots).toEqual([{ model: 'deepseek-v4.1-flash' }]);
    } finally {
      await data.cleanup();
    }
  });
});
