'use client';

// Peças da Alma usadas no perfil (aba Alma) e na página da Alma (`/bots/[id]/alma`):
//   - `SoulLearnings`: os aprendizados recentes, isto é, as últimas versões da Alma gravadas pelo agente, cada uma resumida pela primeira linha que ela
//     acrescentou (A3). Só a versão atual pode ser desfeita, restaurando a anterior como versão nova do dono; uma mais antiga já foi coberta por outras.
//   - `SoulAutolearnSwitch`: a chave "Aprende sozinha" (A2), que vale para todos os agentes. Ligada, a Alma muda sozinha com Desfazer; desligada, o agente
//     só propõe pelo cartão da conversa.
import type { MemoryVersionSummary } from '@aion/shared';
import { Undo2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { fetchMemoryVersion, fetchMemoryVersions, restoreMemoryVersion } from '@/components/memory/memory-api';
import { Button } from '@/components/ui/button';
import { SwitchTrack } from '@/components/ui/switch-track';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { useSession } from '@/lib/session-context';
import { fetchSoulAutolearn, saveSoulAutolearn } from './agent-api';

export interface Learned {
  summary: MemoryVersionSummary;
  /** A primeira linha que a versão acrescentou, ou um texto genérico quando ela só tirou ou ajustou. */
  line: string;
}

/** As últimas `limit` versões da Alma gravadas pelo agente, com o resumo de cada uma. */
export async function fetchLearned(botId: string, limit: number): Promise<Learned[]> {
  const scope = { kind: 'soul', botId } as const;
  const versions = await fetchMemoryVersions(scope);
  const byBot = versions.versions.filter((version) => version.author === 'bot').slice(0, limit);
  return Promise.all(
    byBot.map(async (summary) => {
      const detail = await fetchMemoryVersion(scope, summary.version);
      const added = detail.diff.find((line) => line.kind === 'add' && line.text.trim() !== '');
      return { summary, line: added?.text.trim() ?? 'Ajuste no texto' };
    }),
  );
}

type LearnedLoad = { status: 'loading' } | { status: 'ready'; items: Learned[] } | { status: 'error'; message: string };

/**
 * Lista dos aprendizados. Relê quando a versão atual muda (uma edição, um desfazer ou o agente aprendendo de novo). `disabled` tira o Desfazer (a página da
 * Alma com texto não salvo, que o desfazer deixaria para trás). `onUndone` recebe a Alma depois do desfazer.
 */
export function SoulLearnings({
  botId,
  botName,
  currentVersion,
  limit,
  disabled = false,
  onUndone,
}: {
  botId: string;
  botName: string;
  currentVersion: number;
  limit: number;
  disabled?: boolean;
  onUndone: () => void;
}) {
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<LearnedLoad & { key: string }>({ status: 'loading', key: '' });
  const [busy, setBusy] = useState(false);
  const key = `${botId}:${currentVersion}:${limit}`;

  useEffect(() => {
    let cancelled = false;
    fetchLearned(botId, limit).then(
      (items) => {
        if (!cancelled) setLoad({ status: 'ready', items, key });
      },
      (error: unknown) => {
        if (!cancelled) setLoad({ status: 'error', message: apiErrorMessage(error), key });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [botId, limit, key]);

  const undo = useCallback(
    async (version: number) => {
      setBusy(true);
      try {
        await restoreMemoryVersion({ kind: 'soul', botId }, version - 1, currentVersion, csrfToken);
        toast('Aprendizado desfeito');
        onUndone();
      } catch (error) {
        toast.error(error instanceof ApiError && error.code === 'SOUL_CONFLICT' ? 'A Alma mudou depois. Recarregue para ver a versão atual.' : apiErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [botId, currentVersion, csrfToken, onUndone],
  );

  if (load.status === 'loading' || load.key !== key) return <p role="status" className="text-sm text-muted">Carregando os aprendizados…</p>;
  if (load.status === 'error') return <p className="text-sm text-danger">{load.message}</p>;
  if (load.items.length === 0) return <p className="text-sm text-muted">{botName} ainda não aprendeu nada sozinho.</p>;
  return (
    <ul className="-mx-2 flex flex-col">
      {load.items.map(({ summary, line }) => {
        const undoable = summary.version === currentVersion && summary.version > 1 && !disabled;
        return (
          <li key={summary.version} className="flex items-start gap-3 rounded-md px-2 py-2">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="line-clamp-2 text-sm text-fg">{line}</span>
              <span className="text-xs text-muted">
                {formatRelativeTime(summary.createdAt)} · v{summary.version}
              </span>
            </span>
            {undoable ? (
              <Button variant="ghost" size="icon" aria-label="Desfazer este aprendizado" disabled={busy} onClick={() => void undo(summary.version)}>
                <Undo2 className="size-4" strokeWidth={1.5} aria-hidden />
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

type SwitchLoad = { status: 'loading' } | { status: 'ready'; enabled: boolean } | { status: 'error' };

/** A chave "Aprende sozinha" com a explicação de cada estado. Na página da Alma fala do agente pelo nome; em Configurações → Geral, de "o agente". */
export function SoulAutolearnSwitch({ botName }: { botName?: string }) {
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<SwitchLoad>({ status: 'loading' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchSoulAutolearn().then(
      (value) => {
        if (!cancelled) setLoad({ status: 'ready', enabled: value.enabled });
      },
      () => {
        if (!cancelled) setLoad({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle() {
    if (load.status !== 'ready' || saving) return;
    setSaving(true);
    try {
      const saved = await saveSoulAutolearn(!load.enabled, csrfToken);
      setLoad({ status: 'ready', enabled: saved.enabled });
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (load.status === 'error') return <p className="text-sm text-danger">Não foi possível ler a chave do aprendizado.</p>;
  const enabled = load.status === 'ready' && load.enabled;
  const who = botName ?? 'O agente';
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium text-fg">Aprende sozinha</span>
        <span className="text-xs text-muted">
          {load.status === 'loading' ? 'Carregando…' : enabled ? `${who} reescreve a Alma quando aprende; você desfaz.` : `Desligada, ${botName ?? 'o agente'} só propõe mudanças.`} Vale para todos os
          agentes.
        </span>
      </span>
      {/* `aria-disabled` em vez de `disabled` durante a gravação: o botão desabilitado perderia o foco do teclado no meio de um uso por Espaço. */}
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Aprende sozinha"
        aria-busy={saving || undefined}
        aria-disabled={saving || load.status !== 'ready' || undefined}
        onClick={() => void toggle()}
        className="-mr-1 flex h-11 min-w-11 shrink-0 items-center justify-center rounded-md aria-disabled:opacity-60"
      >
        <SwitchTrack on={enabled} />
      </button>
    </div>
  );
}
