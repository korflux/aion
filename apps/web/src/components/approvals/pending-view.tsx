'use client';

// Tela Aprovações (`/pendencias`; M1 e M8 do plano do celular, W6 do plano do web): as aprovações pendentes de todos os agentes, na ordem em que vencem. A lista vem de
// `usePendingActivities`, a mesma do Início, que se relê sozinha e quando o número de pendências do shell muda.
//
// - Abaixo de 1024 px (celular e janela média): uma coluna de cartões, cada um com o agente, "Permitir uma vez", "Negar" e "Ver na conversa" (`pending-approval-item.tsx`).
// - De 1024 px para cima: lista e detalhe. À esquerda, os pedidos (filtráveis por agente, com a contagem); à direita, o escolhido inteiro, com "Permitir uma vez",
//   "Negar", "Sempre permitir" e "Negar sempre" à vista e "Abrir na conversa". Responder tira o pedido da lista e escolhe o seguinte. As linhas da lista só escolhem:
//   os botões de decisão ficam no detalhe, para não haver controle dentro de controle.
//   ponytail: o detalhe não mostra os argumentos da ação (o e-mail que vai sair), porque a lista de pendências não os traz; a conversa mostra. Trazer quando o dono
//   pedir decidir sem abrir a conversa (campo novo em `GET /api/activities/pending`).
// O histórico das decididas segue na aba Aprovações do perfil de cada agente: a rota do histórico (`GET /api/approvals`) exige o agente.
import { mascotStateOfRunStatus, type PendingActivity } from '@aion/shared';
import { Check, ExternalLink, Hand, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { conversationHref, ownerName } from '@/components/activities/activities-state';
import { usePendingActivities } from '@/components/activities/use-pending-activities';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { EmptyState, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { cn } from '@/lib/cn';
import { useNow } from '@/lib/use-now';
import { PendingApprovalItem, PendingDetailLine, pendingDetailParts, useRespondPending } from './pending-approval-item';

const WAITING = mascotStateOfRunStatus('waiting_approval');

/** O pedido escolhido, inteiro: agente, ação, conta, doc e prazo, as quatro decisões e o caminho até o cartão na conversa. */
function PendingDetail({ item, onDone }: { item: PendingActivity; onDone: () => void }) {
  const now = useNow(30_000);
  const { busy, respond } = useRespondPending(item, onDone);
  return (
    <section aria-labelledby="pedido-titulo" className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-6 py-6">
      <div className="flex items-center gap-3">
        <BotAvatar owner={item.bot} size={40} state={WAITING} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 id="pedido-titulo" className="text-lg font-semibold text-fg">
            {ownerName(item)} quer: {item.actionLabel}
          </h2>
          <PendingDetailLine parts={pendingDetailParts(item, now)} className="text-[13px] text-muted [overflow-wrap:anywhere]" />
        </div>
        {item.messageId !== null ? (
          <Button asChild variant="ghost" size="sm">
            <Link href={conversationHref(item, item.messageId)}>
              <ExternalLink className="size-4" strokeWidth={1.5} aria-hidden />
              Abrir na conversa
            </Link>
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void respond('allow_once')}>
          <Check className="size-4" strokeWidth={2} aria-hidden />
          Permitir uma vez
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void respond('deny')}>
          <X className="size-4" strokeWidth={2} aria-hidden />
          Negar
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void respond('allow_always')}>
          <ShieldCheck className="size-4" strokeWidth={1.5} aria-hidden />
          Sempre permitir
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void respond('deny_always')}>
          <Hand className="size-4" strokeWidth={1.5} aria-hidden />
          Negar sempre
        </Button>
      </div>
      <p className="text-xs text-muted">
        &quot;Sempre&quot; grava a regra de {ownerName(item)} para esta ação; muda em Ajustes → Permissões.
      </p>
    </section>
  );
}

