'use client';

// Linha "Vai acompanhar" (P3 do plano da proatividade), a forma de antes dos assuntos com etapas (`topic-card.tsx`), que continua nas conversas antigas: o agente anotou que volta a um assunto que o dono contou. "Desfazer" cancela o acompanhamento; o estado final
// chega pelo SSE, e a linha já o mostra com a resposta da própria chamada. Depois de o agente voltar ao assunto (ou de o prazo passar) só fica o texto.
import type { FollowUpCard } from '@aion/shared';
import { Clock } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { cancelFollowUp } from '@/components/agent/agent-api';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/api-client';
import { formatNextRun } from '@/lib/format';
import { useSession } from '@/lib/session-context';
import { SystemLine } from './card-frame';

export function FollowUpCardView({ card, botId }: { card: FollowUpCard; botId: string }) {
  const { csrfToken } = useSession();
  const timeZone = useOwnerTimeZone();
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const status = cancelled ? 'cancelled' : card.status;

  async function cancel() {
    if (busy) return;
    setBusy(true);
    try {
      await cancelFollowUp(botId, card.followUpId, csrfToken);
      setCancelled(true);
    } catch (error) {
      toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SystemLine
      icon={Clock}
      title={status === 'cancelled' ? 'Acompanhamento cancelado' : `Vai acompanhar: ${card.subject}, ${formatNextRun(card.dueAt, timeZone)}`}
      actions={
        status === 'pending' ? (
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Desfazer acompanhamento: ${card.subject}`} onClick={() => void cancel()}>
            Desfazer
          </Button>
        ) : null
      }
    />
  );
}
