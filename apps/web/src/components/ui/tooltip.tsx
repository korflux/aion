'use client';

// Tooltip do kit sobre Radix (acessível por teclado e leitor de tela). Aparece após 400 ms, como no design,
// e usa só transform/opacity com origem no gatilho. `Kbd` mostra o atalho dentro da dica.
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export const TooltipProvider = ({ delayDuration = 400, ...props }: ComponentProps<typeof TooltipPrimitive.Provider>) => (
  <TooltipPrimitive.Provider delayDuration={delayDuration} {...props} />
);
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({ className, sideOffset = 8, ...props }: ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          'z-[70] origin-(--radix-tooltip-content-transform-origin) rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-fg',
          'animate-[tooltip-in_150ms_var(--ease-out)]',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}

/** Atalho de teclado dentro da dica ("Abrir painel de agentes Ctrl+B"; regra "Ícones e dicas" do catálogo do web). Decorativo: o atalho vai em `aria-keyshortcuts`. */
export function Kbd({ children }: { children: string }) {
  return (
    <kbd aria-hidden className="ml-1.5 rounded-sm border border-line px-1 font-sans text-xs font-normal text-muted">
      {children}
    </kbd>
  );
}
