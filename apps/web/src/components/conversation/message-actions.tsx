'use client';

// Barra de ações sob uma mensagem da conversa (phase 4, design "Barra de ações da mensagem"; F6 e F7): abaixo da bolha do dono (alinhada à direita) e da
// última bolha de texto de cada resposta do agente (à esquerda, na coluna de conteúdo). Leva Copiar (o texto exato: a mensagem do dono como digitada, a
// resposta em Markdown bruto) e, no fim da linha, o nome do modelo da resposta (`modelFullName`). A conversa do agente é linear (CONV-02): as versões,
// Editar e "Gerar outra resposta" eram só do Chat geral, que saiu no plano "agentes com perfil" (passo 8).
//
// Revelação: no desktop (regra em globals.css, `.message-actions`) ela aparece por opacidade ao passar o mouse ou com foco dentro da mensagem
// (`.message-group`), e `pinned` (a da última resposta) a mantém sempre visível; o espaço é reservado, então revelar não mexe no layout. No celular
// (phase 18, A16) a da mensagem do dono fica sempre visível e a da resposta só aparece se for a última (`pinned`) ou depois de o dono tocar nela (`open`,
// controlado por `thread.tsx`); a das outras respostas some sem reservar espaço.
import { Check, Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { modelFullName } from '@/components/models/model-label';
import { useModelEntry } from '@/components/models/use-models';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { useCopy } from './use-copy';

export interface MessageActionsProps {
  /** Texto que Copiar leva, exatamente como gravado (sem passar pelo DOM). */
  text: string;
  /** Lado da bolha: `end` para a mensagem do dono, `start` para a resposta do assistente. */
  align: 'start' | 'end';
  /** Id do modelo da resposta (a barra mostra o nome dele); nulo ou ausente não mostra nada (mensagem do dono ou resposta antiga). */
  model?: string | null;
  /** Sempre visível também no desktop (a barra da última resposta do assistente). */
  pinned?: boolean;
  /** Barra da resposta aberta por toque (celular): só a última resposta a mostra por padrão, e a dona do toque aparece (phase 18, A16). */
  open?: boolean;
  /** O que vem depois de Copiar: o "⋯" da mensagem que o agente começou (`ProactiveMessageMenu`). */
  extra?: ReactNode;
}

/**
 * O modelo da resposta no fim da barra: o nome completo `provedor/nome` (A28 da phase 17, `modelFullName`), com o `display_name` do provedor lido dos perfis persistidos (`useModelEntry`, sem consultar
 * o provedor). Até a entrada chegar, ou sem perfil, mostra o id local depois do prefixo, que é o próprio id gravado nos modelos do OpenCode Go.
 */
function ModelName({ model }: { model: string }) {
  const name = modelFullName(model, useModelEntry(model));
  return (
    <span title={name} className="min-w-0 max-w-[180px] truncate font-mono text-xs text-subtle">
      {name}
    </span>
  );
}

/** A linha de ações: Copiar, o que a mensagem tiver a mais e o modelo truncado, que encolhe até sumir antes do botão. */
export function MessageActions({ text, align, model = null, pinned = false, open = false, extra }: MessageActionsProps) {
  const { copied, copy } = useCopy();
  const label = copied ? 'Copiado' : 'Copiar';
  return (
    <div
      data-message-actions=""
      data-pinned={pinned ? '' : undefined}
      // Celular (`pointer-coarse`): a barra de uma resposta que não é a última some (`hidden`, sem reservar espaço) até o dono tocar nela; a da mensagem do dono (`end`) fica.
      // ponytail: no celular o leitor de tela só alcança a barra de uma resposta antiga depois de ativar a resposta, trocar por um botão "Ações" se isso pesar.
      className={cn('message-actions mt-1 flex min-w-0 items-center gap-1', align === 'end' ? 'justify-end' : 'justify-start', align === 'start' && !pinned && !open && 'pointer-coarse:hidden')}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={label} onClick={() => void copy(text)}>
            {copied ? <Check className="size-4" strokeWidth={1.5} aria-hidden /> : <Copy className="size-4" strokeWidth={1.5} aria-hidden />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {extra}
      {model ? <ModelName model={model} /> : null}
      <span role="status" className="sr-only">
        {copied ? 'Mensagem copiada' : ''}
      </span>
    </div>
  );
}
