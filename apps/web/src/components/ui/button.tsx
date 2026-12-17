// Botão base do kit: variantes primário, secundário, ghost e perigo. Medidas do padrão (Button e IconButton em `docs/identidade/telas/12-celular-e-app.html`,
// regra "Tamanho e toque"; Button e IconButton do catálogo do web, `13-web.html`): no desktop 36 (md), 32 (sm, denso) e ícone 36; no celular (abaixo de 768 px) 40, 36 (densa, cartões e folhas) e ícone 40, sempre com área
// de toque de 44 pela classe `touch-hit` (globals.css), que estende o alvo de forma invisível sem mudar o desenho. Ícone sozinho EXIGE `aria-label`.
// Altura passada em `className` (`h-*` ou `size-*` sem prefixo) vale em todas as larguras e substitui a do tamanho: sem isso, a altura do celular do tamanho
// (`max-md:h-10`) venceria a da tela, porque o tailwind-merge não junta classes com variantes diferentes. Altura por container query (`@max-2xl/panel:size-10`,
// cabeçalho do doc no painel) segue a largura do container, não a da janela: o botão mantém a altura do desktop e perde só a do celular.
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'touch-hit inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-action text-action-fg hover:bg-action/90 active:bg-action/80',
        secondary: 'border border-line bg-surface text-fg hover:bg-surface-hover active:bg-selected',
        ghost: 'text-muted hover:bg-surface-hover hover:text-fg active:bg-selected',
        danger: 'text-danger hover:bg-danger-soft active:bg-danger-soft',
      },
      size: {
        md: 'px-4',
        sm: 'px-3',
        icon: '',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

/** Altura de cada tamanho: desktop e, com `max-md:`, celular. Separada de `buttonVariants` para sair inteira quando a tela dá a própria altura. */
const HEIGHTS = {
  md: ['h-9', 'max-md:h-10'],
  sm: ['h-8', 'max-md:h-9'],
  icon: ['size-9', 'max-md:size-10'],
} as const;

/** A tela deu a própria altura (`h-11`, `size-6`, `h-auto`)? `min-h-*` e alturas só de uma largura (`max-md:h-12`) não contam. */
const OWN_HEIGHT = /(?:^|\s)(?:h|size)-/;

/** A altura segue um container (`@max-2xl/panel:size-10`)? */
const CONTAINER_HEIGHT = /(?:^|\s)@[^\s:]*:(?:h|size)-/;

/** Classes de altura do tamanho, sem as que a tela substitui. */
function heightOf(size: keyof typeof HEIGHTS, className: string | undefined): string | null {
  if (className !== undefined && OWN_HEIGHT.test(className)) return null;
  const [desktop, mobile] = HEIGHTS[size];
  return className !== undefined && CONTAINER_HEIGHT.test(className) ? desktop : `${desktop} ${mobile}`;
}

/**
 * Botão flutuante da tela (FloatingButton do padrão do celular): criar ou editar numa tela de leitura, um por tela. Pílula de 44, ícone e nome 14/500,
 * `shadow-float`, 16 px da borda direita e 16 acima da barra inferior (`--tabbar-bottom` + 60 da barra). Use com `variant="primary"`.
 * `FLOATING_BUTTON_MOBILE` é o mesmo só abaixo de 768 px, para o botão que no desktop fica no fluxo da página. As classes são literais para o Tailwind gerá-las.
 */
export const FLOATING_BUTTON = 'fixed right-4 bottom-[calc(var(--tabbar-bottom)+76px)] z-20 h-11 rounded-full pl-3.5 pr-4 shadow-float';
export const FLOATING_BUTTON_MOBILE =
  'max-md:fixed max-md:right-4 max-md:bottom-[calc(var(--tabbar-bottom)+76px)] max-md:z-20 max-md:h-11 max-md:rounded-full max-md:pl-3.5 max-md:pr-4 max-md:shadow-float';

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Renderiza o filho (ex.: um Link) com o estilo do botão. */
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, type = 'button', ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  return <Component type={asChild ? undefined : type} className={cn(buttonVariants({ variant, size }), heightOf(size ?? 'md', className), className)} {...props} />;
}
