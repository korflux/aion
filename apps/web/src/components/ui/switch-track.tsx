// Trilho e polegar do interruptor do kit (design.md: ligado em `--action` com polegar `--action-fg`, desligado em `--bg-selected` com polegar
// `--text-muted`). Só desenho: o estado é dito ao leitor de tela pelo `aria-checked` do botão `role="switch"` que o envolve, e quem o envolve também
// dá a área de toque (44 px de altura). O interruptor de linha é o `Switch` abaixo; a matriz de silenciar (Notificações) usa só o trilho, num botão que já é a linha.
// A transição do polegar segue a regra global de movimento reduzido (globals.css zera a duração).
import { cn } from '@/lib/cn';

export function SwitchTrack({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn('relative inline-block h-5 w-9 shrink-0 rounded-full border transition-colors', on ? 'border-transparent bg-action' : 'border-line-strong bg-selected')}>
      <span className={cn('absolute top-0.5 size-3.5 rounded-full transition-all', on ? 'left-[18px] bg-action-fg' : 'left-0.5 bg-muted')} />
    </span>
  );
}

export interface SwitchProps {
  checked: boolean;
  /** Nome acessível (o rótulo da linha). */
  label: string;
  onToggle: () => void;
  busy?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Interruptor do kit (Switch do padrão do celular: "a linha inteira é o alvo"). O botão `role="switch"` fica à direita com 44 px, e o `::after` dele cobre a
 * linha: quem usa põe `relative` na linha, e o toque em qualquer ponto dela alterna. A linha não pode ter outro controle, que ficaria por baixo do alvo.
 * `aria-disabled` em vez de `disabled` durante a gravação: o botão desabilitado perderia o foco do teclado no meio de um uso por Espaço; por isso quem usa
 * ignora o toque enquanto grava.
 */
export function Switch({ checked, label, onToggle, busy = false, disabled = false, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      aria-disabled={disabled || undefined}
      onClick={onToggle}
      className={cn('flex h-11 min-w-11 shrink-0 items-center justify-center rounded-md after:absolute after:inset-0 after:content-[""] aria-disabled:opacity-60', className)}
    >
      <SwitchTrack on={checked} />
    </button>
  );
}
