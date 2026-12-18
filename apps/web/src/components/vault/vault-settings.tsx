'use client';

// Ajustes do cofre (telas `cofre-ajustes`, `cofre-senha` e a parte "Gerar outra chave" de `cofre-recuperacao`): os tempos (trancar sozinho, esconder a senha
// revelada, apagar a cópia), a conferência de vazamento ao salvar, os agentes com acesso (`vault-access.tsx`), trocar a senha do cofre e gerar outra chave de recuperação.
//
// Os tempos gravam ao mudar, sem botão, e o servidor devolve o estado como ficou. Trocar a senha tranca os outros aparelhos; gerar outra chave invalida a
// atual e mostra a nova uma vez.
import { VAULT_CLIPBOARD_SECONDS, VAULT_HIDE_SECONDS, VAULT_LOCK_MINUTES, type VaultSettings, type VaultStatus } from '@aion/shared';
import { ArrowLeft } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch-track';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { VaultAgentAccess } from './vault-access';
import { changeVaultPassword, newVaultRecoveryKey, saveVaultSettings } from './vault-api';
import { useVault } from './vault-context';
import { VaultDialog } from './vault-dialog';
import { shortDate } from './vault-model';
import { NewVaultPassword, RecoveryKeyPanel, type NewPasswordValue } from './vault-password';

export function VaultSettingsPanel() {
  const id = useId();
  const { status, setStatus, csrfToken, go } = useVault();
  const [saving, setSaving] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const settings = status.settings;

  async function save(next: Partial<VaultSettings>) {
    setSaving(true);
    try {
      setStatus(await saveVaultSettings({ ...settings, ...next }, csrfToken));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const row = 'flex items-center gap-3 px-3 py-2.5';
  return (
    <section aria-labelledby={`${id}-titulo`} className="flex flex-col gap-5">
      <header className="flex items-center gap-2">
        <Button variant="ghost" size="icon" aria-label="Voltar à lista do cofre" onClick={() => go({ screen: 'list' })} className="@min-[640px]/vault:hidden max-md:hidden">
          <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
        </Button>
        <h3 id={`${id}-titulo`} className="text-[16px]/6 font-semibold text-fg">
          Ajustes do cofre
        </h3>
      </header>

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-subtle">Tempos</p>
        <div className="divide-y divide-line rounded-md border border-line">
          <div className={row}>
            <Label htmlFor={`${id}-trancar`} className="mb-0 flex-1 font-normal">
              Trancar sozinho depois de
            </Label>
            <Select id={`${id}-trancar`} value={settings.lockMinutes} disabled={saving} onChange={(event) => save({ lockMinutes: Number(event.target.value) as VaultSettings['lockMinutes'] })} className="w-36">
              {VAULT_LOCK_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} {minutes === 1 ? 'minuto' : 'minutos'}
                </option>
              ))}
            </Select>
          </div>
          <div className={row}>
            <Label htmlFor={`${id}-esconder`} className="mb-0 flex-1 font-normal">
              Esconder a senha revelada depois de
            </Label>
            <Select id={`${id}-esconder`} value={settings.hideSeconds} disabled={saving} onChange={(event) => save({ hideSeconds: Number(event.target.value) as VaultSettings['hideSeconds'] })} className="w-36">
              {VAULT_HIDE_SECONDS.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds} segundos
                </option>
              ))}
            </Select>
          </div>
          <div className={row}>
            <Label htmlFor={`${id}-copia`} className="mb-0 flex-1 font-normal">
              Apagar a cópia depois de
            </Label>
            <Select
              id={`${id}-copia`}
              value={settings.clipboardSeconds ?? 'never'}
              disabled={saving}
              onChange={(event) => save({ clipboardSeconds: event.target.value === 'never' ? null : (Number(event.target.value) as NonNullable<VaultSettings['clipboardSeconds']>) })}
              className="w-36"
            >
              {VAULT_CLIPBOARD_SECONDS.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds} segundos
                </option>
              ))}
              <option value="never">Nunca</option>
            </Select>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-subtle">Vazamentos</p>
        <div className="rounded-md border border-line">
          <div className={`${row} relative`}>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-fg">Conferir ao salvar ou trocar a senha</p>
              <p className="text-[13px]/[18px] text-muted">No Have I Been Pwned, sem enviar a senha: só os 5 primeiros caracteres do resumo dela saem do servidor.</p>
            </div>
            <Switch label="Conferir vazamento ao salvar" checked={settings.breachCheck} busy={saving} onToggle={() => !saving && void save({ breachCheck: !settings.breachCheck })} />
          </div>
        </div>
      </div>

      <VaultAgentAccess />

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-subtle">Segurança</p>
        <div className="divide-y divide-line rounded-md border border-line">
          <div className={row}>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-fg">Senha do cofre</p>
              <p className="text-[13px]/[18px] text-muted">Trocar tranca o cofre nos outros aparelhos; os itens não mudam.</p>
            </div>
            <Button size="sm" onClick={() => setPasswordOpen(true)}>
              Trocar
            </Button>
          </div>
          <div className={row}>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-fg">Chave de recuperação</p>
              <p className="text-[13px]/[18px] text-muted">
                {status.recoveryCreatedAt ? `Criada em ${shortDate(status.recoveryCreatedAt)}` : 'Criada com o cofre'} · gerar outra invalida a atual
              </p>
            </div>
            <Button size="sm" onClick={() => setKeyOpen(true)}>
              Gerar outra
            </Button>
          </div>
        </div>
      </div>

      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} onDone={setStatus} />
      <NewRecoveryKeyDialog open={keyOpen} onOpenChange={setKeyOpen} onDone={setStatus} />
    </section>
  );
}

