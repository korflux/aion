// Migration 0057: arquivo guardado direto na Biblioteca do agente (plano "agentes com perfil", passo 1; A12 das telas).
//
// O que muda: `attachments.kept_at`. Hoje um anexo que não chega a uma mensagem vence em 24 horas (limpeza dos pendentes); o arquivo enviado direto para a
// Biblioteca recebe `kept_at` e sai dessa limpeza. Continua ligado à conversa do agente, então exclusão, cota (`AION_ATTACHMENTS_MAX_TOTAL_MB`) e proveniência
// (PROV-01) não mudam.
//
// Aditiva: uma coluna anulável, sem preenchimento.
//
// Rollback: recusa se algum arquivo já foi guardado (sem `kept_at`, a limpeza dos pendentes o apagaria em 24 horas). Fora disso, remove a coluna. Idempotente.
import type { Migration } from '../migrator';

export const libraryKeptFilesMigration: Migration = {
  id: '0057_library_kept_files',
  description: 'Arquivos guardados direto na Biblioteca do agente, fora da limpeza dos anexos pendentes',
  up: `ALTER TABLE attachments ADD COLUMN IF NOT EXISTS kept_at timestamptz;`,
  rollback: `
    DO $$ DECLARE kept boolean; BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attachments' AND column_name = 'kept_at') THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM attachments WHERE kept_at IS NOT NULL)' INTO kept;
        IF kept THEN
          RAISE EXCEPTION 'Preserve os arquivos guardados na Biblioteca no rollback de aplicação';
        END IF;
      END IF;
    END $$;
    ALTER TABLE attachments DROP COLUMN IF EXISTS kept_at;
  `,
};
