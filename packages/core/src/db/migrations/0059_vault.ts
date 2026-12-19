// Migration 0059: cofre de senhas (plano `docs/plano-cofre.md`, aprovado pelo dono em 2026-12-17).
//
// O que muda:
// - `vault_keys`: linha única (`id = 1`) com os parâmetros e o sal do Argon2id, a chave do cofre (DEK) cifrada pela senha do cofre e cifrada pela chave de
//   recuperação, e o bloqueio global (falhas seguidas e bloqueado até). A linha única é o que decide a criação simultânea: a segunda recebe
//   `VAULT_ALREADY_SET_UP`. Nada aqui abre sem a senha do cofre ou a chave de recuperação; a DEK aberta só existe na memória da API.
// - `vault_items`: um item por linha. Em claro ficam só tipo, nome, endereço (e o host normalizado), rótulo, usuário mascarado, campos não secretos, nota de
//   força, vazamento, aceite, troca recorrente e regra do site: é o que a lista e o agente usam com o cofre trancado. O usuário completo vai cifrado com a
//   chave mestra (`username_sealed`) e a sua impressão (`username_key`, HMAC da chave mestra) acha duplicata sem abri-lo. Senha, nota e valores secretos vão
//   juntos em `secret_sealed`, cifrados pela DEK com o id do item na AAD; `password_fingerprint` é o HMAC da senha com uma subchave da DEK, para achar
//   reutilização sem guardar a senha. O aceite vale enquanto `accepted_fingerprint` for a impressão atual e o grupo de reutilização não crescer além de
//   `accepted_group_size`. `create_key` é a `Idempotency-Key` da criação. `created_by_bot_id` é só o registro de qual agente preparou o item, SEM chave
//   estrangeira: excluir o agente não pode apagar nem alterar a senha do dono, e a tela mostra "agente excluído" quando o id não existe mais.
// - `vault_item_versions`: até 10 senhas anteriores por item (o serviço apaga as mais antigas), cifradas pela DEK com o id da versão na AAD.
// - `app_settings`: os ajustes do cofre (trancar sozinho, esconder a senha revelada, apagar a cópia, conferir vazamentos), com os padrões dos catálogos.
//
// - `vault_bot_access` (passo 4, V12): os agentes que podem usar as ferramentas do cofre. Agente novo nasce sem linha (sem acesso); excluir o agente apaga a linha.
// - `vault_drafts` (passo 4): o formulário que o agente prepara (`vault_prepare`), SEM segredo: tipo, nome, endereço, usuário (cifrado pela chave mestra, como nos
//   itens) e a regra do gerador. Vence em 24 horas (`expires_at`); excluir o agente apaga os rascunhos dele. O dono abre pelo cartão `vault_draft` e salva pelo formulário.
//
// Aditiva: tabelas novas e colunas com padrão.
//
// Rollback: recusa se o cofre tiver item (apagar as tabelas perderia as senhas) ou se a conversa tiver cartão do cofre (`vault_item`, `vault_draft`, `vault_access_request`), que a versão
// anterior não sabe ler. Sem nenhum dos dois, apaga o cofre, os acessos, os rascunhos e os ajustes; um cofre sem item não guarda nada além da própria chave. Idempotente.
import type { Migration } from '../migrator';

