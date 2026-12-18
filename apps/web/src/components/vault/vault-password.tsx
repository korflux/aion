'use client';

// Peças da senha do cofre e da chave de recuperação (telas `cofre-criar`, `cofre-senha`, `cofre-esqueci` e `cofre-recuperacao` dos catálogos), usadas pela criação,
// pela troca da senha, pelo "Esqueci a senha" e por "Gerar outra chave".
//
// - `NewVaultPassword`: senha nova e confirmação, com o medidor. A nota vem do servidor (`POST /api/vault/strength`, a mesma regra que recusa a fraca), para o
//   dicionário do medidor não ir ao navegador; a conferência espera o dono parar de digitar. Só libera com 10 caracteres, nota Forte e as duas iguais.
// - `RecoveryKeyPanel`: a chave mostrada uma vez, em grupos de 6, com Copiar e "Guardei a chave", que libera o Concluir. A chave vive só no estado de quem a
//   recebeu e some ao concluir.
import { VAULT_PASSWORD_MIN_CHARS } from '@aion/shared';
import { Check, Copy } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/settings/status-badge';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session-context';
import { measureVaultPassword } from './vault-api';
import { recoveryGroups, strengthLabel } from './vault-model';

/** Barras do medidor (0 a 4) com o nome da faixa; `score` nulo é "ainda medindo" ou campo vazio. */
export function StrengthMeter({ score, hint }: { score: number | null; hint?: string }) {
  const band = score === null ? null : strengthLabel(score);
  const color = band?.tone === 'success' ? 'bg-success' : band?.tone === 'warning' ? 'bg-warning' : 'bg-danger';
  return (
    <div className="mt-2 flex items-center gap-3">
      <div className="flex flex-1 gap-1" aria-hidden>
        {[0, 1, 2, 3].map((bar) => (
          <span key={bar} className={cn('h-1 flex-1 rounded-full', score !== null && score > bar ? color : 'bg-selected')} />
        ))}
      </div>
      <span className="min-w-16 text-right text-xs text-muted" aria-live="polite">
        {band ? band.label : hint ?? ''}
      </span>
    </div>
  );
}

export interface NewPasswordValue {
  password: string;
  ready: boolean;
}

export function NewVaultPassword({ onChange, label = 'Senha do cofre', autoFocus = false }: { onChange: (value: NewPasswordValue) => void; label?: string; autoFocus?: boolean }) {
  const id = useId();
  const { csrfToken } = useSession();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [measured, setMeasured] = useState<{ for: string; score: number; acceptable: boolean } | null>(null);

  // Mede quando o dono para de digitar (400 ms); uma resposta de um texto antigo é descartada pelo `for`.
  useEffect(() => {
    if (!password) return;
    const timer = setTimeout(() => {
      measureVaultPassword(password, csrfToken).then(
        (result) => setMeasured({ for: password, ...result }),
        () => setMeasured(null),
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [password, csrfToken]);

  const current = measured?.for === password ? measured : null;
  const long = [...password].length >= VAULT_PASSWORD_MIN_CHARS;
  const mismatch = confirm.length > 0 && confirm !== password;
  const ready = Boolean(current?.acceptable) && confirm === password;
  useEffect(() => onChange({ password, ready }), [password, ready, onChange]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Label htmlFor={`${id}-senha`}>{label}</Label>
        <Input
          id={`${id}-senha`}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          autoFocus={autoFocus}
          aria-describedby={`${id}-regra`}
        />
        <StrengthMeter score={password ? current?.score ?? null : null} />
        <p id={`${id}-regra`} className="mt-1.5 text-xs text-subtle">
          {!password
            ? `No mínimo ${VAULT_PASSWORD_MIN_CHARS} caracteres e força Forte. Uma frase de quatro palavras costuma bastar.`
            : !long
              ? `Faltam ${VAULT_PASSWORD_MIN_CHARS - [...password].length} caracteres.`
              : current && !current.acceptable
                ? 'Ainda fácil de adivinhar: acrescente palavras ou misture mais.'
                : current?.acceptable
                  ? 'Boa para proteger o cofre inteiro.'
                  : 'Conferindo a força…'}
        </p>
      </div>
      <div>
        <Label htmlFor={`${id}-confirma`}>Repita a senha</Label>
        <Input
          id={`${id}-confirma`}
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          autoComplete="new-password"
          aria-invalid={mismatch ? true : undefined}
          aria-describedby={mismatch ? `${id}-diferente` : undefined}
        />
        {mismatch ? (
          <p id={`${id}-diferente`} className="mt-1.5 text-xs text-danger">
            As duas senhas não são iguais.
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function RecoveryKeyPanel({ recoveryKey, onDone, doneLabel = 'Concluir' }: { recoveryKey: string; onDone: () => void; doneLabel?: string }) {
  const id = useId();
  const [saved, setSaved] = useState(false);
  const groups = recoveryGroups(recoveryKey);

  async function copy() {
    try {
      await navigator.clipboard.writeText(groups.join('-'));
      toast.success('Chave copiada. Guarde fora do Aion e apague a cópia.');
    } catch {
      toast.error('Não foi possível copiar. Anote a chave à mão.');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">Chave de recuperação</h3>
        <StatusBadge tone="warning">Mostrada uma vez</StatusBadge>
      </div>
      <p className="text-sm text-muted">
        Se esquecer a senha do cofre, só esta chave abre os itens. Guarde num lugar fora do Aion (papel, outro gerenciador). Sem ela e sem a senha, o cofre não
        pode ser aberto por ninguém.
      </p>
      <div className="grid grid-cols-2 gap-2 rounded-md border border-line bg-panel p-3 font-mono text-[15px]/6 tracking-wider text-fg sm:grid-cols-4" aria-label="Chave de recuperação">
        {groups.map((group, index) => (
          <span key={index} className="text-center">
            {group}
          </span>
        ))}
      </div>
      <Button variant="secondary" onClick={copy} className="self-start">
        <Copy className="size-4" strokeWidth={1.5} aria-hidden />
        Copiar a chave
      </Button>
      <label htmlFor={`${id}-guardei`} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-fg">
        <input id={`${id}-guardei`} type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} className="size-4 accent-action" />
        Guardei a chave num lugar seguro
      </label>
      <Button variant="primary" disabled={!saved} onClick={onDone} className="self-end">
        <Check className="size-4" strokeWidth={1.5} aria-hidden />
        {doneLabel}
      </Button>
    </div>
  );
}
