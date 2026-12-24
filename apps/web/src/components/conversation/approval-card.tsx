'use client';

// Aprovação na conversa (F9; C8 do plano da conversa). Pendente: a moldura forte (`NeedCard`) com a ação e o app no título, o tempo que falta, a conta, os parâmetros resumidos e as
// respostas, todas com TEXTO (a ação é crítica): "Permitir uma vez" (primário), "Negar" e "Mais opções", com "Sempre permitir" e "Negar sempre" (gravam a regra no agente) num menu no
// desktop e numa folha no celular (MOB-04). Respondida, expirada ou cancelada: uma linha de "O que mudou" no pé da resposta ("Você permitiu: ...").
// Conta do conector (phase 13, A9): quando a ação executa numa conta, ela aparece com o nome do dono ou o rótulo automático (`accountLabel`), pendente e respondida.
// Título do doc (decisão 23, A35, phase 14): a exclusão de doc mostra "Doc: <título>", vindo do impacto que o servidor gravou no cartão (`impact.kind` = `delete_doc`); o impacto de
// tabela segue com o nome da tabela e a contagem. O `kind` do impacto discrimina os dois, e o cartão sem impacto mostra os parâmetros.
//
// A resposta vai à API; o estado novo chega pelo SSE (o cartão da conversa é atualizado na mesma transação do servidor), mas o
// cartão já colapsa com a resposta da própria chamada, sem esperar o evento. Erros do contrato têm tratamento próprio:
// `APPROVAL_EXPIRED` mostra o cartão como expirado e `APPROVAL_NOT_PENDING` só avisa (o estado verdadeiro chega pelo SSE).
import {
  DOC_ACTIONS,
  TABLE_ACTIONS,
  type ApprovalCard,
  type ApprovalDecision,
  type ApprovalOutcome,
  type ApprovalStatus,
  type Bot,
} from '@aion/shared';
import { Hand, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { formatExpiry } from '@/components/approvals/approvals-state';
import { respondApproval } from '@/components/approvals/approvals-api';
import { notifyApprovalsChanged } from '@/components/approvals/pending-approvals';
import { Button } from '@/components/ui/button';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useMediaQuery } from '@/lib/use-media-query';
import { useNow } from '@/lib/use-now';
import { useSession } from '@/lib/session-context';
import { ChangeLine, NeedCard } from './card-frame';

/** Como a linha conta o desfecho, antes do nome da ação. */
const OUTCOME_TEXT: Record<Exclude<ApprovalStatus, 'pending'>, string> = {
  approved: 'Você permitiu',
  denied: 'Você negou',
  expired: 'Expirou sem resposta',
  cancelled: 'Pedido cancelado',
};

/** Complemento quando a resposta gravou uma regra no bot ("sempre"). */
const DECISION_NOTE: Partial<Record<ApprovalDecision, string>> = { allow_always: 'sempre permitir', deny_always: 'negar sempre' };

/** Aviso dos parâmetros que o resumo deixou de fora: a ação executa com todos, então o dono precisa saber que existem. */
function omittedNotice({ count, names }: ApprovalCard['omitted']): string {
  const list = names.length > 0 ? `: ${names.join(', ')}${names.length < count ? '…' : ''}` : '';
  return `+${count} ${count === 1 ? 'parâmetro não exibido' : 'parâmetros não exibidos'}${list}`;
}

/** Nomes comuns de parâmetros de e-mail em português; os demais aparecem como o conector os chama. */
const PARAM_LABELS: Record<string, string> = { recipient_email: 'Para', to: 'Para', cc: 'Cc', bcc: 'Cco', subject: 'Assunto', body: 'Texto' };

/**
 * Onde e com o quê a ação executa: a conta do conector (`accountLabel`, gravada pelo servidor; ausente em cartão antigo e em tabelas) e os parâmetros resumidos (nome e valor curtos,
 * já truncados pelo servidor), com o aviso dos omitidos em destaque.
 */
function Details({ accountLabel, params, omitted }: Pick<ApprovalCard, 'accountLabel' | 'params' | 'omitted'>) {
  if (accountLabel === undefined && params.length === 0) return null;
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1 text-[13px]/5">
        {accountLabel === undefined ? null : (
          <div className="contents">
            <dt className="text-muted">Conta</dt>
            <dd className="[overflow-wrap:anywhere]">{accountLabel}</dd>
          </div>
        )}
        {params.map((param, index) => (
          <div key={`${index}-${param.name}`} className="contents">
            <dt className="text-muted" title={param.name}>
              {PARAM_LABELS[param.name] ?? param.name}
            </dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{param.value}</dd>
          </div>
        ))}
      </dl>
      {omitted.count > 0 ? <p className="mt-1 text-[13px]/5 text-warning [overflow-wrap:anywhere]">{omittedNotice(omitted)}</p> : null}
    </>
  );
}