export const vaultMigration: Migration = {
  id: '0059_vault',
  description: 'Cofre de senhas: chave do cofre, bloqueio global, itens, senhas anteriores, acesso por agente, rascunhos e ajustes',
  up: `
    CREATE TABLE IF NOT EXISTS vault_keys (
      id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      kdf jsonb NOT NULL,
      dek_by_password text NOT NULL CHECK (char_length(dek_by_password) <= 512),
      dek_by_recovery text NOT NULL CHECK (char_length(dek_by_recovery) <= 512),
      failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
      blocked_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      password_changed_at timestamptz NOT NULL DEFAULT now(),
      recovery_created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS vault_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kind text NOT NULL CHECK (kind IN ('login', 'password', 'pin', 'note')),
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
      url text CHECK (url IS NULL OR char_length(url) BETWEEN 1 AND 2048),
      host text CHECK (host IS NULL OR char_length(host) BETWEEN 1 AND 253),
      label text CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 40),
      username_masked text CHECK (username_masked IS NULL OR char_length(username_masked) <= 300),
      username_sealed text CHECK (username_sealed IS NULL OR char_length(username_sealed) <= 2048),
      username_key text CHECK (username_key IS NULL OR char_length(username_key) = 64),
      fields jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) <= 20),
      secret_sealed text NOT NULL CHECK (char_length(secret_sealed) <= 131072),
      password_fingerprint text CHECK (password_fingerprint IS NULL OR char_length(password_fingerprint) = 64),
      strength smallint CHECK (strength IS NULL OR strength BETWEEN 0 AND 4),
      breach_count integer CHECK (breach_count IS NULL OR breach_count >= 0),
      breach_checked_at timestamptz,
      breach_ack_at timestamptz,
      accepted_fingerprint text CHECK (accepted_fingerprint IS NULL OR char_length(accepted_fingerprint) = 64),
      accepted_group_size integer CHECK (accepted_group_size IS NULL OR accepted_group_size >= 1),
      accepted_auto boolean NOT NULL DEFAULT false,
      rotation_months smallint CHECK (rotation_months IS NULL OR rotation_months IN (3, 6, 12)),
      password_changed_at timestamptz,
      site_rule jsonb CHECK (site_rule IS NULL OR jsonb_typeof(site_rule) = 'object'),
      created_by text NOT NULL CHECK (created_by IN ('owner', 'bot')),
      created_by_bot_id uuid,
      create_key uuid UNIQUE,
      version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS vault_items_fingerprint_idx ON vault_items (password_fingerprint) WHERE password_fingerprint IS NOT NULL;
    CREATE TABLE IF NOT EXISTS vault_item_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      item_id uuid NOT NULL REFERENCES vault_items (id) ON DELETE CASCADE,
      secret_sealed text NOT NULL CHECK (char_length(secret_sealed) <= 2048),
      replaced_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS vault_item_versions_item_idx ON vault_item_versions (item_id, replaced_at DESC);
    CREATE TABLE IF NOT EXISTS vault_bot_access (
      bot_id uuid PRIMARY KEY REFERENCES bots (id) ON DELETE CASCADE,
      granted_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS vault_drafts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bot_id uuid NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('login', 'password', 'pin', 'note')),
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
      url text CHECK (url IS NULL OR char_length(url) BETWEEN 1 AND 2048),
      label text CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 40),
      username_sealed text CHECK (username_sealed IS NULL OR char_length(username_sealed) <= 2048),
      site_rule jsonb CHECK (site_rule IS NULL OR jsonb_typeof(site_rule) = 'object'),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS vault_drafts_bot_idx ON vault_drafts (bot_id);
    ALTER TABLE app_settings
      ADD COLUMN IF NOT EXISTS vault_lock_minutes smallint NOT NULL DEFAULT 5 CHECK (vault_lock_minutes IN (1, 5, 15)),
      ADD COLUMN IF NOT EXISTS vault_hide_seconds smallint NOT NULL DEFAULT 60 CHECK (vault_hide_seconds IN (30, 60, 120)),
      ADD COLUMN IF NOT EXISTS vault_clipboard_seconds smallint DEFAULT 30 CHECK (vault_clipboard_seconds IS NULL OR vault_clipboard_seconds IN (30, 60)),
      ADD COLUMN IF NOT EXISTS vault_breach_check boolean NOT NULL DEFAULT true;
  `,
  rollback: `
    DO $$ DECLARE has_items boolean; BEGIN
      IF to_regclass('vault_items') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM vault_items)' INTO has_items;
        IF has_items THEN
          RAISE EXCEPTION 'O cofre tem itens; exclua os itens pela tela antes do rollback';
        END IF;
      END IF;
      IF EXISTS (SELECT 1 FROM messages WHERE kind = 'card' AND data->>'type' IN ('vault_item', 'vault_draft', 'vault_access_request')) THEN
        RAISE EXCEPTION 'A conversa tem cartões do cofre, que a versão anterior não lê; o rollback não é seguro';
      END IF;
    END $$;
    DROP TABLE IF EXISTS vault_drafts;
    DROP TABLE IF EXISTS vault_bot_access;
    DROP TABLE IF EXISTS vault_item_versions;
    DROP TABLE IF EXISTS vault_items;
    DROP TABLE IF EXISTS vault_keys;
    ALTER TABLE app_settings
      DROP COLUMN IF EXISTS vault_lock_minutes,
      DROP COLUMN IF EXISTS vault_hide_seconds,
      DROP COLUMN IF EXISTS vault_clipboard_seconds,
      DROP COLUMN IF EXISTS vault_breach_check;
  `,
};
