'use client';

// Primeiro contato do agente (AGENT-01, plano "agentes com perfil"): o cartão `agent_naming` é desenhado como fala do agente, na mesma caixa da resposta
// (UI-07), e não como cartão neutro. Pendente, traz o campo do nome; a resposta vai a `POST /bots/:id/naming`, que grava o nome, fecha o cartão e abre a primeira
// rodada (o agente se apresenta e pergunta o objetivo). Respondido, fica só a fala; o aviso `agent_named` vira a linha "Nome definido". O nome novo chega ao
// cabeçalho pelo `onBotChange` do contexto da conversa e às listas pela releitura dos bots.
import { BOT_NAME_MAX, type AgentNamedCard, type AgentNamingCard, type Bot } from '@aion/shared';
import { Sparkles } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { refreshBots } from '@/components/bots/bots-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiErrorMessage, apiFetch } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useAgentCards } from './agent-card-context';
import { SystemLine } from './card-frame';

export function AgentNamingCardView({ card, cardId, botId }: { card: AgentNamingCard; cardId: string; botId: string }) {
  const { csrfToken } = useSession();
  const { onBotChange } = useAgentCards();
  const fieldId = useId();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const pending = card.status === 'pending' && !answered;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const chosen = name.trim();
    if (chosen === '') {
      setError('Escreva um nome.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const bot = await apiFetch<Bot>(`/api/bots/${botId}/naming`, { method: 'POST', body: { cardId, name: chosen }, csrfToken });
      setAnswered(true);
      onBotChange?.(bot);
      void refreshBots({ background: true });
    } catch (failure) {
      setError(apiErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="markdown rounded-lg border border-line bg-panel p-3.5">
      <p>Oi, acabei de chegar. Antes de começar: como você quer me chamar?</p>
      {pending ? (
        <>
          <p className="text-muted">Dá para trocar depois nos ajustes do agente, onde também fica a cor.</p>
          <form onSubmit={(event) => void submit(event)} className="mt-2 flex max-w-sm flex-col gap-1.5" noValidate>
            <label htmlFor={fieldId} className="text-sm text-fg">
              Nome do agente
            </label>
            <div className="flex gap-2">
              <Input
                id={fieldId}
                value={name}
                maxLength={BOT_NAME_MAX}
                autoComplete="off"
                aria-invalid={error !== null}
                aria-describedby={error ? `${fieldId}-erro` : undefined}
                onChange={(event) => setName(event.target.value)}
              />
              <Button type="submit" variant="primary" disabled={busy}>
                Definir nome
              </Button>
            </div>
            {error ? (
              <p id={`${fieldId}-erro`} role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
          </form>
        </>
      ) : null}
    </div>
  );
}

/** Linha "Nome definido: X" que abre a primeira rodada do agente depois do nome. */
export function AgentNamedLine({ card }: { card: AgentNamedCard }) {
  return <SystemLine icon={Sparkles} title={`Nome definido: ${card.name}`} />;
}
