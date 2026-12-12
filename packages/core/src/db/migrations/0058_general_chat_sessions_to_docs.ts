// Migration 0058: as sessões SALVAS do Chat geral viram docs sem agente (plano "agentes com perfil", passo 8; decisão C2).
//
// O que faz: o Chat geral saiu do produto. Cada conversa sem bot (`bot_id IS NULL`) marcada como salva vira um doc do dono, sem associação a agente, com
//   - título: o da sessão (até 80 caracteres; sem título, "Chat geral"), e " (parte N)" a partir da segunda parte;
//   - texto: o CAMINHO ATIVO da sessão em Markdown, uma mensagem por parágrafo, `**Você:**` para o dono (a mensagem que abre a rodada e os complementos) e
//     `**Aion:**` para as respostas. Atividades de ferramenta, cartões e mensagens descartadas ficam de fora. O caminho é a mesma descida que
//     `conversation/path.ts` fazia (removido no mesmo passo): da raiz à ponta, em cada nível a versão em vigor (`version_seq` mais alto, depois o id mais alto);
//   - autor `owner`, versão 1 com a linha imutável em `doc_versions`.
// Limites dos docs (DOC-02): texto até 100.000 caracteres por doc, quebrado entre mensagens (uma mensagem sozinha maior que o limite é cortada no limite); e no
// máximo 100 docs. Se as partes não cabem nas vagas que sobram, a migration PARA com erro e não grava nada (transação do migrador): o dono libera vagas e sobe de novo.
// Sessões salvas sem nenhuma mensagem no caminho não geram doc. As sessões, mensagens e anexos NÃO são apagados: a limpeza é a migration destrutiva C4, só a pedido.
//
// Marca: cada doc criado ganha um recibo em `doc_mutation_receipts` com o ator próprio `migration:0058` (nenhum caminho do app lê esse ator) e só metadados no
// resultado (id da sessão e número da parte, nunca título nem texto, como os demais recibos). A marca deixa o `up` repetível (sessão já convertida é pulada) e diz
// ao rollback o que é dele.
//
// Aditiva: só insere linhas em `docs`, `doc_versions` e `doc_mutation_receipts`; nenhuma tabela ou coluna muda.
//
// Rollback: apaga os docs que esta migration criou e os recibos dela. Recusa se o dono já mexeu em algum deles (versão acima de 1 ou associado a um agente),
// para não perder o trabalho dele; o conteúdo original continua nas sessões até a C4. Idempotente.
import type { Migration } from '../migrator';

