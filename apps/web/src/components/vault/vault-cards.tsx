'use client';

// Cartões do cofre na conversa (plano do cofre, passo 5; telas `cofre-conversa`, `cofre-revelado` e `cofre-cartoes` do catálogo do celular). O cartão gravado guarda
// só a referência (`vault_item` com o id do item, `vault_draft` com o do rascunho): o nome, o tipo e o usuário mascarado são lidos na hora, então o cartão segue o
// item depois de editado, e o item excluído vira "Excluído" sem nada do que havia nele.
//
// - Item (V2): os campos do item com Revelar e Copiar (`SecretValue` em linhas, os mesmos do item na página do cofre, com os prazos de esconder e apagar a cópia),
//   "Abrir site" e "Ver no cofre", num cartão próprio (`ItemCard`), não no cartão genérico da conversa. A senha só chega por `POST /api/vault/items/:id/reveal` no clique, nunca vira mensagem e nunca chega ao modelo. Trancado, o clique abre o "Destrancar".
// - Rascunho (V10): "<agente> preparou um login", com o endereço, o usuário e a regra do site; "Abrir o formulário" leva ao formulário preenchido
//   (`/cofre?item=rascunho-<id>`), e "Descartar" o apaga. Vencido ou já usado, a linha diz isso.
// - Pedido de acesso (passo 9, V18; tela `cofre-pedido`): "Liberar o cofre para <agente>?" com "Liberar" e "Agora não". O estado vem gravado no cartão e muda
//   pelo SSE depois da resposta; respondido, vira uma linha. Só libera o agente da conversa, decidido no servidor pelo id da mensagem.
//
// Cada cartão abre o próprio `VaultProvider` (estado do cofre, "Destrancar" e prazos), lido uma vez ao montar: é o mesmo contrato das telas do cofre, sem depender
// da página do cofre.
import type { Bot, VaultAccessRequestCard, VaultDraft, VaultDraftCard, VaultItem, VaultItemCard, VaultItemKind, VaultStatus } from '@aion/shared';
import { ExternalLink, FilePlus2, KeyRound, LoaderCircle, Lock, LockOpen } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { SystemCard, SystemLine } from '@/components/conversation/card-frame';
import { Button } from '@/components/ui/button';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { SecretValue } from './secret-value';
import { decideVaultAccessRequest, discardVaultDraft, fetchVaultDraft, fetchVaultItem, fetchVaultStatus } from './vault-api';
import { VaultProvider } from './vault-context';
import { DOTS, KIND_LABELS, vaultHref } from './vault-model';

type Load<T> = { status: 'loading' } | { status: 'gone' } | { status: 'error'; message: string } | { status: 'ready'; value: T };