/** Mensagem da senha atual recusada ou do bloqueio. */
function passwordError(error: unknown): string {
  if (error instanceof ApiError && error.code === 'VAULT_UNLOCK_FAILED') return 'Senha atual do cofre incorreta.';
  if (error instanceof ApiError && error.code === 'VAULT_BLOCKED') return 'Cofre bloqueado por senhas erradas. Tente mais tarde.';
  if (error instanceof ApiError && error.code === 'VAULT_PASSWORD_WEAK') return 'A senha nova ainda é fraca.';
  return apiErrorMessage(error);
}

function ChangePasswordDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (status: VaultStatus) => void }) {
  const id = useId();
  const { csrfToken } = useVault();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState<NewPasswordValue>({ password: '', ready: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!current || !next.ready || pending) return;
    setPending(true);
    setError(null);
    try {
      onDone(await changeVaultPassword(current, next.password, csrfToken));
      setCurrent('');
      onOpenChange(false);
      toast.success('Senha do cofre trocada. Os outros aparelhos foram trancados.');
    } catch (failure) {
      setError(passwordError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <VaultDialog open={open} onOpenChange={onOpenChange} title="Trocar a senha do cofre">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div>
          <Label htmlFor={`${id}-atual`}>Senha atual do cofre</Label>
          <Input id={`${id}-atual`} type="password" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="off" autoFocus />
        </div>
        <NewVaultPassword label="Senha nova do cofre" onChange={setNext} />
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="submit" variant="primary" disabled={!current || !next.ready || pending}>
            {pending ? 'Trocando…' : 'Trocar a senha'}
          </Button>
        </div>
      </form>
    </VaultDialog>
  );
}

function NewRecoveryKeyDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (status: VaultStatus) => void }) {
  const id = useId();
  const { csrfToken } = useVault();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ recoveryKey: string; status: VaultStatus } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!password || pending) return;
    setPending(true);
    setError(null);
    try {
      setCreated(await newVaultRecoveryKey(password, csrfToken));
      setPassword('');
    } catch (failure) {
      setError(passwordError(failure));
    } finally {
      setPending(false);
    }
  }

  // Com a chave nova na tela, só "Concluir" fecha: ela não volta a aparecer.
  const close = (next: boolean) => {
    if (!next && created) return;
    onOpenChange(next);
  };

  return (
    <VaultDialog open={open} onOpenChange={close} title="Gerar outra chave de recuperação" description={created ? undefined : 'A chave atual deixa de valer assim que a nova for criada.'}>
      {created ? (
        <RecoveryKeyPanel
          recoveryKey={created.recoveryKey}
          onDone={() => {
            onDone(created.status);
            setCreated(null);
            onOpenChange(false);
          }}
        />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <Label htmlFor={`${id}-senha`}>Senha do cofre</Label>
            <Input id={`${id}-senha`} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" autoFocus />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={!password || pending}>
              {pending ? 'Gerando…' : 'Gerar a chave'}
            </Button>
          </div>
        </form>
      )}
    </VaultDialog>
  );
}
