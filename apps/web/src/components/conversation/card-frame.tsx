'use client';

// As formas do que o sistema conta na conversa, num arquivo só para os cartões usarem a MESMA forma sem se importarem em círculo:
//   - `NeedCard`: a moldura FORTE, só para o que espera o dono ou parou o trabalho (C8 do plano da conversa: aprovação pendente, falha, limite). Única borda colorida e única com Faísca.
//   - `SystemCard`: o CARTÃO neutro, para o que pede uma escolha mas já vale ou pode esperar (rotina criada ou alterada, cofre): `--bg-surface` com borda fina; o tom só pinta a legenda
//     (e a borda, no celular).
//   - `ChangeLine`: uma linha de "O que mudou", no pé da resposta que a causou (memória, Alma, assunto, aprovação respondida).
//   - `SystemLine`: a LINHA solta, para o que só informa e não pertence a uma resposta (execução interrompida, rotina perdida, avisos): ícone, texto e link, sem moldura.
// Todas são `<section aria-label>`, uma região para o leitor de tela.
//
// Todo ícone da legenda leva `data-icon` com o nome do componente do ícone (`ShieldCheck`, `CalendarClock`...), o gancho do E2E para saber qual ícone saiu sem depender da classe do
// desenho (A32); o mesmo vale para o `EmptyState` e para os giros de espera (`data-icon="LoaderCircle"`).
//
// Movimento (F7 da phase 5): só a Faísca do que espera o dono (`NeedCard` em `warning`) se mexe; a da falha fica parada, para o histórico não ter vários laços durante a rolagem.
import type { Bot } from '@aion/shared';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { cn } from '@/lib/cn';

export type CardTone = 'bot' | 'warning' | 'danger';

/** Cor do título do cartão por tom: neutro por padrão; só aviso e erro ganham cor, no texto e no ícone (nunca em fundo; a borda só no celular, `TONE_BORDER`). */
const TONE_TEXT: Record<CardTone, string> = {
  bot: 'text-muted',
  warning: 'text-warning',
  danger: 'text-danger',
};

/** Borda do cartão no celular: o tom marca o cartão inteiro, para o que pede decisão se destacar na rolagem. */
const TONE_BORDER: Record<CardTone, string> = {
  bot: '',
  warning: 'max-md:border-warning/40',
  danger: 'max-md:border-danger/40',
};

/** Contêiner do cartão neutro. `actions` fica à direita do corpo e, no celular ou sem espaço, na linha de baixo. */
export function SystemCard({ icon: Icon, title, tone = 'bot', actions, children }: { icon: LucideIcon; title: string; tone?: CardTone; actions?: ReactNode; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex w-full flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-line bg-surface px-3.5 py-3 max-md:gap-y-2.5',
        TONE_BORDER[tone],
        'animate-[card-in_150ms_var(--ease-out)]',
      )}
    >
      {/* Largura-base de 16 rem: se o corpo e as ações não cabem lado a lado, as ações descem para a linha de baixo. */}
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className={cn('mb-1 flex items-center gap-1.5 text-xs font-medium max-md:text-sm max-md:font-semibold', TONE_TEXT[tone])}>
          <Icon className="size-3.5 shrink-0" strokeWidth={1.5} data-icon={Icon.displayName} aria-hidden />
          {title}
        </p>
        <div className="text-sm text-fg [overflow-wrap:anywhere] max-md:text-[13px]/[18px]">{children}</div>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2 max-md:basis-full">{actions}</div> : null}
    </section>
  );
}

/**
 * A linha discreta de um aviso informativo. `actions` (Desfazer, Ver tarefa) ficam na mesma linha do título; `children` é o detalhe, recuado sob o ícone. Sem animação de
 * entrada nem fundo: o aviso não compete com a resposta. O tom pinta só o texto, como no cartão.
 */
export function SystemLine({
  icon: Icon,
  title,
  tone = 'bot',
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  tone?: CardTone;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section aria-label={title} className="w-full text-sm text-muted">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className={cn('flex min-w-0 items-center gap-2 text-sm', TONE_TEXT[tone])}>
          <Icon className="size-4 shrink-0" strokeWidth={1.5} data-icon={Icon.displayName} aria-hidden />
          <span className="[overflow-wrap:anywhere]">{title}</span>
        </p>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="mt-1 pl-6 text-xs text-muted [overflow-wrap:anywhere]">{children}</div> : null}
    </section>
  );
}

/**
 * O que espera o dono ou parou o trabalho (C8): aprovação pendente, falha e limite atingido. É a única moldura colorida da conversa, com a Faísca e o título grande. `label` é o nome da
 * região para o leitor de tela; `title`, o que se lê.
 */
export function NeedCard({
  label,
  title,
  detail,
  tone,
  bot,
  actions,
  children,
}: {
  label: string;
  title: ReactNode;
  detail: ReactNode;
  tone: 'warning' | 'danger';
  bot: Bot;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const waiting = tone === 'warning';
  return (
    <section aria-label={label} className={cn('w-full animate-[card-in_150ms_var(--ease-out)] rounded-lg border-[1.5px] bg-surface p-3.5 text-sm text-fg', waiting ? 'border-warning' : 'border-danger')}>
      <div className="flex items-center gap-2.5">
        <BotAvatar owner={bot} size={32} state={waiting ? 'waiting' : 'error'} still={!waiting} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px]/5 font-semibold [overflow-wrap:anywhere]">{title}</p>
          <p className={cn('text-[13px]/[18px]', waiting ? 'text-warning' : 'text-danger')}>{detail}</p>
        </div>
      </div>
      {children ? <div className="mt-2.5 [overflow-wrap:anywhere]">{children}</div> : null}
      {actions ? <div className="mt-3.5 flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}

/** Ação em texto de uma linha de mudança (Desfazer, Ver etapas, Abrir). */
export const CHANGE_ACTION = 'inline-flex min-h-9 shrink-0 items-center rounded-md px-0.5 text-[13px] font-medium text-info hover:underline disabled:opacity-50 max-md:min-h-11';

/** Uma linha de "O que mudou", no pé da resposta (C6): ícone, uma frase e a ação. `label` é o nome da região. */
export function ChangeLine({ icon: Icon, label, actions, children }: { icon: LucideIcon; label: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex min-h-10 w-full items-center gap-2.5 text-[13px]/[18px] text-muted max-md:min-h-11">
      <Icon className="size-4 shrink-0" strokeWidth={1.5} data-icon={Icon.displayName} aria-hidden />
      <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">{children}</div>
      {actions ? <div className="flex shrink-0 items-center gap-3">{actions}</div> : null}
    </section>
  );
}