export const generalChatSessionsToDocsMigration: Migration = {
  id: '0058_general_chat_sessions_to_docs',
  description: 'Sessões salvas do Chat geral viram docs sem agente (o Chat geral saiu do produto)',
  up: `
    DO $$
    DECLARE
      session record;
      msg record;
      piece text;
      sep text;
      room integer;
      part_text text;
      part_no integer;
      needed integer;
      existing integer;
      limit_chars constant integer := 100000;
      limit_docs constant integer := 100;
    BEGIN
      CREATE TEMP TABLE general_chat_doc_parts (conversation_id uuid, part integer, title text, content text, created_at timestamptz) ON COMMIT DROP;

      FOR session IN
        SELECT c.id, coalesce(nullif(btrim(c.title), ''), 'Chat geral') AS title, c.created_at
        FROM conversations c
        WHERE c.bot_id IS NULL AND c.saved
          AND NOT EXISTS (SELECT 1 FROM doc_mutation_receipts r WHERE r.actor = 'migration:0058' AND r.result->>'conversationId' = c.id::text)
        ORDER BY c.created_at, c.id
      LOOP
        part_text := '';
        part_no := 1;
        FOR msg IN
          WITH RECURSIVE path AS (
            SELECT 1 AS depth, root.id AS message_id,
              (SELECT r.id FROM runs r WHERE r.trigger_message_id = root.id ORDER BY r.version_seq DESC NULLS LAST, r.id DESC LIMIT 1) AS run_id
            FROM (SELECT m.id FROM messages m
                  WHERE m.conversation_id = session.id AND m.opens_round AND m.parent_run_id IS NULL AND m.status <> 'discarded'
                  ORDER BY m.version_seq DESC NULLS LAST, m.id DESC LIMIT 1) root
            UNION ALL
            SELECT p.depth + 1, child.id,
              (SELECT r.id FROM runs r WHERE r.trigger_message_id = child.id ORDER BY r.version_seq DESC NULLS LAST, r.id DESC LIMIT 1)
            FROM path p
            CROSS JOIN LATERAL (SELECT m.id FROM messages m
                                WHERE m.parent_run_id = p.run_id AND m.opens_round AND m.status <> 'discarded'
                                ORDER BY m.version_seq DESC NULLS LAST, m.id DESC LIMIT 1) child
          )
          SELECT m.role, m.content
          FROM path p
          JOIN messages m ON m.id = p.message_id
            OR (p.run_id IS NOT NULL AND m.run_id = p.run_id AND NOT m.opens_round)
          WHERE m.kind = 'text' AND m.status = 'done' AND btrim(m.content) <> ''
          ORDER BY p.depth, (m.id <> p.message_id), m.id
        LOOP
          piece := CASE WHEN msg.role = 'user' THEN '**Você:** ' ELSE '**Aion:** ' END || msg.content;
          WHILE char_length(piece) > 0 LOOP
            sep := CASE WHEN part_text = '' THEN '' ELSE E'\\n\\n' END;
            room := limit_chars - char_length(part_text) - char_length(sep);
            IF char_length(piece) <= room THEN
              part_text := part_text || sep || piece;
              piece := '';
            ELSIF part_text <> '' THEN
              INSERT INTO general_chat_doc_parts VALUES (session.id, part_no, session.title, part_text, session.created_at);
              part_no := part_no + 1;
              part_text := '';
            ELSE
              INSERT INTO general_chat_doc_parts VALUES (session.id, part_no, session.title, left(piece, limit_chars), session.created_at);
              part_no := part_no + 1;
              piece := substr(piece, limit_chars + 1);
            END IF;
          END LOOP;
        END LOOP;
        IF part_text <> '' THEN
          INSERT INTO general_chat_doc_parts VALUES (session.id, part_no, session.title, part_text, session.created_at);
        END IF;
      END LOOP;

      SELECT count(*) INTO needed FROM general_chat_doc_parts;
      SELECT count(*) INTO existing FROM docs;
      IF existing + needed > limit_docs THEN
        RAISE EXCEPTION 'As sessões salvas do Chat geral precisam de % docs novos e só há % vaga(s) (limite de % docs). Exclua docs e suba de novo; nada foi gravado.',
          needed, greatest(limit_docs - existing, 0), limit_docs;
      END IF;

      ALTER TABLE general_chat_doc_parts ADD COLUMN doc_id uuid;
      UPDATE general_chat_doc_parts SET doc_id = gen_random_uuid();
      INSERT INTO docs (id, title, content, updated_by, created_at, updated_at)
        SELECT doc_id, CASE WHEN part = 1 THEN title ELSE title || ' (parte ' || part || ')' END, content, 'owner', created_at, now()
        FROM general_chat_doc_parts;
      INSERT INTO doc_versions (doc_id, version, content, author, created_at)
        SELECT doc_id, 1, content, 'owner', now() FROM general_chat_doc_parts;
      INSERT INTO doc_mutation_receipts (actor, operation_id, doc_id, action, payload_hash, result)
        SELECT 'migration:0058', gen_random_uuid(), doc_id, 'import_general_chat', conversation_id::text || ':' || part,
          jsonb_build_object('conversationId', conversation_id::text, 'part', part)
        FROM general_chat_doc_parts;
    END $$;
  `,
  rollback: `
    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM doc_mutation_receipts r JOIN docs d ON d.id = r.doc_id
        WHERE r.actor = 'migration:0058'
          AND (d.version > 1 OR EXISTS (SELECT 1 FROM doc_bot_access a WHERE a.doc_id = d.id))
      ) THEN
        RAISE EXCEPTION 'Preserve os docs das sessões do Chat geral que o dono já editou ou associou a um agente no rollback de aplicação';
      END IF;
    END $$;
    DELETE FROM docs WHERE id IN (SELECT doc_id FROM doc_mutation_receipts WHERE actor = 'migration:0058');
    DELETE FROM doc_mutation_receipts WHERE actor = 'migration:0058';
  `,
};
