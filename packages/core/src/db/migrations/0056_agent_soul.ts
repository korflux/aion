// Migration 0056: Alma do agente, nome perguntado no primeiro contato e a chave do aprendizado automático (plano "agentes com perfil", passo 1; SOUL-01, AGENT-01).
//
// O que muda:
// - `bot_souls`: a Alma de cada agente, UM texto (instruções e objetivo juntos), com versão atual, autor e data, no mesmo molde de `bot_memories` (0009). A Alma
//   nasce do que existia: as instruções do bot e, se houver objetivo, `## Objetivo` com o texto dele, separados por linha em branco. Alma não vazia nasce na
//   versão 1, gravada pelo dono, com a versão correspondente em `memory_versions`; vazia fica na versão 0, como a memória que nunca foi gravada.
// - `memory_versions.document` ('memory' ou 'soul'): o histórico das duas fica na mesma tabela, então versões, restauração, desfazer e retenção (MEM-01) servem às
//   duas sem código duplicado (`MemoryService`). O índice único por bot passa a incluir o documento; a memória global continua com `bot_id` nulo e só pode ser
//   'memory' (CHECK).
// - Limite: a Alma tem 10.000 caracteres na regra do core (`SOUL_MAX_CHARS`), mas o CHECK do banco aceita até 10.014, porque o pior caso do preenchimento é
//   8.000 de instruções + 2 da linha em branco + 12 de `## Objetivo\n` + 2.000 de objetivo, e a migração nunca corta texto. Uma Alma acima de 10.000 fica como
//   está; a próxima edição (do dono ou do agente) é recusada até caber. A memória continua com 8.000 no banco.
// - `bots.named_at`: quando o agente recebeu o nome no primeiro contato (AGENT-01). Os bots que já existem recebem a data de criação, para nunca perguntarem.
// - `app_settings.soul_autolearn` (A2 das telas): ligado por padrão; desligado, o agente só propõe mudanças na Alma.
//
// Aditiva: acrescenta tabela, colunas com padrão, um índice e CHECKs; o índice e o CHECK antigos são trocados pelos equivalentes que conhecem o documento.
// `bots.instructions`, `bot_objectives` e `objective_versions` ficam intactos (a remoção é a limpeza destrutiva, só a pedido do dono).
//
// Rollback: recusa (sem tocar em nada) se a Alma de algum agente já não é exatamente o que o preenchimento produziria das instruções e do objetivo atuais, se
// alguma Alma passou da versão 1 ou se já existe cartão `soul_updated` ou `agent_naming` na conversa: nesses casos o rollback perderia o que o dono ou o agente
// escreveram (a versão acima de 1 é conferida na Alma e no histórico). Fora disso, apaga as versões da Alma, `bot_souls`, `named_at` e `soul_autolearn` e
// devolve o índice e o CHECK antigos. Idempotente.
import type { Migration } from '../migrator';

/** O texto da Alma que o preenchimento produz, a partir de `b` (bots) e `o` (bot_objectives, junção à esquerda). Usado no `up` e na guarda do rollback. */
const SOUL_FROM_LEGACY = `b.instructions || CASE WHEN coalesce(o.content, '') = '' THEN ''
  ELSE (CASE WHEN b.instructions = '' THEN '' ELSE E'\\n\\n' END) || E'## Objetivo\\n' || o.content END`;

