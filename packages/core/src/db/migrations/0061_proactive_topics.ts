// Migration 0061: cuidar do assunto inteiro (plano `docs/plano-proatividade.md`, seção "Banco, aprovação e agenda", aprovada pelo dono em 2026-12-24).
//
// O que muda:
// - `bots.proactive`: a chave de proatividade de cada agente (P18), ligada por padrão. A chave geral de `app_settings` continua valendo por cima.
// - `proactive_topics`: um assunto que o agente acompanha do começo ao fim ("Viagem para Londrina") e o compromisso dele no Google Agenda. `event_state`: `creating` é
//   gravado ANTES da chamada, para uma queda no meio ser retomada relendo a agenda; `created` é o que o Aion criou, `existing` o que já estava lá (nunca apagado).
// - `proactive_followups.topic_id`: liga cada etapa ao assunto. Nulo nos acompanhamentos soltos de antes desta migration.
//
// Aditiva: tabela nova, uma coluna com padrão e uma nula.
//
// Rollback: remove só o que foi criado. As etapas viram acompanhamentos soltos, as chaves por agente se perdem e os compromissos criados continuam na agenda. Idempotente.
import type { Migration } from '../migrator';

export const proactiveTopicsMigration: Migration = {
  id: '0061_proactive_topics',
  description: 'Proatividade: chave por agente e assuntos com etapas e compromisso na agenda',
  up: `
    ALTER TABLE bots ADD COLUMN IF NOT EXISTS proactive boolean NOT NULL DEFAULT true;
    CREATE TABLE IF NOT EXISTS proactive_topics (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bot_id uuid NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      message_id bigint REFERENCES messages (id) ON DELETE SET NULL,
      title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
      source text NOT NULL CHECK (source IN ('conversation', 'email')),
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'cancelled')),
      starts_at timestamptz,
      ends_at timestamptz,
      event_state text NOT NULL DEFAULT 'none' CHECK (event_state IN ('none', 'creating', 'created', 'existing', 'failed', 'removed')),
      event_account_id text CHECK (event_account_id IS NULL OR char_length(event_account_id) BETWEEN 1 AND 128),
      event_id text CHECK (event_id IS NULL OR char_length(event_id) BETWEEN 1 AND 1024),
      created_at timestamptz NOT NULL DEFAULT now(),
      resolved_at timestamptz,
      CHECK ((status = 'active') = (resolved_at IS NULL)),
      CHECK ((starts_at IS NULL) = (ends_at IS NULL)),
      CHECK (ends_at IS NULL OR ends_at > starts_at),
      CHECK (event_state = 'none' OR (starts_at IS NOT NULL AND event_account_id IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS proactive_topics_bot_idx ON proactive_topics (bot_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS proactive_topics_message_idx ON proactive_topics (message_id) WHERE message_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS proactive_topics_creating_idx ON proactive_topics (created_at) WHERE event_state = 'creating';
    ALTER TABLE proactive_followups ADD COLUMN IF NOT EXISTS topic_id uuid REFERENCES proactive_topics (id) ON DELETE CASCADE;
    CREATE INDEX IF NOT EXISTS proactive_followups_topic_idx ON proactive_followups (topic_id) WHERE topic_id IS NOT NULL;
  `,
  rollback: `
    ALTER TABLE IF EXISTS proactive_followups DROP COLUMN IF EXISTS topic_id;
    DROP TABLE IF EXISTS proactive_topics;
    ALTER TABLE bots DROP COLUMN IF EXISTS proactive;
  `,
};
