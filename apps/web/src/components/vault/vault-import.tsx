'use client';

// "Importar .txt" do cofre (plano do cofre, passo 11, V20; telas `cofre-importar` e `cofre-importar-previa`), aberto pelos ajustes do cofre.
//
// Fluxo: escolher (ou soltar) o `.txt` exportado do Kaspersky Password Manager → o servidor lê e devolve a prévia (o que entra por grupo, as duplicatas e o
// que ficou de fora) sem gravar nada → o dono liga as duplicatas que quer importar mesmo assim → "Importar N itens" reenvia o mesmo texto e o servidor grava
// tudo numa transação. Cofre trancado no meio: `withUnlock` abre o "Destrancar" e repete a chamada.
//
// O texto do arquivo vive só no estado deste diálogo, entre a prévia e a importação, e some ao fechar; nunca vai para a URL nem para o armazenamento do
// navegador. A mesma `Idempotency-Key` vale para a prévia inteira: um clique repetido ou uma nova tentativa depois de a rede cair não duplica os itens.
import { VAULT_IMPORT_LIMITS, type VaultImportPreview } from '@aion/shared';
import { FileText, Upload } from 'lucide-react';
import { useId, useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch-track';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { importVault, previewVaultImport } from './vault-api';
import { useVault } from './vault-context';
import { VaultDialog } from './vault-dialog';

interface Loaded {
  fileName: string;
  text: string;
  preview: VaultImportPreview;
  importKey: string;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const MAX_MB = VAULT_IMPORT_LIMITS.bytes / (1024 * 1024);

/** Mensagem do erro da importação: a do campo, quando o servidor explica o que há com o arquivo, ou a geral. */
function importError(error: unknown): string {
  if (error instanceof ApiError && error.code === 'VAULT_LIMIT_REACHED') return 'O cofre não tem vaga para todos esses itens.';
  if (error instanceof ApiError && error.fields?.[0]) return error.fields[0].reason;
  return apiErrorMessage(error);
}

export function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = useId();
  const { csrfToken, withUnlock, markChanged } = useVault();
  const input = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [include, setInclude] = useState<Set<number>>(new Set());
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setLoaded(null);
    setInclude(new Set());
    setError(null);
    setDragging(false);
  };
  const close = (next: boolean) => {
    if (pending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  async function read(file: File) {
    setError(null);
    if (file.size > VAULT_IMPORT_LIMITS.bytes) {
      setError(`O arquivo passa de ${MAX_MB} MB.`);
      return;
    }
    setPending(true);
    try {
      const text = await file.text();
      const preview = await withUnlock(() => previewVaultImport(text, csrfToken));
      if (preview) {
        setLoaded({ fileName: file.name, text, preview, importKey: crypto.randomUUID() });
        setInclude(new Set());
      }
    } catch (failure) {
      setError(importError(failure));
    } finally {
      setPending(false);
      if (input.current) input.current.value = '';
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !pending) void read(file);
  }

  async function submit() {
    if (!loaded || pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await withUnlock(() => importVault(loaded.text, [...include], loaded.importKey, csrfToken));
      if (!result) return;
      markChanged();
      reset();
      onOpenChange(false);
      toast.success(`${plural(result.created, 'item importado', 'itens importados')}. Apague o .txt: ele tem as senhas em texto aberto.`);
    } catch (failure) {
      setError(importError(failure));
    } finally {
      setPending(false);
    }
  }

  const preview = loaded?.preview;
  const counts = preview?.counts;
  const total = counts ? counts.websites + counts.applications + counts.password + counts.pin + counts.note + include.size : 0;
  const tooMany = preview ? total > preview.room : false;
  const skippedText = preview ? skippedSummary(preview.skipped) : null;

  return (
    <VaultDialog open={open} onOpenChange={close} title="Importar do Kaspersky">
      {!loaded ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">No Kaspersky Password Manager, exporte para .txt e escolha o arquivo aqui. Nada é salvo antes da sua confirmação.</p>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={cn('flex flex-col items-center gap-2 rounded-md border border-dashed px-4 py-6 text-center', dragging ? 'border-line-strong bg-selected' : 'border-line')}
          >
            <input ref={input} id={`${id}-arquivo`} type="file" accept=".txt,text/plain" className="sr-only" onChange={(event) => event.target.files?.[0] && void read(event.target.files[0])} />
            <Button onClick={() => input.current?.click()} disabled={pending} aria-describedby={`${id}-limite`}>
              <Upload className="size-4" strokeWidth={1.5} aria-hidden />
              {pending ? 'Lendo o arquivo…' : 'Escolher o arquivo .txt'}
            </Button>
            <p id={`${id}-limite`} className="text-[13px]/[18px] text-muted">
              Até {MAX_MB} MB e {VAULT_IMPORT_LIMITS.items.toLocaleString('pt-BR')} itens. Você também pode soltar o arquivo aqui.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <p className="text-[13px]/[18px] text-muted">Depois de importar, apague o .txt: ele tem as senhas em texto aberto.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 rounded-md border border-line px-3 py-2.5">
            <FileText className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-fg">{loaded.fileName}</p>
              <p className="text-[13px]/[18px] text-muted">{plural(preview!.total, 'item lido', 'itens lidos')}</p>
            </div>
            <Button size="sm" onClick={reset} disabled={pending}>
              Trocar
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-subtle">Entram</p>
            <ul aria-label="Itens que entram no cofre" className="divide-y divide-line rounded-md border border-line text-sm">
              <CountRow label="Logins de sites" count={counts!.websites} />
              <CountRow label="Aplicativos" hint="Viram login sem endereço" count={counts!.applications} />
              <CountRow label="Senhas e PINs" count={counts!.password + counts!.pin} />
              <CountRow label="Notas" count={counts!.note} />
            </ul>
          </div>

          {preview!.duplicates.length > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-subtle">Já estão no cofre</p>
              <ul aria-label="Duplicatas" className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line">
                {preview!.duplicates.map((duplicate) => {
                  const title = duplicate.host ?? duplicate.name;
                  const on = include.has(duplicate.index);
                  return (
                    // `relative`: a área de toque do interruptor cobre a linha inteira, e só ela.
                    <li key={duplicate.index} className="relative flex items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-fg">{title}</p>
                        <p className="truncate text-[13px]/[18px] text-muted">
                          {[duplicate.username, duplicate.of === 'vault' ? 'mesmo site e usuário' : 'repetido no arquivo'].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <Switch
                        label={`Importar ${title} mesmo assim`}
                        checked={on}
                        disabled={pending}
                        onToggle={() =>
                          setInclude((current) => {
                            const next = new Set(current);
                            if (on) next.delete(duplicate.index);
                            else next.add(duplicate.index);
                            return next;
                          })
                        }
                      />
                    </li>
                  );
                })}
              </ul>
              <p className="text-[13px]/[18px] text-muted">Ligue para importar mesmo assim, como item novo.</p>
            </div>
          ) : null}

          {skippedText ? <p className="text-[13px]/[18px] text-muted">{skippedText}</p> : null}
          {tooMany ? (
            <p role="alert" className="text-sm text-danger">
              Cabem só {plural(preview!.room, 'item', 'itens')} no cofre.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button onClick={() => close(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={pending || total === 0 || tooMany}>
              {pending ? 'Importando…' : `Importar ${plural(total, 'item', 'itens')}`}
            </Button>
          </div>
        </div>
      )}
    </VaultDialog>
  );
}

function CountRow({ label, hint, count }: { label: string; hint?: string; count: number }) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint ? <span className="block text-[13px]/[18px] text-muted">{hint}</span> : null}
      </span>
      <span className="tabular-nums text-muted">{count}</span>
    </li>
  );
}

/** O que ficou de fora, numa frase: sem senha (o cofre exige senha em login, Senha e PIN), vazios e acima dos limites. */
function skippedSummary(skipped: VaultImportPreview['skipped']): string | null {
  const parts = [
    skipped.noPassword > 0 ? `${plural(skipped.noPassword, 'item sem senha', 'itens sem senha')}` : null,
    skipped.empty > 0 ? `${plural(skipped.empty, 'item vazio', 'itens vazios')}` : null,
    skipped.tooLong > 0 ? `${plural(skipped.tooLong, 'item acima dos limites do cofre', 'itens acima dos limites do cofre')}` : null,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  const count = skipped.noPassword + skipped.empty + skipped.tooLong;
  return `${parts.join(', ')} ${count === 1 ? 'ficou' : 'ficaram'} de fora.`;
}
