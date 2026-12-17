// Blocos de lista do kit (SectionLabel e grupo do ListRow no padrão do celular, `docs/identidade/telas/12-celular-e-app.html`, regra "Blocos"): o conteúdo em
// blocos com fundo `bg-surface`, linhas separadas por borda e o rótulo do bloco em caixa alta acima, para o olho achar rápido. As medidas valem abaixo de
// 768 px; no desktop cada tela mantém a própria densidade (quem usa decide com `className`).
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Rótulo de bloco: 12/600 em caixa alta, `text-subtle`, 20 px acima e 6 abaixo; `action` é um link de 13 à direita ("Ver todas"). `as` escolhe o nível do título
 * (`h2` por padrão), para a página manter a hierarquia certa.
 */
export function SectionLabel({ children, action, as: Heading = 'h2', className, id }: { children: ReactNode; action?: ReactNode; as?: 'h2' | 'h3' | 'p'; className?: string; id?: string }) {
  return (
    <div className={cn('mt-5 mb-1.5 flex items-center justify-between gap-3 first:mt-0', className)}>
      <Heading id={id} className="text-xs/4 font-semibold uppercase tracking-[0.04em] text-subtle">
        {children}
      </Heading>
      {action ? <span className="shrink-0 text-[13px]/5">{action}</span> : null}
    </div>
  );
}

/** Grupo de linhas: lista com fundo `bg-surface`, raio 10, borda e uma borda entre as linhas. */
export function ListGroup({ className, ...props }: ComponentProps<'ul'>) {
  return <ul className={cn('divide-y divide-line overflow-hidden rounded-md border border-line bg-surface', className)} {...props} />;
}

/** Esqueleto de lista (regra "Estados de tela": carregando é a forma da lista, sem spinner no meio): `rows` linhas de 56 com círculo de 40 e duas barras. */
export function ListSkeleton({ label, rows = 5, className }: { label: string; rows?: number; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={cn('divide-y divide-line overflow-hidden rounded-md border border-line bg-surface', className)}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex h-14 items-center gap-3 px-3">
          <div className="size-10 shrink-0 animate-pulse rounded-full bg-selected" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="h-3 w-2/5 animate-pulse rounded-full bg-selected" />
            <div className="h-2.5 w-3/4 animate-pulse rounded-full bg-selected" />
          </div>
        </div>
      ))}
    </div>
  );
}
