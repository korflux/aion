'use client';

// "Agentes proativos" em Configurações → Proatividade (tela "Ajustes" de `docs/identidade/telas/18-cuidar-do-assunto-ui.html`): a chave de cada agente ativo, por baixo da geral.
// Grava na hora, e o servidor devolve a lista como ficou. Desligar um cancela só o que ele acompanha.
import type { ProactiveBots } from '@aion/shared';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { fetchProactiveBots, saveProactiveBot } from '@/components/settings/settings-api';
import { Button } from '@/components/ui/button';
import { ListGroup, ListSkeleton } from '@/components/ui/list';
import { Switch } from '@/components/ui/switch-track';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; bots: ProactiveBots['bots'] };

export function ProactiveAgents() {
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);

  const read = useCallback(() => {
    fetchProactiveBots().then(
      ({ bots }) => setLoad({ status: 'ready', bots }),
      (error: unknown) => setLoad({ status: 'error', message: apiErrorMessage(error) }),
    );
  }, []);
  useEffect(read, [read]);

  async function toggle(botId: string, proactive: boolean) {
    if (busy !== null) return;
    setBusy(botId);
    try {
      setLoad({ status: 'ready', bots: (await saveProactiveBot(botId, proactive, csrfToken)).bots });
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  if (load.status === 'loading') return <ListSkeleton label="Carregando os agentes" rows={2} />;
  if (load.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          {load.message}
        </p>
        <Button onClick={read}>Tentar novamente</Button>
      </div>
    );
  }
  return <ProactiveAgentList bots={load.bots} busy={busy} onToggle={(id, proactive) => void toggle(id, proactive)} />;
}

/** A lista com os dados lidos; separada da leitura para o teste desenhar os dois estados. */
export function ProactiveAgentList({ bots, busy, onToggle }: { bots: ProactiveBots['bots']; busy: string | null; onToggle: (botId: string, proactive: boolean) => void }) {
  if (bots.length === 0) return <p className="text-sm text-muted">Nenhum agente ativo ainda.</p>;
  return (
    <ListGroup>
      {bots.map((bot) => (
        <li key={bot.id} className="relative flex min-h-14 items-center gap-3 px-3 py-1.5 hover:bg-surface-hover">
          <BotAvatar owner={{ name: bot.name, color: bot.color }} size={32} still />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-fg">{bot.name}</span>
            <span className="text-[13px]/[18px] text-muted">{bot.proactive ? 'Puxa conversa quando ajuda' : 'Só responde quando você chama'}</span>
          </span>
          <Switch checked={bot.proactive} busy={busy === bot.id} label={`Proatividade de ${bot.name}`} onToggle={() => onToggle(bot.id, !bot.proactive)} className="-mr-1" />
        </li>
      ))}
    </ListGroup>
  );
}