/** `bot` é o dono da conversa (a cor da Faísca do cartão pendente; as respostas permanentes gravam a regra nele). */
export function ApprovalCardView({ card, bot }: { card: ApprovalCard; bot: Bot }) {
  const tableAction = Object.values(TABLE_ACTIONS).find((action) => action.slug === card.action);
  // O impacto do cartão é da tabela ou do doc, e se discrimina por `kind` (decisão 23): `tableImpact` e `docImpact` são o mesmo `card.impact` visto por cada lado.
  const docImpact = card.impact?.kind === 'delete_doc' ? card.impact : undefined;
  const tableImpact = card.impact?.kind === 'delete_doc' ? undefined : card.impact;
  const { csrfToken } = useSession();
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);
  const desktop = useMediaQuery('(min-width: 768px)');
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Resultado da própria resposta (ou expiração descoberta ao responder), antes de o evento do SSE chegar. */
  const [local, setLocal] = useState<ApprovalOutcome | null>(null);

  const status: ApprovalStatus = card.status !== 'pending' ? card.status : (local?.status ?? 'pending');
  const decision = card.status !== 'pending' ? card.decision : (local?.decision ?? null);

  async function respond(choice: ApprovalDecision) {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await respondApproval(card.approvalId, choice, csrfToken);
      setLocal(outcome);
      notifyApprovalsChanged();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'APPROVAL_EXPIRED') {
        setLocal({ id: card.approvalId, status: 'expired', decision: null });
        toast.error(error.message, { duration: Infinity });
      } else if (error instanceof ApiError && error.code === 'APPROVAL_NOT_PENDING') {
        toast(error.message);
      } else {
        toast.error(apiErrorMessage(error), { duration: Infinity });
      }
      notifyApprovalsChanged();
    } finally {
      setBusy(false);
    }
  }

  if (status !== 'pending') {
    const note = decision ? DECISION_NOTE[decision] : undefined;
    return (
      <ChangeLine icon={ShieldCheck} label="Aprovação">
        {/* O rótulo da ação já traz o app ("Send Email · Gmail"): acrescentar `card.appName` repetia o nome (E20). */}
        {OUTCOME_TEXT[status]}: <span className="text-fg">{card.actionLabel}</span>
        {docImpact ? ` · Doc: ${docImpact.docTitle}` : ''}
        {tableImpact ? ` · ${tableImpact.tableName}, ${tableImpact.recordCount} registro(s)${tableImpact.columnName ? `, ${tableImpact.columnName}` : ''}` : ''}
        {card.accountLabel === undefined ? '' : ` · Conta: ${card.accountLabel}`}
        {note ? ` (${note})` : ''}
      </ChangeLine>
    );
  }

  const expiry = formatExpiry(card.expiresAt, now);
  const more = (
    <Button variant="ghost" size="sm" className="max-md:h-11 max-md:basis-full" aria-label="Mais opções de resposta" disabled={busy} {...(desktop ? {} : { 'aria-haspopup': 'dialog' as const, onClick: () => setSheetOpen(true) })}>
      Mais opções
    </Button>
  );
  return (
    <NeedCard
      label="Aprovação pendente"
      title={card.actionLabel}
      detail={`Espera sua decisão · ${expiry.charAt(0).toLowerCase()}${expiry.slice(1)}`}
      tone="warning"
      bot={bot}
      actions={
        <>
          <Button variant="primary" size="sm" className="max-md:h-11 max-md:flex-1" disabled={busy} onClick={() => void respond('allow_once')}>
            Permitir uma vez
          </Button>
          <Button variant="secondary" size="sm" className="max-md:h-11 max-md:flex-1" disabled={busy} onClick={() => void respond('deny')}>
            Negar
          </Button>
          {desktop ? (
            <Menu>
              <MenuTrigger asChild>{more}</MenuTrigger>
              <MenuContent>
                <MenuItem onSelect={() => void respond('allow_always')}>Sempre permitir</MenuItem>
                <MenuItem onSelect={() => void respond('deny_always')}>Negar sempre</MenuItem>
              </MenuContent>
            </Menu>
          ) : (
            <>
              {more}
              <BottomSheet open={sheetOpen} onOpenChange={setSheetOpen}>
                <BottomSheetContent title="Mais opções de resposta">
                  <SheetHeader title={card.actionLabel} description={`As duas opções gravam uma regra para ${bot.name}, que vale para as próximas vezes desta ação.`} />
                  <SheetOptions>
                    <SheetOption icon={<ShieldCheck strokeWidth={1.5} />} label="Sempre permitir" disabled={busy} onClick={() => { setSheetOpen(false); void respond('allow_always'); }} />
                    <SheetOption icon={<Hand strokeWidth={1.5} />} label="Negar sempre" danger disabled={busy} onClick={() => { setSheetOpen(false); void respond('deny_always'); }} />
                  </SheetOptions>
                </BottomSheetContent>
              </BottomSheet>
            </>
          )}
        </>
      }
    >
      {tableAction ? (
        <>
          <p className="whitespace-pre-wrap">Tabela: {tableImpact?.tableName ?? 'Tabela indisponível'}{tableImpact?.columnName ? ` · Coluna: ${tableImpact.columnName}` : ''}</p>
          <p className="mt-1">{tableImpact?.recordCount ?? 0} registro(s) afetado(s). Esta ação não pode ser desfeita.</p>
          <p className="mt-2 text-xs text-muted">Sempre permitir cria uma regra de {tableAction.label.toLocaleLowerCase('pt-BR')} para este agente, nas tabelas às quais ele tenha acesso. A regra do agente prevalece sobre a global. Não concede acesso a outras tabelas.</p>
        </>
      ) : docImpact ? (
        <>
          <p>{`Doc: ${docImpact.docTitle}`}</p>
          <p className="mt-1">Esta ação não pode ser desfeita.</p>
          <p className="mt-2 text-xs text-muted">Sempre permitir cria uma regra de {DOC_ACTIONS.delete.label.toLocaleLowerCase('pt-BR')} para este agente, nos docs aos quais ele tenha acesso. A regra do agente prevalece sobre a global. Não concede acesso a outros docs.</p>
        </>
      ) : (
        <Details accountLabel={card.accountLabel} params={card.params} omitted={card.omitted} />
      )}
    </NeedCard>
  );
}
