'use client';

// "Destrancar" o cofre (telas `cofre-destrancar` e `cofre-esqueci`): a senha do cofre, separada do login do Aion (V3). Destrancado vale para este aparelho pelo
// tempo dos ajustes, renovado pelo uso. Cinco senhas erradas seguidas, em qualquer aparelho, bloqueiam o cofre por 15 minutos: a tela mostra até quando e não
// deixa tentar antes.
//
// "Esqueci a senha" troca o conteúdo pela recuperação: a chave de recuperação abre o cofre e obriga a criar uma senha nova; o servidor devolve outra chave,
// mostrada uma vez antes de concluir (a antiga deixa de valer). "Usar a digital" não existe na web (fica para o app).
import type { VaultStatus } from '@aion/shared';
import { useId, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useNow } from '@/lib/use-now';
import { useSession } from '@/lib/session-context';
import { recoverVault, unlockVault } from './vault-api';
import { VaultDialog } from './vault-dialog';
import { NewVaultPassword, RecoveryKeyPanel, type NewPasswordValue } from './vault-password';

type Mode = { kind: 'unlock' } | { kind: 'recover' } | { kind: 'key'; recoveryKey: string; status: VaultStatus };

/** Hora "14:32" do fim do bloqueio, no fuso do aparelho. */
const hourOf = (iso: string) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function UnlockDialog({ open, status, onStatus, onDone }: { open: boolean; status: VaultStatus; onStatus: (status: VaultStatus) => void; onDone: (ok: boolean) => void }) {
  // Cada pedido remonta este componente (`key` no contexto), então o modo começa sempre na senha.
  const [mode, setMode] = useState<Mode>({ kind: 'unlock' });

  // A chave nova da recuperação está na tela: fechar sem "Concluir" não é permitido (ela não volta a aparecer).
  const close = (next: boolean) => {
    if (!next && mode.kind !== 'key') onDone(false);
  };
  const title = mode.kind === 'unlock' ? 'Destrancar o cofre' : mode.kind === 'recover' ? 'Esqueci a senha do cofre' : 'Nova chave de recuperação';
  const description =
    mode.kind === 'unlock'
      ? 'A senha do cofre, não a do Aion. Fica aberto neste aparelho por alguns minutos.'
      : mode.kind === 'recover'
        ? 'A chave de recuperação abre o cofre; depois você cria outra senha e recebe outra chave.'
        : undefined;

  return (
    <VaultDialog open={open} onOpenChange={close} title={title} description={description}>
      {mode.kind === 'unlock' ? (
        <UnlockForm
          status={status}
          onStatus={onStatus}
          onUnlocked={() => onDone(true)}
          onCancel={() => onDone(false)}
          onForgot={() => setMode({ kind: 'recover' })}
        />
      ) : mode.kind === 'recover' ? (
        <RecoverForm onBack={() => setMode({ kind: 'unlock' })} onRecovered={(result) => setMode({ kind: 'key', ...result })} />
      ) : (
        <RecoveryKeyPanel
          recoveryKey={mode.recoveryKey}
          onDone={() => {
            onStatus(mode.status);
            onDone(true);
          }}
        />
      )}
    </VaultDialog>
  );
}

function UnlockForm({ status, onStatus, onUnlocked, onCancel, onForgot }: { status: VaultStatus; onStatus: (status: VaultStatus) => void; onUnlocked: () => void; onCancel: () => void; onForgot: () => void }) {
  const id = useId();
  const { csrfToken } = useSession();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedUntil, setBlockedUntil] = useState(status.blockedUntil);
  const now = useNow(5_000);
  const blocked = blockedUntil !== null && new Date(blockedUntil).getTime() > now;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!password || pending || blocked) return;
    setPending(true);
    setError(null);
    try {
      const next = await unlockVault(password, csrfToken);
      setPassword('');
      onStatus(next);
      onUnlocked();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'VAULT_BLOCKED') {
        setBlockedUntil(new Date(Date.now() + (failure.retryAfterSeconds ?? 900) * 1000).toISOString());
      } else {
        setError(failure instanceof ApiError && failure.code === 'VAULT_UNLOCK_FAILED' ? 'Senha do cofre incorreta.' : apiErrorMessage(failure));
      }
      setPassword('');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {blocked ? (
        <Alert tone="danger" title={`Bloqueado até ${hourOf(blockedUntil!)}`}>
          Cinco senhas erradas seguidas. O bloqueio vale para todos os aparelhos; a chave de recuperação também espera.
        </Alert>
      ) : null}
      <div>
        <Label htmlFor={`${id}-senha`}>Senha do cofre</Label>
        <Input
          id={`${id}-senha`}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="off"
          autoFocus
          disabled={blocked}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-erro` : undefined}
        />
        {error ? (
          <p id={`${id}-erro`} role="alert" className="mt-1.5 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onForgot}>
          Esqueci a senha
        </Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" disabled={!password || pending || blocked}>
            {pending ? 'Destrancando…' : 'Destrancar'}
          </Button>
        </div>
      </div>
    </form>
  );
}

function RecoverForm({ onBack, onRecovered }: { onBack: () => void; onRecovered: (result: { recoveryKey: string; status: VaultStatus }) => void }) {
  const id = useId();
  const { csrfToken } = useSession();
  const [recoveryKey, setRecoveryKey] = useState('');
  const [next, setNext] = useState<NewPasswordValue>({ password: '', ready: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!next.ready || !recoveryKey.trim() || pending) return;
    setPending(true);
    setError(null);
    try {
      onRecovered(await recoverVault(recoveryKey, next.password, csrfToken));
    } catch (failure) {
      setError(
        failure instanceof ApiError && (failure.code === 'VAULT_RECOVERY_FAILED' || failure.code === 'VALIDATION_FAILED')
          ? 'Chave de recuperação incorreta.'
          : apiErrorMessage(failure),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <Label htmlFor={`${id}-chave`}>Chave de recuperação</Label>
        <Input
          id={`${id}-chave`}
          value={recoveryKey}
          onChange={(event) => setRecoveryKey(event.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="XXXXXX-XXXXXX-…"
          className="font-mono"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-erro` : undefined}
        />
        {error ? (
          <p id={`${id}-erro`} role="alert" className="mt-1.5 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <NewVaultPassword label="Senha nova do cofre" onChange={setNext} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onBack}>
          Voltar
        </Button>
        <Button type="submit" variant="primary" disabled={!next.ready || !recoveryKey.trim() || pending}>
          {pending ? 'Recuperando…' : 'Recuperar o cofre'}
        </Button>
      </div>
    </form>
  );
}
