'use client';

// Uma aprovação pendente com "Permitir uma vez" e "Negar" (os nomes do cartão da conversa; catálogo do celular, "Aprovações"), pela mesma rota do cartão da conversa (`POST /api/approvals/:id/respond`), e "Ver na conversa", que abre o
// cartão. Fonte única da pendência respondível fora da conversa: a aba Aprovações do perfil (só as do agente) e a aba Aprovações da barra inferior (`/pendencias`, as de
// todos, com `showAgent`). "Sempre permitir" e "Negar sempre" ficam no cartão da conversa e no detalhe da tela Aprovações do desktop (`pending-view.tsx`), que
// reusa daqui a resposta (`useRespondPending`) e a linha de conta e prazo (`pendingDetailParts`).
import { mascotStateOfRunStatus, type ApprovalDecision, type PendingActivity } from '@aion/shared';
import { Check, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { conversationHref, ownerName } from '@/components/activities/activities-state';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useNow } from '@/lib/use-now';
import { respondApproval } from './approvals-api';
import { formatExpiry } from './approvals-state';
import { notifyApprovalsChanged } from './pending-approvals';

/** Responde uma pendência pela rota do cartão; o sucesso avisa o shell (contador) e quem lista, a falha vira aviso e libera os botões. Também da tela Aprovações. */
export function useRespondPending(item: PendingActivity, onDone: () => void): { busy: boolean; respond: (decision: ApprovalDecision) => Promise<void> } {
  const { csrfToken } = useSession();
  const [busy, setBusy] = useState(false);
  async function respond(decision: ApprovalDecision) {
    setBusy(true);
    try {
      await respondApproval(item.approvalId, decision, csrfToken);
      notifyApprovalsChanged();
      onDone();
    } catch (error) {
      toast.error(apiErrorMessage(error));
      setBusy(false);
    }
  }
  return { busy, respond };
}

/**
 * Conta, doc e prazo da pendência, nesta ordem, com os textos do cartão da conversa: "Conta: <nome>" (CONN-02) e "Doc: <título>" (A35, o doc que a exclusão
 * apagaria, pronto do servidor). Sem conta (tabelas, pendência antiga) ou sem doc, a parte não existe. O prazo é sempre o último.
 */
export function pendingDetailParts(item: PendingActivity, now: number): string[] {
  return [item.accountLabel ? `Conta: ${item.accountLabel}` : undefined, item.docTitle ? `Doc: ${item.docTitle}` : undefined, formatExpiry(item.expiresAt, now)].filter(
    (part): part is string => Boolean(part),
  );
}

/** As partes de `pendingDetailParts` separadas por " · ", com o prazo em âmbar: é o que pede pressa. */
export function PendingDetailLine({ parts, className }: { parts: readonly string[]; className?: string }) {
  return (
    <p className={className}>
      {parts.map((part, index) => (
        <span key={part}>
          {index > 0 ? ' · ' : null}
          <span className={index === parts.length - 1 ? 'text-warning' : undefined}>{part}</span>
        </span>
      ))}
    </p>
  );
}

// ponytail: o cartão mostra a ação pelo nome legível (`actionLabel`, "Send Email · Gmail"); o slug do Composio não está no contrato de atividades, trazê-lo
// pede um campo novo na API, quando o dono quiser ver o slug sem abrir a conversa.
export function PendingApprovalItem({ item, onDone, showAgent = false }: { item: PendingActivity; onDone: () => void; showAgent?: boolean }) {
  const now = useNow(30_000);
  const { busy, respond } = useRespondPending(item, onDone);
  const detail = pendingDetailParts(item, now);
  return (
    <li className="flex flex-col gap-2.5 rounded-md border border-warning/40 bg-surface p-3">
      <div className="flex min-w-0 items-start gap-3">
        {showAgent ? <BotAvatar owner={item.bot} size={32} state={mascotStateOfRunStatus('waiting_approval')} still className="shrink-0" /> : null}
        <div className="min-w-0">
          {showAgent ? <p className="truncate text-sm font-semibold text-fg">{ownerName(item)}</p> : null}
          <p className={showAgent ? 'text-sm text-fg' : 'text-sm font-medium text-fg'}>{item.actionLabel}</p>
          <PendingDetailLine parts={detail} className="text-xs text-muted [overflow-wrap:anywhere] max-md:text-[13px]/[18px]" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" className="max-md:flex-1" disabled={busy} onClick={() => void respond('allow_once')}>
          <Check className="size-4" strokeWidth={2} aria-hidden />
          Permitir uma vez
        </Button>
        <Button variant="danger" size="sm" disabled={busy} onClick={() => void respond('deny')}>
          <X className="size-4" strokeWidth={2} aria-hidden />
          Negar
        </Button>
        {item.messageId !== null ? (
          <Link
            href={conversationHref(item, item.messageId)}
            className={showAgent ? 'text-xs font-medium text-info underline-offset-4 hover:underline max-md:basis-full max-md:py-1 md:ml-auto' : 'ml-auto text-xs font-medium text-info underline-offset-4 hover:underline'}
          >
            Ver na conversa
          </Link>
        ) : null}
      </div>
    </li>
  );
}
