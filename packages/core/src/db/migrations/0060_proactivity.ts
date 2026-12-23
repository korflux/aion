// Migration 0060: base da proatividade (plano `docs/plano-proatividade.md`, seção "Banco e aprovação", aprovada pelo dono em 2026-12-22).
//
// O que muda:
// - `app_settings`: a escolha do dono (`proactivity_enabled` NULO até ele responder à pergunta; nulo vale como desligado), o nível de 1 a 10 (o 0 da tela é a chave
//   desligada, e o nível guardado é para onde ela volta ao religar), o silêncio na hora do fuso do dono e as fontes e-mail e agenda, desligadas.
// - `proactive_followups`: o acompanhamento que o agente anota na conversa ("consulta, quinta") e quando voltar a ele. Só a mensagem que o gerou é referenciada.
// - `proactive_decisions`: cada vez que o agente avaliou se devia falar. `pending` é a reserva feita antes de chamar o modelo (`reserved_usd` é o pior caso);
//   `local_day` é o dia no fuso do dono, a chave da contagem de mensagens e do teto de gasto. O motivo e a origem são textos curtos só para a tela do dono.
// - `proactive_cursors`: até onde cada agente já olhou em cada conta de e-mail ou agenda, para a mesma novidade não ser avaliada duas vezes.
// As três tabelas saem com o agente (CASCADE). Tokens e custo da decisão ficam aqui porque `model_call_usage` exige uma execução.
//
// Aditiva: tabelas novas e colunas com padrão ou nulas.
//
// Rollback: remove só o que foi criado. Perde a escolha, os acompanhamentos e o histórico de decisões; as mensagens já enviadas ficam na conversa. Idempotente.
import type { Migration } from '../migrator';

export const proactivityMigration: Migration = {
  id: '0060_proactivity',
  description: 'Proatividade: escolha, nível, silêncio e fontes do dono, acompanhamentos, decisões e cursores por agente',
  up: `
    ALTER TABLE app_settings
      ADD COLUMN IF NOT EXISTS proactivity_enabled boolean,
      ADD COLUMN IF NOT EXISTS proactivity_level smallint NOT NULL DEFAULT 5 CHECK (proactivity_level BETWEEN 1 AND 10),
      ADD COLUMN IF NOT EXISTS proactivity_quiet_from time NOT NULL DEFAULT '22:00',
      ADD COLUMN IF NOT EXISTS proactivity_quiet_to time NOT NULL DEFAULT '08:00',
      ADD COLUMN IF NOT EXISTS proactivity_email boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS proactivity_calendar boolean NOT NULL DEFAULT false;
    CREATE TABLE IF NOT EXISTS proactive_followups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bot_id uuid NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      message_id bigint REFERENCES messages (id) ON DELETE SET NULL,
      subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
      due_at timestamptz NOT NULL,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'cancelled', 'expired')),
      created_at timestamptz NOT NULL DEFAULT now(),
      resolved_at timestamptz,
      CHECK ((status = 'pending') = (resolved_at IS NULL))
    );
    CREATE INDEX IF NOT EXISTS proactive_followups_due_idx ON proactive_followups (due_at) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS proactive_followups_bot_idx ON proactive_followups (bot_id);
    CREATE INDEX IF NOT EXISTS proactive_followups_message_idx ON proactive_followups (message_id) WHERE message_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS proactive_decisions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bot_id uuid NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      followup_id uuid REFERENCES proactive_followups (id) ON DELETE SET NULL,
      message_id bigint REFERENCES messages (id) ON DELETE SET NULL,
      source text NOT NULL CHECK (source IN ('followup', 'look')),
      outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'silent', 'spoke', 'failed')),
      reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 200),
      origin text CHECK (origin IS NULL OR char_length(origin) BETWEEN 1 AND 120),
      local_day date NOT NULL,
      model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 209),
      input_tokens bigint CHECK (input_tokens IS NULL OR input_tokens >= 0),
      cached_tokens bigint CHECK (cached_tokens IS NULL OR cached_tokens >= 0),
      output_tokens bigint CHECK (output_tokens IS NULL OR output_tokens >= 0),
      reserved_usd numeric(12, 8) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
      cost_usd numeric(12, 8) CHECK (cost_usd IS NULL OR cost_usd >= 0),
      searched boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      CHECK ((outcome = 'pending') = (finished_at IS NULL))
    );
    CREATE INDEX IF NOT EXISTS proactive_decisions_day_idx ON proactive_decisions (local_day);
    CREATE INDEX IF NOT EXISTS proactive_decisions_bot_idx ON proactive_decisions (bot_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS proactive_decisions_followup_idx ON proactive_decisions (followup_id) WHERE followup_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS proactive_decisions_message_idx ON proactive_decisions (message_id) WHERE message_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS proactive_cursors (
      bot_id uuid NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      source text NOT NULL CHECK (source IN ('email', 'calendar')),
      account_id text NOT NULL CHECK (char_length(account_id) BETWEEN 1 AND 128),
      position text NOT NULL CHECK (char_length(position) <= 256),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (bot_id, source, account_id)
    );
  `,
  rollback: `
    DROP TABLE IF EXISTS proactive_cursors;
    DROP TABLE IF EXISTS proactive_decisions;
    DROP TABLE IF EXISTS proactive_followups;
    ALTER TABLE app_settings
      DROP COLUMN IF EXISTS proactivity_enabled,
      DROP COLUMN IF EXISTS proactivity_level,
      DROP COLUMN IF EXISTS proactivity_quiet_from,
      DROP COLUMN IF EXISTS proactivity_quiet_to,
      DROP COLUMN IF EXISTS proactivity_email,
      DROP COLUMN IF EXISTS proactivity_calendar;
  `,
};
