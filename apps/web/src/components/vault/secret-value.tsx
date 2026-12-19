'use client';

// Campo secreto com Revelar e Copiar (peça nova do plano do cofre): usuário, senha, senha anterior, campo secreto e nota. O valor só existe depois do clique,
// pedido ao servidor (`POST /api/vault/items/:id/reveal`, auditado sem o valor) e guardado no estado deste componente:
// - Revelar mostra e esconde sozinho depois do tempo dos ajustes ("Esconder a senha revelada depois de"); trocar de item desmonta e apaga.
// - Copiar pede o valor com `purpose: copy`, põe na área de transferência e, com "Apagar a cópia depois de" ligado, a esvazia depois do prazo. A web não consegue
//   saber se o dono copiou outra coisa no meio sem pedir permissão de leitura, então esvazia de qualquer jeito, como fazem os gerenciadores de senha.
// - Cofre trancado: `withUnlock` abre o "Destrancar" e repete o pedido.
// - `layout`: `box` (padrão) é o campo com borda das telas do cofre; `row` é a linha sem borda, com o nome à esquerda, das listas agrupadas (cartão na conversa).
import type { VaultReveal } from '@aion/shared';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { revealVaultValue } from './vault-api';
import { useVault } from './vault-context';

/** Botão só com ícone e dica (WEB-10: todo botão só com ícone tem dica). */
export function IconAction({ label, icon: Icon, onClick, disabled }: { label: string; icon: typeof Copy; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} onClick={onClick} disabled={disabled} className="size-8 max-md:size-10">
          <Icon className="size-4" strokeWidth={1.5} aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export interface SecretValueProps {
  itemId: string;
  target: VaultReveal['target'];
  fieldId?: string;
  versionId?: string;
  /** O que aparece antes de revelar (o usuário mascarado, ou pontos). */
  masked: string;
  /** Nome do campo nos rótulos dos botões ("Senha", "Usuário"). */
  name: string;
  /** Texto longo (a nota): quebra linhas em vez de cortar. */
  multiline?: boolean;
  /** Sem "Revelar" (usuário de login: copiar basta e a máscara já identifica). */
  copyOnly?: boolean;
  layout?: 'box' | 'row';
}

export function SecretValue({ itemId, target, fieldId, versionId, masked, name, multiline = false, copyOnly = false, layout = 'box' }: SecretValueProps) {
  const { csrfToken, withUnlock, status } = useVault();
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const ask = (purpose: 'show' | 'copy') => withUnlock(() => revealVaultValue(itemId, { target, fieldId, versionId, purpose }, csrfToken));

  async function toggle() {
    if (value !== null) {
      setValue(null);
      return;
    }
    setBusy(true);
    try {
      const result = await ask('show');
      if (!result) return;
      setValue(result.value);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setValue(null), status.settings.hideSeconds * 1000);
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    setBusy(true);
    try {
      const result = await ask('copy');
      if (!result) return;
      await navigator.clipboard.writeText(result.value);
      const seconds = status.settings.clipboardSeconds;
      toast.success(seconds ? `${name} copiado. A cópia some em ${seconds} s.` : `${name} copiado.`);
      if (seconds) setTimeout(() => void navigator.clipboard.writeText('').catch(() => undefined), seconds * 1000);
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn('flex items-center gap-1 pr-1', layout === 'box' ? 'min-h-10 rounded-md border border-line bg-panel pl-3' : 'min-h-11 pl-3')}>
      {layout === 'row' ? <span className="w-16 shrink-0 text-[13px]/[18px] text-muted">{name}</span> : null}
      <span
        className={cn('min-w-0 flex-1 py-2 text-sm text-fg', multiline ? 'whitespace-pre-wrap break-words' : 'truncate', target !== 'note' && 'font-mono')}
        aria-live="polite"
      >
        {value ?? masked}
      </span>
      {copyOnly ? null : <IconAction label={value === null ? `Revelar ${name.toLowerCase()}` : `Esconder ${name.toLowerCase()}`} icon={value === null ? Eye : EyeOff} onClick={toggle} disabled={busy} />}
      <IconAction label={`Copiar ${name.toLowerCase()}`} icon={Copy} onClick={copy} disabled={busy} />
    </div>
  );
}
