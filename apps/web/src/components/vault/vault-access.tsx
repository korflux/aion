'use client';

// "Agentes com acesso" dos ajustes do cofre (V12, telas `cofre-ajustes` dos dois catálogos): uma linha por agente ativo, com a Faísca, o estado e a chave.
// Com acesso, o agente acha, mostra e prepara itens pelas ferramentas do cofre, mas nunca recebe a senha. A chave grava na hora e o servidor devolve a lista
// como ficou; agente novo nasce sem acesso.
// A mesma lista aparece no setup do cofre (passo 9, V17; tela `cofre-setup`), depois da chave de recuperação: `variant="setup"` tira o título e o rodapé, que
// a tela do setup escreve do jeito dela. Lê a sessão direto (não o `useVault`), porque o setup roda antes de a página do cofre abrir o `VaultProvider`.
import type { VaultAccess } from '@aion/shared';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { Switch } from '@/components/ui/switch-track';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { fetchVaultAccess, saveVaultAccess } from './vault-api';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; access: VaultAccess };

export function VaultAgentAccess({ variant = 'settings' }: { variant?: 'settings' | 'setup' }) {
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchVaultAccess().then(
      (access) => !cancelled && setLoad({ status: 'ready', access }),
      (error: unknown) => !cancelled && setLoad({ status: 'error', message: apiErrorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle(botId: string, allowed: boolean) {
    setBusy(botId);
    try {
      setLoad({ status: 'ready', access: await saveVaultAccess(botId, allowed, csrfToken) });
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {variant === 'settings' ? <p className="text-xs font-medium uppercase tracking-wide text-subtle">Agentes com acesso</p> : null}
      {load.status === 'loading' ? (
        <p className="text-sm text-muted">Carregando os agentes…</p>
      ) : load.status === 'error' ? (
        <p role="alert" className="text-sm text-danger">
          {load.message}
        </p>
      ) : load.access.bots.length === 0 ? (
        <p className="text-sm text-muted">Nenhum agente ativo ainda.</p>
      ) : (
        <ul aria-label="Agentes com acesso ao cofre" className="divide-y divide-line rounded-md border border-line">
          {load.access.bots.map((bot) => (
            <li key={bot.id} className="relative flex items-center gap-3 px-3 py-2.5">
              <BotAvatar owner={{ name: bot.name, color: bot.color }} size={28} still />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-fg">{bot.name}</p>
                <p className="text-[13px]/[18px] text-muted">{bot.allowed ? 'Pode achar e preparar itens' : 'Sem acesso'}</p>
              </div>
              <Switch label={`Acesso de ${bot.name} ao cofre`} checked={bot.allowed} busy={busy === bot.id} onToggle={() => busy === null && void toggle(bot.id, !bot.allowed)} />
            </li>
          ))}
        </ul>
      )}
      {variant === 'settings' ? <p className="text-[13px]/[18px] text-muted">Com acesso, o agente acha, mostra e prepara itens, mas nunca recebe a senha.</p> : null}
    </div>
  );
}
