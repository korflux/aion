'use client';

// Drawer inferior do kit (design.md: "Seletor de modelo e popovers grandes viram drawer inferior no mobile"; M4 do plano do celular: as folhas substituem selects e menus),
// sobre o Dialog do Radix: foco preso, fecha com Esc e ao tocar fora, devolve o foco ao gatilho. Sobe por
// `transform` (250 ms, --ease-drawer) e respeita a safe area. O conteúdo é uma coluna: quem usa decide o que fica
// fixo no topo e na base e o que rola. A altura segue o conteúdo, até 85 dvh; quem precisa de altura fixa (o seletor de modelo, com busca e lista longa) passa
// a própria em `className`. A alça no topo é só visual: fechar é por toque fora, Esc ou um botão do conteúdo.
//
// Peças do conteúdo (BottomSheet e SheetOption do catálogo, `docs/identidade/telas/12-celular-e-app.html`, "Navegação e folhas"): `SheetHeader` (título 15/600 e
// ajuda 13), `SheetOptions` (a coluna que rola), `SheetOption` (linha de 48 com ícone de 20, rótulo 14, detalhe opcional 13 em uma linha, check quando
// selecionada e perigo em `danger`) e `SheetSeparator`. Toda folha de escolha ou de ações usa estas peças, nunca botões soltos.
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export const BottomSheet = DialogPrimitive.Root;
export const BottomSheetTrigger = DialogPrimitive.Trigger;
export const BottomSheetClose = DialogPrimitive.Close;

export interface BottomSheetContentProps extends Omit<ComponentProps<typeof DialogPrimitive.Content>, 'title'> {
  /** Nome acessível do drawer (leitores de tela anunciam); não é exibido. */
  title: string;
  children: ReactNode;
}

export function BottomSheetContent({ title, className, children, ...props }: BottomSheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/60 data-[state=closed]:animate-[overlay-out_150ms_var(--ease-out)_forwards] data-[state=open]:animate-[overlay-in_200ms_var(--ease-out)]" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        className={cn(
          'fixed inset-x-0 bottom-0 z-[60] flex max-h-[85dvh] flex-col overflow-hidden rounded-t-lg border-t border-line bg-surface grad-sheen pb-[env(safe-area-inset-bottom)]',
          'data-[state=closed]:animate-[sheet-out_200ms_var(--ease-drawer)_forwards] data-[state=open]:animate-[sheet-in_250ms_var(--ease-drawer)]',
          className,
        )}
        {...props}
      >
        <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
        <div aria-hidden className="mx-auto mt-2 mb-3 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Título visível da folha (15/600) e a ajuda opcional (13, `muted`). O nome acessível continua no `title` de `BottomSheetContent`; este é só visual. */
export function SheetHeader({ title, description, className }: { title: ReactNode; description?: ReactNode; className?: string }) {
  return (
    <div className={cn('shrink-0 px-4 pt-1 pb-2', className)}>
      <p aria-hidden className="text-section-title text-fg [overflow-wrap:anywhere]">
        {title}
      </p>
      {description ? <p className="text-[13px]/5 text-muted">{description}</p> : null}
    </div>
  );
}

/** Coluna das opções: a parte da folha que rola quando a lista passa da altura. */
export function SheetOptions({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex min-h-0 flex-col overflow-y-auto px-2 pb-3', className)} {...props} />;
}

/** Divisória entre grupos de opções da mesma folha. */
export function SheetSeparator() {
  return <div role="separator" className="mx-2 my-1.5 shrink-0 border-t border-line" />;
}

interface SheetOptionOwnProps {
  /** Ícone de 20 (os do Lucide são medidos aqui) ou a Faísca do agente no tamanho que a folha pede; decorativo: o nome vem do rótulo. */
  icon: ReactNode;
  label: ReactNode;
  /** Uma linha de detalhe abaixo do rótulo, cortada com reticências. */
  detail?: ReactNode;
  /** Opção escolhida numa lista de escolha única: mostra o check e leva `aria-current`. */
  selected?: boolean;
  /** Ação destrutiva (Excluir, Negar sempre): rótulo e ícone em `danger`. */
  danger?: boolean;
  /** O que fica à direita quando a opção não está selecionada (uma seta que abre outra folha, por exemplo). */
  end?: ReactNode;
}

const OPTION_CLASS = 'flex min-h-12 w-full shrink-0 items-center gap-3 rounded-md px-2 py-1 text-left hover:bg-surface-hover active:bg-selected disabled:pointer-events-none disabled:opacity-50';

function OptionBody({ icon, label, detail, selected, danger, end, labelId, detailId }: SheetOptionOwnProps & { labelId: string; detailId: string }) {
  return (
    <>
      <span aria-hidden className={cn('flex min-w-5 shrink-0 items-center justify-center [&>.lucide]:size-5', danger ? 'text-danger' : 'text-muted')}>
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={labelId} className={cn('text-sm font-medium', danger ? 'text-danger' : 'text-fg')}>
          {label}
        </span>
        {detail ? (
          <span id={detailId} className="truncate text-[13px]/[18px] text-muted">
            {detail}
          </span>
        ) : null}
      </span>
      {selected ? <Check aria-hidden className="size-5 shrink-0 text-fg" strokeWidth={2} /> : end}
    </>
  );
}

/**
 * Linha da folha (SheetOption): botão por padrão, ou link com `href` (navegar para outra tela). Altura mínima de 48, o mesmo alvo da linha de lista. O nome
 * acessível é o rótulo (ou o `aria-label` dado) e o detalhe é a descrição, para o nome continuar curto e estável. Fechar a folha ao escolher é de quem usa (no
 * `onClick`).
 */
export function SheetOption({ icon, label, detail, selected, danger, end, className, href, ...props }: SheetOptionOwnProps & Omit<ComponentProps<'button'>, 'children'> & { href?: string }) {
  const id = useId();
  const labelId = `${id}-rotulo`;
  const detailId = `${id}-detalhe`;
  const naming = {
    'aria-labelledby': props['aria-label'] === undefined ? labelId : undefined,
    'aria-describedby': detail ? detailId : undefined,
    'aria-current': selected ? ('true' as const) : undefined,
  };
  const body = <OptionBody icon={icon} label={label} detail={detail} selected={selected} danger={danger} end={end} labelId={labelId} detailId={detailId} />;
  if (href !== undefined) {
    return (
      <Link href={href} {...naming} aria-label={props['aria-label']} onClick={props.onClick as ComponentProps<typeof Link>['onClick']} className={cn(OPTION_CLASS, className)}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" {...naming} className={cn(OPTION_CLASS, className)} {...props}>
      {body}
    </button>
  );
}
