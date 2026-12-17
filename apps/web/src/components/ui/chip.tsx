// Chip do kit (padrão do celular): filtro, vista ou escolha entre opções curtas. Pílula de 32 px com texto de 13; o ativo em `action`. A contagem vai no rótulo,
// separada por " · " ("Aguardando · 1"), e entra no nome acessível. Um grupo de chips rola na horizontal quando não cabe (quem usa dá o `overflow-x-auto`).
// Alterna por `aria-pressed`; a área de toque de 44 vem da classe `touch-hit` (globals.css), como no botão.
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface ChipProps extends Omit<ComponentProps<'button'>, 'type'> {
  active: boolean;
  /** Contagem mostrada depois do rótulo. */
  count?: number;
}

export function Chip({ active, count, className, children, ...props }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        'touch-hit inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-[13px]/none transition-colors',
        active ? 'border-transparent bg-action font-medium text-action-fg' : 'border-line text-muted hover:bg-surface-hover hover:text-fg',
        className,
      )}
      {...props}
    >
      {children}
      {count === undefined ? null : ` · ${count}`}
    </button>
  );
}
