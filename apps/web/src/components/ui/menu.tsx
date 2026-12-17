'use client';

// Menu de ações do kit (Menu do catálogo do web, `13-web.html`: substitui a folha de baixo no desktop), sobre o DropdownMenu do Radix: abre junto do botão
// por clique, Enter, Espaço ou seta para baixo, navega por setas, fecha com Esc e devolve o foco ao gatilho. Mínimo de 240 px, linhas de 36 (48 no celular),
// raio 10 e `shadow-float`. A ação destrutiva vem por último, depois de um `MenuSeparator`, com `danger` (e reticências no nome quando confirma: "Excluir doc…").
import * as MenuPrimitive from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/** Menu não modal: mantém a página acessível sem aria-hidden em controles focáveis; Radix continua gerindo setas, Esc e retorno ao gatilho. */
export function Menu(props: ComponentProps<typeof MenuPrimitive.Root>) {
  return <MenuPrimitive.Root modal={false} {...props} />;
}
export const MenuTrigger = MenuPrimitive.Trigger;

/** Superfície flutuante em portal com os tokens e a animação comuns aos menus de ação. */
export function MenuContent({ className, sideOffset = 4, align = 'end', ...props }: ComponentProps<typeof MenuPrimitive.Content>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        className={cn(
          'z-[70] min-w-60 origin-(--radix-dropdown-menu-content-transform-origin) rounded-md border border-line bg-surface p-1 shadow-float',
          'animate-[popover-in_150ms_var(--ease-out)]',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

/** Ação com estados de teclado e desabilitado geridos pelo Radix; asChild preserva links nativos de navegação e download. `danger`: a ação destrutiva. */
export function MenuItem({ className, danger = false, ...props }: ComponentProps<typeof MenuPrimitive.Item> & { danger?: boolean }) {
  return (
    <MenuPrimitive.Item
      className={cn(
        'flex h-9 cursor-default select-none items-center gap-2 rounded-md px-2 text-sm text-fg outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-hover max-md:h-12',
        danger && 'text-danger data-[highlighted]:bg-danger-soft',
        className,
      )}
      {...props}
    />
  );
}

/** Linha que separa grupos de ações; antes da destrutiva, sempre. */
export function MenuSeparator({ className, ...props }: ComponentProps<typeof MenuPrimitive.Separator>) {
  return <MenuPrimitive.Separator className={cn('-mx-1 my-1 h-px bg-line', className)} {...props} />;
}

/** Escolha única dentro do menu ("Para" do Início): o grupo guarda o valor e o Radix anuncia `menuitemradio` com `aria-checked`. */
export const MenuRadioGroup = MenuPrimitive.RadioGroup;

/** Opção do grupo, com o visto à esquerda quando escolhida (o espaço fica reservado nas outras, para os nomes alinharem). */
export function MenuRadioItem({ className, children, ...props }: ComponentProps<typeof MenuPrimitive.RadioItem>) {
  return (
    <MenuPrimitive.RadioItem
      className={cn(
        'flex min-h-9 cursor-default select-none items-center gap-2 rounded-md px-2 py-1 text-sm text-fg outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-hover max-md:min-h-12',
        className,
      )}
      {...props}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        <MenuPrimitive.ItemIndicator>
          <Check className="size-4" strokeWidth={2} aria-hidden />
        </MenuPrimitive.ItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}