/** Lista e detalhe (1024 px ou mais), com o filtro por agente. */
function PendingSplit({ pending, onDone }: { pending: readonly PendingActivity[]; onDone: () => void }) {
  const now = useNow(30_000);
  const [agent, setAgent] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const agents = [...new Map(pending.map((item) => [item.bot.id, item])).values()];
  const shown = agent === null ? pending : pending.filter((item) => item.bot.id === agent);
  // O escolhido que saiu da lista (respondido, vencido ou fora do filtro) dá lugar ao primeiro.
  const current = shown.find((item) => item.approvalId === chosen) ?? shown[0];
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[400px_minmax(0,1fr)] border-t border-line">
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto border-r border-line p-4">
        {agents.length > 1 ? (
          <div role="group" aria-label="Filtrar por agente" className="flex flex-wrap gap-2">
            <Chip active={agent === null} onClick={() => setAgent(null)}>
              Todos os agentes
            </Chip>
            {agents.map((item) => {
              const id = item.bot.id;
              return (
                <Chip key={id} active={agent === id} count={pending.filter((entry) => entry.bot.id === id).length} onClick={() => setAgent(id)}>
                  {ownerName(item)}
                </Chip>
              );
            })}
          </div>
        ) : null}
        <ul aria-label="Aguardando você" className="flex flex-col gap-2">
          {shown.map((item) => (
            <li key={item.approvalId}>
              <button
                type="button"
                aria-current={item === current ? 'true' : undefined}
                onClick={() => setChosen(item.approvalId)}
                className={cn(
                  'flex w-full items-start gap-3 rounded-md border border-warning/40 bg-surface p-3 text-left transition-colors hover:bg-surface-hover',
                  item === current && 'ring-2 ring-focus',
                )}
              >
                <BotAvatar owner={item.bot} size={32} state={WAITING} still className="shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-fg">{ownerName(item)}</span>
                  <span className="block text-sm text-fg">{item.actionLabel}</span>
                  <PendingDetailLine parts={pendingDetailParts(item, now)} className="text-xs text-muted [overflow-wrap:anywhere]" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="min-h-0 overflow-y-auto">{current ? <PendingDetail key={current.approvalId} item={current} onDone={onDone} /> : null}</div>
    </div>
  );
}

export function PendingView() {
  const { load, retry } = usePendingActivities();
  const ready = load.status === 'ready' && load.pending.length > 0;
  return (
    <div className={cn('flex w-full flex-col', ready ? 'min-[1024px]:h-full' : 'mx-auto max-w-2xl')}>
      <div className={cn(ready && 'min-[1024px]:px-2')}>
        <PageHeader title="Aprovações" />
      </div>
      {load.status === 'loading' ? (
        <div role="status" aria-busy="true" aria-label="Carregando as pendências" className="flex flex-col gap-3 px-4 pb-6 md:px-6">
          {[0, 1].map((row) => (
            <div key={row} className="h-[132px] animate-pulse rounded-md border border-line bg-surface" />
          ))}
        </div>
      ) : load.status === 'error' ? (
        <EmptyState
          icon={ShieldCheck}
          action={
            <Button variant="secondary" onClick={retry}>
              Tentar novamente
            </Button>
          }
        >
          {load.message}
        </EmptyState>
      ) : load.pending.length === 0 ? (
        <EmptyState icon={ShieldCheck}>Nada aguardando você. As decididas ficam na aba Aprovações do perfil de cada agente.</EmptyState>
      ) : (
        <>
          <ul aria-label="Aguardando você" className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-6 md:px-6 min-[1024px]:hidden">
            {load.pending.map((item) => (
              <PendingApprovalItem key={item.approvalId} item={item} onDone={retry} showAgent />
            ))}
          </ul>
          <div className="hidden min-h-0 flex-1 flex-col min-[1024px]:flex">
            <PendingSplit pending={load.pending} onDone={retry} />
          </div>
        </>
      )}
    </div>
  );
}
