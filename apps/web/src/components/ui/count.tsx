// Contador de pendências do kit (Count do padrão do celular e do web): círculo de 18 px em `--warning`, número 12/600 em `--action-fg`, alargando em pílula
// com dois dígitos ou "9+" (`badgeText`). É decorativo (`aria-hidden`): quem o usa põe o número no nome acessível do controle. Usado na barra inferior, na barra
// de ícones do desktop e no botão do perfil da conversa; `className` posiciona e dá o anel na cor do fundo de quem o envolve.
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export function Count({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      aria-hidden
      className={cn('flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-warning px-1 text-xs/none font-semibold text-action-fg', className)}
      {...props}
    />
  );
}