/** Lê uma vez ao montar; `VAULT_ITEM_NOT_FOUND` (item excluído, rascunho vencido ou usado) vira `gone`. */
function useLoad<T>(read: () => Promise<T>, key: string): [Load<T>, (next: Load<T>) => void] {
  const [load, setLoad] = useState<Load<T>>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    read().then(
      (value) => !cancelled && setLoad({ status: 'ready', value }),
      (error: unknown) =>
        !cancelled && setLoad(error instanceof ApiError && error.code === 'VAULT_ITEM_NOT_FOUND' ? { status: 'gone' } : { status: 'error', message: apiErrorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
    // `read` muda a cada renderização; a chave é o que define a leitura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [load, setLoad];
}

const loadingLine = (title: string) => (
  <SystemLine icon={LoaderCircle} title={title}>
    <span className="sr-only">Carregando</span>
  </SystemLine>
);

/** Estado do cofre para o `VaultProvider` do cartão. */
function VaultScope({ children }: { children: ReactNode }) {
  const [status] = useLoad<VaultStatus>(fetchVaultStatus, 'status');
  if (status.status === 'loading') return loadingLine('Item do cofre');
  if (status.status !== 'ready') return <SystemLine icon={KeyRound} title="Não foi possível abrir o cofre agora" tone="warning" />;
  return <VaultProvider initialStatus={status.value}>{children}</VaultProvider>;
}

export function VaultItemCardView({ card }: { card: VaultItemCard }) {
  const [item] = useLoad<VaultItem>(() => fetchVaultItem(card.itemId), card.itemId);
  if (item.status === 'loading') return loadingLine('Item do cofre');
  if (item.status === 'gone') {
    return (
      <SystemCard icon={KeyRound} title="Item do cofre excluído">
        <p className="text-muted">Este item foi excluído do cofre.</p>
      </SystemCard>
    );
  }
  if (item.status === 'error') return <SystemLine icon={KeyRound} title="Não foi possível abrir o item do cofre" tone="warning">{item.message}</SystemLine>;
  return (
    <VaultScope>
      <ItemCard item={item.value} />
    </VaultScope>
  );
}

/**
 * Cartão do item (redesenho de 2026-12-19, pedido do dono): o cartão genérico da conversa punha as ações à direita e espremia os campos numa coluna estreita.
 * Aqui o cabeçalho tem a inicial, o nome e "tipo · rótulo · site"; os campos ficam numa lista única na largura toda, com o nome do campo à esquerda; as ações
 * vêm embaixo (no celular, dividindo a largura) e o aviso fecha o cartão.
 */
function ItemCard({ item }: { item: VaultItem }) {
  const subtitle = [KIND_LABELS[item.kind], item.label, item.host].filter(Boolean).join(' · ');
  const initial = [...(item.host ?? item.name).trim()][0]?.toUpperCase() ?? '?';
  const action = 'max-md:flex-1';
  return (
    <section aria-label={item.name} className="w-full rounded-md border border-line bg-surface p-3 animate-[card-in_150ms_var(--ease-out)] md:p-4">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-md border border-line bg-panel text-base font-semibold text-fg">
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <KeyRound className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
            Item do cofre
          </p>
          <p className="truncate text-[15px]/5 font-semibold text-fg">{item.name}</p>
          <p className="truncate text-[13px]/[18px] text-muted">{subtitle}</p>
        </div>
      </div>
      <div className="mt-3 divide-y divide-line rounded-md border border-line bg-panel">
        {item.kind === 'login' && item.usernameMasked ? <SecretValue itemId={item.id} target="username" masked={item.usernameMasked} name="Usuário" copyOnly layout="row" /> : null}
        {item.kind !== 'note' && item.hasPassword ? <SecretValue itemId={item.id} target="password" masked={DOTS} name={item.kind === 'pin' ? 'PIN' : 'Senha'} layout="row" /> : null}
        {item.hasNote ? <SecretValue itemId={item.id} target="note" masked={DOTS} name="Nota" multiline layout="row" /> : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item.url ? (
          <Button asChild size="sm" className={action}>
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" strokeWidth={1.5} aria-hidden />
              Abrir site
            </a>
          </Button>
        ) : null}
        <Button asChild size="sm" variant="ghost" className={action}>
          <Link href={vaultHref(item.id)}>Ver no cofre</Link>
        </Button>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-subtle">
        <Lock className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
        Só você vê a senha: ela não vira mensagem nem chega ao agente.
      </p>
    </section>
  );
}

/** "um login", "uma senha", ... no título do rascunho. */
const KIND_WITH_ARTICLE: Record<VaultItemKind, string> = { login: 'um login', password: 'uma senha', pin: 'um PIN', note: 'uma nota segura' };

const expiry = (iso: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function VaultDraftCardView({ card, bot }: { card: VaultDraftCard; bot: Bot }) {
  const { csrfToken } = useSession();
  const [draft, setDraft] = useLoad<VaultDraft>(() => fetchVaultDraft(card.draftId), card.draftId);
  const [discarding, setDiscarding] = useState(false);
  const title = `${bot.name} preparou ${KIND_WITH_ARTICLE[card.kind]}`;
  if (draft.status === 'loading') return loadingLine(title);
  if (draft.status === 'gone') return <SystemLine icon={FilePlus2} title={`${title} · rascunho usado, descartado ou vencido`} />;
  if (draft.status === 'error') return <SystemLine icon={FilePlus2} title={title} tone="warning">{draft.message}</SystemLine>;
  const value = draft.value;

  async function discard() {
    setDiscarding(true);
    try {
      await discardVaultDraft(value.id, csrfToken);
      setDraft({ status: 'gone' });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VAULT_ITEM_NOT_FOUND') setDraft({ status: 'gone' });
      else toast.error(apiErrorMessage(error));
    } finally {
      setDiscarding(false);
    }
  }

  // O endereço do rascunho fica como o agente o escreveu (o servidor o normaliza só ao virar item), então é mostrado como veio.
  const where = [value.url ?? value.name, value.username].filter(Boolean).join(' · ');
  const rule = value.siteRule;
  return (
    <SystemCard
      icon={FilePlus2}
      title={title}
      actions={
        <>
          <Button asChild size="sm" variant="primary">
            <Link href={vaultHref(`rascunho-${value.id}`)}>
              Abrir o formulário
            </Link>
          </Button>
          <Button size="sm" onClick={() => void discard()} disabled={discarding}>
            Descartar
          </Button>
        </>
      }
    >
      <p>{where}</p>
      <p className="mt-1 text-muted">
        {rule ? `Regra sugerida: até ${rule.maxLength} caracteres${rule.sets.symbols ? '' : ', sem símbolos'}. ` : ''}A senha nasce no cofre; o agente não vê. Vale até {expiry(value.expiresAt)}.
      </p>
    </SystemCard>
  );
}

/** Pedido de acesso do agente (ver o cabeçalho). `messageId` é o id da mensagem do cartão, que a rota usa para achar o agente. */
export function VaultAccessRequestCardView({ card, messageId, bot }: { card: VaultAccessRequestCard; messageId: string; bot: Bot }) {
  const { csrfToken } = useSession();
  // O estado gravado manda; a resposta da rota só adianta a troca até o SSE trazer o cartão atualizado.
  const [answered, setAnswered] = useState<VaultAccessRequestCard['state'] | null>(null);
  const [busy, setBusy] = useState<'allow' | 'dismiss' | null>(null);
  const state = card.state === 'pending' ? (answered ?? 'pending') : card.state;
  if (state === 'allowed') return <SystemLine icon={LockOpen} title={`Cofre liberado para ${bot.name}`} />;
  if (state === 'dismissed') return <SystemLine icon={KeyRound} title={`Pedido de acesso ao cofre recusado`} />;

  async function decide(decision: 'allow' | 'dismiss') {
    setBusy(decision);
    try {
      setAnswered((await decideVaultAccessRequest(messageId, decision, csrfToken)).state);
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <SystemCard
      icon={KeyRound}
      title={`Liberar o cofre para ${bot.name}?`}
      actions={
        <>
          <Button size="sm" variant="primary" onClick={() => void decide('allow')} disabled={busy !== null}>
            {busy === 'allow' ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <LockOpen aria-hidden className="size-4" />}
            Liberar
          </Button>
          <Button size="sm" onClick={() => void decide('dismiss')} disabled={busy !== null}>
            Agora não
          </Button>
        </>
      }
    >
      <p>Com acesso, {bot.name} acha e mostra itens e prepara logins novos. Senha, nota e campos secretos nunca chegam ao agente.</p>
      <p className="mt-1 text-muted">Você pode mudar isso depois nos ajustes do cofre.</p>
    </SystemCard>
  );
}
