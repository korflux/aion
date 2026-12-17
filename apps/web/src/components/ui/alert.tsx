// Aviso de estado do kit (Alert do padrão do celular): erro de carga, aviso de informação e sem conexão. Quadro de raio 10 com o fundo `-soft` do tom, ícone e
// título na cor do tom, texto de 13 e uma ação opcional ("Tentar novamente"). O tom `danger` é anunciado (`role="alert"`); os outros são texto estático.
// Info usa o cinza neutro: o azul da marca não marca estado (UI-06).
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type AlertTone = 'danger' | 'warning' | 'info';

const TONES: Record<AlertTone, { box: string; title: string; icon: typeof Info }> = {
  danger: { box: 'border-danger/40 bg-danger-soft', title: 'text-danger', icon: CircleAlert },
  warning: { box: 'border-warning/40 bg-warning-soft', title: 'text-warning', icon: TriangleAlert },
  info: { box: 'border-line bg-surface', title: 'text-fg', icon: Info },
};

export function Alert({ tone, title, children, action, className }: { tone: AlertTone; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  const { box, title: titleTone, icon: Icon } = TONES[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : undefined} className={cn('flex gap-3 rounded-md border p-3', box, className)}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', titleTone)} strokeWidth={1.5} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className={cn('text-sm font-semibold', titleTone)}>{title}</p>
        {children ? <div className="text-[13px]/5 text-muted">{children}</div> : null}
        {action ? <div className="mt-1.5">{action}</div> : null}
      </div>
    </div>
  );
}
