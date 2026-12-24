'use client';

// Linha "Aprendeu: ..." no pé da resposta (A16 do plano "agentes com perfil"; C6 do plano da conversa): o agente reescreveu a própria Alma. Em `applied` mostra o que entrou, que leva
// à página da Alma, e "Desfazer", que restaura o texto de antes como versão nova do dono. Com o aprendizado automático desligado o cartão nasce `proposed`: "Quer aprender: ...", com
// "Aplicar" e "Descartar". Desfazer e aplicar só valem enquanto a Alma está na versão do cartão; quando a versão atual (do contexto da conversa) já é outra, a linha diz "Já mudou
// depois" em vez de oferecer um clique que o servidor recusaria (`SOUL_CONFLICT`), e o mesmo texto aparece se o conflito vier na resposta. O estado final chega pelo SSE; a linha já
// o mostra com a resposta da própria chamada.
import type { SoulCard } from '@aion/shared';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { applySoulProposal, dismissSoulProposal, undoSoulCard } from '@/components/memory/memory-api';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useAgentCards } from './agent-card-context';
import { CHANGE_ACTION, ChangeLine } from './card-frame';
import { ChangeText } from './change-text';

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
  const settled = status === 'undone' ? 'Desfeito' : status === 'dismissed' ? 'Descartado' : null;
  const action = (label: string, kind: 'undo' | 'apply' | 'dismiss') => (
    <button type="button" className={CHANGE_ACTION} disabled={busy} onClick={() => void run(kind)}>
      {label}
    </button>
  );
  const actions =
    settled !== null ? null : superseded ? (
      <span>Já mudou depois</span>
    ) : proposed ? (
      <>
        {action('Aplicar', 'apply')}
        {action('Descartar', 'dismiss')}
      </>
    ) : (
      action('Desfazer', 'undo')
    );

  return (
    <ChangeLine icon={Sparkles} label={card.status === 'proposed' ? 'Mudança proposta na Alma' : 'Alma atualizada'} actions={actions}>
      {settled ?? <ChangeText verb={proposed ? 'Quer aprender' : 'Aprendeu'} removedVerb={proposed ? 'Quer deixar' : 'Deixou'} lines={card.preview} href={`/bots/${botId}/alma`} linkLabel="Ver Alma" />}
    </ChangeLine>
  );
}
