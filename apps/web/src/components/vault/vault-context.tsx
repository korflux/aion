'use client';

// Estado compartilhado da seção Cofre (plano do cofre, passo 3): o estado da chave (`VaultStatus`), a tela aberta pela URL (`?config=cofre&item=`), o pedido de
// destrancar e a guarda de alteração não salva. Cada tela do cofre lê daqui em vez de repetir essas regras.
//
// - `withUnlock(fn)`: roda a chamada; se o servidor responde `VAULT_LOCKED` (423), abre o "Destrancar" e, destrancado, repete a mesma chamada uma vez. Cancelar
//   devolve `undefined` sem erro. É o único caminho das telas para ações que pedem o cofre aberto (revelar, copiar, salvar segredo, excluir).
// - `go(route)`: troca a tela pela URL com `replace` (o Voltar do navegador fecha o modal, como nas outras seções), passando pela guarda de saída.
// - `setDirty(true)`: o formulário avisa que tem alteração; sair dele (outra tela, fechar o modal, Voltar do celular) pede "Descartar alterações?".
import type { VaultStatus } from '@aion/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/settings/confirm-dialog';
import { leaveGuarded, registerLeaveGuard } from '@/components/settings/leave-guard';
import { settingsHref, VAULT_ITEM_PARAM } from '@/components/settings/settings-sections';
import { ApiError } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { UnlockDialog } from './vault-unlock';
import { vaultRouteOf, vaultRouteParam, type VaultRoute } from './vault-model';

interface VaultContextValue {
  status: VaultStatus;
  setStatus: (status: VaultStatus) => void;
  csrfToken: string;
  route: VaultRoute;
  go: (route: VaultRoute) => void;
  withUnlock: <T>(call: () => Promise<T>) => Promise<T | undefined>;
  /** Abre o "Destrancar" sem uma chamada pendente (botão "Destrancar" da lista); resolve verdadeiro quando destrancou. */
  requestUnlock: () => Promise<boolean>;
  setDirty: (dirty: boolean) => void;
  /** Avisa as telas que a lista mudou (item criado, editado, excluído, aceito): a lista e o item relêem. */
  changed: number;
  markChanged: () => void;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export function useVault(): VaultContextValue {
  const value = useContext(VaultContext);
  if (!value) throw new Error('useVault fora do VaultProvider');
  return value;
}

export function VaultProvider({ initialStatus, children }: { initialStatus: VaultStatus; children: ReactNode }) {
  const { csrfToken } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const search = params.toString();
  const route = vaultRouteOf(params.get(VAULT_ITEM_PARAM));
  const [status, setStatus] = useState(initialStatus);
  const [changed, setChanged] = useState(0);
  const markChanged = useCallback(() => setChanged((value) => value + 1), []);

  // Destrancar: uma promessa pendente por vez; a folha ou o modal a resolve.
  // `unlockRound` remonta o diálogo a cada pedido, para ele abrir sempre na senha (e não na recuperação de um pedido anterior).
  const [unlocking, setUnlocking] = useState(false);
  const [unlockRound, setUnlockRound] = useState(0);
  const pendingUnlock = useRef<((ok: boolean) => void) | null>(null);
  const requestUnlock = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        pendingUnlock.current?.(false);
        pendingUnlock.current = resolve;
        setUnlockRound((round) => round + 1);
        setUnlocking(true);
      }),
    [],
  );
  const finishUnlock = (ok: boolean) => {
    pendingUnlock.current?.(ok);
    pendingUnlock.current = null;
    setUnlocking(false);
  };

  async function withUnlock<T>(call: () => Promise<T>): Promise<T | undefined> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'VAULT_LOCKED')) throw error;
      setStatus((current) => ({ ...current, unlockedUntil: null }));
      if (!(await requestUnlock())) return undefined;
      return call();
    }
  }

  // Guarda de alteração não salva: vale para as trocas de tela do cofre e, pelo `leave-guard`, para fechar o modal e o Voltar do celular.
  const dirty = useRef(false);
  const [confirmLeave, setConfirmLeave] = useState<(() => void) | null>(null);
  const setDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  useEffect(
    () =>
      registerLeaveGuard((proceed) => {
        if (!dirty.current) return false;
        setConfirmLeave(() => proceed);
        return true;
      }),
    [],
  );

  const go = (next: VaultRoute) =>
    leaveGuarded(() => {
      const href = settingsHref(pathname, search, 'cofre', vaultRouteParam(next) ?? undefined);
      router.replace(href, { scroll: false });
    });

  // Sem `useMemo` manual: o React Compiler do projeto já memoiza o valor pelas dependências.
  const value: VaultContextValue = { status, setStatus, csrfToken, route, go, withUnlock, requestUnlock, setDirty, changed, markChanged };

  return (
    <VaultContext value={value}>
      {children}
      <UnlockDialog key={unlockRound} open={unlocking} status={status} onStatus={setStatus} onDone={finishUnlock} />
      <ConfirmDialog
        open={confirmLeave !== null}
        onOpenChange={(open) => (open ? undefined : setConfirmLeave(null))}
        title="Descartar as alterações?"
        description="O que você mudou neste item ainda não foi salvo e será perdido."
        confirmLabel="Descartar"
        pending={false}
        onConfirm={() => {
          const proceed = confirmLeave;
          dirty.current = false;
          setConfirmLeave(null);
          proceed?.();
        }}
      />
    </VaultContext>
  );
}
