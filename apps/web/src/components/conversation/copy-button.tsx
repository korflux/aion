'use client';

// "Copiar" de uma mensagem da conversa (F6 da phase 4): leva o texto exato, sem passar pelo DOM. Só no desktop, onde aparece por opacidade com o mouse ou o foco na mensagem (regra em
// globals.css, `.message-actions` dentro de `.message-group`); no celular a resposta tem "Copiar resposta" no "⋯" e o texto do dono se copia pela seleção do aparelho.
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { useCopy } from './use-copy';

export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const { copied, copy } = useCopy();
  const name = copied ? 'Copiado' : label;
  return (
    <span data-message-actions="" className={cn('message-actions shrink-0 max-md:hidden', className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={name} onClick={() => void copy(text)}>
            {copied ? <Check className="size-4" strokeWidth={1.5} aria-hidden /> : <Copy className="size-4" strokeWidth={1.5} aria-hidden />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
      <span role="status" className="sr-only">
        {copied ? 'Mensagem copiada' : ''}
      </span>
    </span>
  );
}
