'use client';

// "Nova tabela" (antes parte da área Artefatos, que saiu no plano "agentes com perfil"): o diálogo que a Biblioteca do agente abre, com o agente como bot de partida.
// Ao criar, leva à página própria da tabela (`artifactPageHref`).
import type { BotList, DataTable } from '@aion/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { artifactPageHref } from '@/components/artifacts/artifact-card';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Modal, ModalActions, ModalContent } from '@/components/ui/modal';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage, apiFetch } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';

/**
 * "Nova tabela": nome (obrigatório), descrição e o bot a que a tabela nasce associada (a API exige um, TAB-01; o dono compartilha com os outros depois). O bot de partida é o
 * `defaultBotId` (o agente da Biblioteca), se ele for um bot ativo, ou o único bot ativo; senão o dono escolhe. Bot arquivado não ganha tabela nova. Sem nenhum bot ativo o diálogo diz para criar um bot e não deixa criar.
 *
 * Idempotência: a `operationId` vale enquanto nome, descrição e bot não mudam, então repetir depois de uma resposta perdida devolve a tabela já criada em vez de criar outra. Fechar com texto
 * digitado pede confirmação de descarte (a mesma proteção para o botão, o Escape e o clique fora); durante a criação nada fecha o diálogo.
 */
export function NewTableDialog({ bots, defaultBotId, onClose }: { bots: Readonly<BotList['bots']>; defaultBotId: string; onClose: () => void }) {
  const { csrfToken } = useSession();
  const router = useRouter();
  const active = bots.filter((bot) => bot.archivedAt === null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [botId, setBotId] = useState(() => active.find((bot) => bot.id === defaultBotId)?.id ?? (active.length === 1 ? active[0]!.id : ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [discard, setDiscard] = useState(false);
  const busy = useRef(false);
  const attempt = useRef<{ signature: string; id: string } | null>(null);

  async function create() {
    if (busy.current || !name.trim() || !botId) return;
    const signature = JSON.stringify({ name: name.trim(), description, botId });
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const table = await apiFetch<DataTable>(`/api/bots/${botId}/tables`, {
        method: 'POST',
        csrfToken,
        body: { name: name.trim(), description, columns: [], operationId: attempt.current.id },
      });
      router.push(artifactPageHref({ type: 'table', id: table.id }));
    } catch (cause) {
      setError(apiErrorMessage(cause));
      busy.current = false;
      setSaving(false);
    }
  }

  function close() {
    if (busy.current) return;
    if (name || description) setDiscard(true);
    else onClose();
  }

  return (
    <>
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <ModalContent title="Nova tabela">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            className="mt-4 space-y-4"
          >
            <div>
              <Label htmlFor="nova-tabela-nome">Nome</Label>
              <Input id="nova-tabela-nome" value={name} maxLength={80} required disabled={saving} autoComplete="off" onChange={(event) => setName(event.target.value)} />
            </div>
            <div>
              <Label htmlFor="nova-tabela-descricao">Descrição (opcional)</Label>
              <Textarea id="nova-tabela-descricao" value={description} maxLength={1000} disabled={saving} onChange={(event) => setDescription(event.target.value)} />
            </div>
            <div>
              <Label htmlFor="nova-tabela-bot">Agente</Label>
              {active.length === 0 ? (
                <p className="text-sm text-muted">
                  Toda tabela nasce associada a um agente. Crie um agente para começar.{' '}
                  <Link href="/bots" className="underline">
                    Ir para Agentes
                  </Link>
                </p>
              ) : (
                <>
                  <Select id="nova-tabela-bot" value={botId} required disabled={saving} onChange={(event) => setBotId(event.target.value)}>
                    {botId === '' ? <option value="">Escolha um agente</option> : null}
                    {active.map((bot) => (
                      <option key={bot.id} value={bot.id}>
                        {bot.name}
                      </option>
                    ))}
                  </Select>
                  <p className="mt-1.5 text-xs text-subtle">A tabela nasce com acesso só deste agente. Compartilhe com outros depois.</p>
                </>
              )}
            </div>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <ModalActions>
              <Button variant="secondary" disabled={saving} onClick={close}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving || !name.trim() || !botId} aria-busy={saving}>
                {saving ? 'Criando…' : 'Criar tabela'}
              </Button>
            </ModalActions>
          </form>
        </ModalContent>
      </Modal>
      <Modal open={discard} onOpenChange={setDiscard}>
        <ModalContent title="Descartar alterações?">
          <ModalActions>
            <Button variant="secondary" onClick={() => setDiscard(false)}>
              Continuar editando
            </Button>
            <Button variant="danger" onClick={onClose}>
              Descartar alterações
            </Button>
          </ModalActions>
        </ModalContent>
      </Modal>
    </>
  );
}
