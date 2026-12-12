'use client';

// Linha "Alma atualizada" (A16 do plano "agentes com perfil"): o agente reescreveu a própria Alma. Em `applied` mostra o diff resumido, "Ver" (a página da
// Alma) e "Desfazer", que restaura o texto de antes como versão nova do dono. Com o aprendizado automático desligado o cartão nasce `proposed`: a mesma linha
// com "Aplicar" e "Descartar". Desfazer e aplicar só valem enquanto a Alma está na versão do cartão; quando a versão atual (do contexto da conversa) já é
// outra, a linha diz "Já mudou depois" em vez de oferecer um clique que o servidor recusaria (`SOUL_CONFLICT`), e o mesmo texto aparece se o conflito vier
// na resposta. O estado final chega pelo SSE; a linha já o mostra com a resposta da própria chamada.
import { SOUL_MAX_CHARS, type SoulCard } from '@aion/shared';
import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MemoryDiff } from '@/components/memory/memory-diff';
import { applySoulProposal, dismissSoulProposal, undoSoulCard } from '@/components/memory/memory-api';
import { StatusBadge } from '@/components/settings/status-badge';
import { Button } from '@/components/ui/button';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useAgentCards } from './agent-card-context';
import { SystemLine } from './card-frame';

type Outcome = 'undone' | 'applied' | 'dismissed' | 'conflict';

export function SoulCardView({ card, cardId, botId }: { card: SoulCard; cardId: string; botId: string }) {
  const { csrfToken } = useSession();
  const { soulVersion } = useAgentCards();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const proposed = card.status === 'proposed' && outcome === null;
  // A versão que a ação exige: a gravada pelo agente (desfazer) ou a de antes da proposta (aplicar).
  const expected = card.status === 'proposed' ? card.previousVersion : card.version;
  const superseded = outcome === 'conflict' || (soulVersion !== undefined && expected !== null && soulVersion !== expected);

  async function run(action: 'undo' | 'apply' | 'dismiss') {
    if (busy) return;
    setBusy(true);
    try {
      if (action === 'undo') await undoSoulCard(botId, cardId, csrfToken);
      else if (action === 'apply') await applySoulProposal(botId, cardId, csrfToken);
      else await dismissSoulProposal(botId, cardId, csrfToken);
      setOutcome(action === 'undo' ? 'undone' : action === 'apply' ? 'applied' : 'dismissed');
      toast(action === 'undo' ? 'Mudança na Alma desfeita' : action === 'apply' ? 'Mudança aplicada à Alma' : 'Proposta descartada');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SOUL_CONFLICT') setOutcome('conflict');
      else toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setBusy(false);
    }
  }

  const status = outcome === 'conflict' ? null : (outcome ?? card.status);
  const actions =
    status === 'undone' ? (
      <StatusBadge tone="neutral">Desfeita</StatusBadge>
    ) : status === 'dismissed' ? (
      <StatusBadge tone="neutral">Descartada</StatusBadge>
    ) : superseded && (proposed || status === 'applied') ? (
      <span className="text-xs text-muted">Já mudou depois</span>
    ) : proposed ? (
      <>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run('apply')}>
          Aplicar
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run('dismiss')}>
          Descartar
        </Button>
      </>
    ) : (
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run('undo')}>
        Desfazer
      </Button>
    );

  return (
    <SystemLine icon={Sparkles} title={card.status === 'proposed' ? 'Mudança proposta na Alma' : 'Alma atualizada'} actions={actions}>
      {card.preview.length > 0 ? <MemoryDiff lines={card.preview} label="Mudanças na Alma" /> : null}
      <p className="mt-1 text-xs text-subtle">
        +{card.added} −{card.removed} {card.added + card.removed === 1 ? 'linha' : 'linhas'} · {card.size.toLocaleString('pt-BR')} /{' '}
        {SOUL_MAX_CHARS.toLocaleString('pt-BR')} caracteres ·{' '}
        <Link href={`/bots/${botId}/alma`} className="underline underline-offset-4 hover:text-fg">
          Ver Alma
        </Link>
      </p>
    </SystemLine>
  );
}