export const agentSoulMigration: Migration = {
  id: '0056_agent_soul',
  description: 'Alma do agente (instruções e objetivo num texto versionado), nome no primeiro contato e aprendizado automático',
  up: `
    ALTER TABLE memory_versions
      ADD COLUMN document text NOT NULL DEFAULT 'memory' CHECK (document IN ('memory', 'soul')),
      ADD CONSTRAINT memory_versions_global_is_memory CHECK (bot_id IS NOT NULL OR document = 'memory');
    ALTER TABLE memory_versions DROP CONSTRAINT memory_versions_content_check;
    ALTER TABLE memory_versions ADD CONSTRAINT memory_versions_content_size CHECK (char_length(content) <= CASE document WHEN 'soul' THEN 10014 ELSE 8000 END);
    DROP INDEX memory_versions_bot_version;
    CREATE UNIQUE INDEX memory_versions_bot_document_version ON memory_versions (bot_id, document, version) WHERE bot_id IS NOT NULL;

    CREATE TABLE bot_souls (
      bot_id uuid PRIMARY KEY REFERENCES bots (id) ON DELETE CASCADE,
      content text NOT NULL DEFAULT '' CHECK (char_length(content) <= 10014),
      version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
      updated_at timestamptz,
      updated_by text CHECK (updated_by IS NULL OR updated_by IN ('owner', 'bot')),
      created_at timestamptz NOT NULL
    );
    INSERT INTO bot_souls (bot_id, content, version, updated_at, updated_by, created_at)
    SELECT b.id, soul.content, CASE WHEN soul.content = '' THEN 0 ELSE 1 END,
           CASE WHEN soul.content = '' THEN NULL ELSE now() END, CASE WHEN soul.content = '' THEN NULL ELSE 'owner' END, now()
    FROM bots b LEFT JOIN bot_objectives o ON o.bot_id = b.id
    CROSS JOIN LATERAL (SELECT ${SOUL_FROM_LEGACY} AS content) soul;
    INSERT INTO memory_versions (bot_id, document, version, content, author, restored_from, added, removed, created_at)
    SELECT bot_id, 'soul', 1, content, 'owner', NULL, cardinality(string_to_array(content, E'\\n')), 0, updated_at FROM bot_souls WHERE version = 1;

    ALTER TABLE bots ADD COLUMN named_at timestamptz;
    UPDATE bots SET named_at = created_at;
    ALTER TABLE app_settings ADD COLUMN soul_autolearn boolean NOT NULL DEFAULT true;
  `,
  rollback: `
    DO $$ BEGIN
      IF to_regclass('public.bot_souls') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM bot_souls s JOIN bots b ON b.id = s.bot_id LEFT JOIN bot_objectives o ON o.bot_id = s.bot_id WHERE s.content <> (${SOUL_FROM_LEGACY}))
          OR EXISTS (SELECT 1 FROM bot_souls WHERE version > 1) OR EXISTS (SELECT 1 FROM memory_versions WHERE document = 'soul' AND version > 1) THEN
          RAISE EXCEPTION 'Preserve a Alma dos agentes: ela mudou depois da migração';
        END IF;
      END IF;
      IF EXISTS (SELECT 1 FROM messages WHERE kind = 'card' AND data->>'type' IN ('soul_updated', 'agent_naming')) THEN
        RAISE EXCEPTION 'Preserve os cartões da Alma e do nome no rollback de aplicação';
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'memory_versions' AND column_name = 'document') THEN
        EXECUTE 'DELETE FROM memory_versions WHERE document = ''soul''';
      END IF;
    END $$;
    DROP TABLE IF EXISTS bot_souls;
    DROP INDEX IF EXISTS memory_versions_bot_document_version;
    CREATE UNIQUE INDEX IF NOT EXISTS memory_versions_bot_version ON memory_versions (bot_id, version) WHERE bot_id IS NOT NULL;
    ALTER TABLE memory_versions
      DROP CONSTRAINT IF EXISTS memory_versions_content_size,
      DROP CONSTRAINT IF EXISTS memory_versions_global_is_memory,
      DROP CONSTRAINT IF EXISTS memory_versions_content_check,
      DROP COLUMN IF EXISTS document;
    ALTER TABLE memory_versions ADD CONSTRAINT memory_versions_content_check CHECK (char_length(content) <= 8000);
    ALTER TABLE bots DROP COLUMN IF EXISTS named_at;
    ALTER TABLE app_settings DROP COLUMN IF EXISTS soul_autolearn;
  `,
};
