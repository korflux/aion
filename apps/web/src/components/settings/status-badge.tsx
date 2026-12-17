// Selo de estado do kit (Tag do padrão do celular e do web, `docs/identidade/telas/12-celular-e-app.html` e `13-web.html`): pílula de 20 px, texto 12/500, ponto de
// 6 px na cor do texto e fundo `-soft` do estado. É o selo único do app: estado de tarefa, conta, agente, execução e aprovação. O tom `neutral` (fundo `--bg-selected`,
// texto `--text-muted`, nunca `--text-subtle` sobre esse fundo) é o de um estado sem juízo, como "Uso anônimo" da Pesquisa na web. Sem tom azul: o azul da marca não
// marca estado (UI-06). `pulse` faz o ponto pulsar (estado em andamento, como "Trabalhando"); o movimento reduzido o para pela regra global.
import type { ConnectorAccountStatus } from '@aion/shared';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral';

const TONES: Record<BadgeTone, string> = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  neutral: 'bg-selected text-muted',
};

export interface StatusBadgeProps extends ComponentProps<'span'> {
  tone: BadgeTone;
  /** Ponto pulsante, para estado em andamento. */
  pulse?: boolean;
}

export function StatusBadge({ tone, pulse = false, className, children, ...props }: StatusBadgeProps) {
  return (
    <span className={cn('inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs/4 font-medium', TONES[tone], className)} {...props}>
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full bg-current', pulse && 'animate-[pulse-dot_1.2s_linear_infinite]')} />
      {children}
    </span>
  );
}

/**
 * Texto e tom de cada um dos quatro estados de uma conta do conector (phase 13, CONN-02). É a fonte única: a tela de Conexões (`connector-settings.tsx`) e a seção só leitura do editor do bot
 * (`bot-connector-accounts.tsx`) mostram o mesmo selo pela mesma tabela, então mudar um texto ou um tom é uma edição só. O estado é sempre dito em texto, nunca só pela cor.
 */
const ACCOUNT_STATUS: Record<ConnectorAccountStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'Ativa', tone: 'success' },
  pending: { label: 'Pendente', tone: 'warning' },
  attention: { label: 'Requer atenção', tone: 'danger' },
  // Sem juízo de cor: não é uma falha da conta, é a conta que o Composio não lista mais (removida lá ou chave trocada). Ela mantém o nome e a liberação, mas a execução nela é recusada,
  // então o selo avisa em vez de esconder a conta; o texto da linha explica o efeito.
  disconnected: { label: 'Desconectada', tone: 'neutral' },
};

/** Selo do estado de uma conta do conector, com o texto e o tom da tabela única acima. */
export function ConnectorAccountStatusBadge({ status }: { status: ConnectorAccountStatus }) {
  const { label, tone } = ACCOUNT_STATUS[status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}
