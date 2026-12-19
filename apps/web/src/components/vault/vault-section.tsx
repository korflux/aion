'use client';

// Página do cofre (`/cofre`, V16 do plano do cofre: destino próprio no trilho do desktop e aba na barra do celular), celular e desktop. Lê o estado da chave e
// escolhe a tela:
// - sem cofre: o que ele faz e "Criar o cofre" (`cofre-vazio`), a senha nova (`cofre-criar`) e a chave de recuperação mostrada uma vez (`cofre-recuperacao`);
// - com cofre: a lista e a tela aberta por `?item=` (item, formulário de um tipo novo, rascunho de um agente ou ajustes do cofre). O formulário de um tipo novo toma
//   a senha que o campo de mensagem mandou ("Salvar no cofre", `vault-handoff.ts`), se houver.
//
// Duas colunas quando o conteúdo tem 640 px ou mais (desktop: lista de 320 px à esquerda e a tela à direita); abaixo disso (celular), uma coluna por vez, como
// no catálogo do celular, e o cabeçalho ganha "Voltar ao cofre" com uma tela aberta. A troca é por container query, sem medir a janela em JS.
import type { VaultDraft, VaultItemKind, VaultStatus } from '@aion/shared';
import { ArrowLeft, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ListSkeleton } from '@/components/ui/list';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session-context';
import { fetchVaultDraft, fetchVaultStatus, setupVault } from './vault-api';
import { VaultProvider, useVault } from './vault-context';
import { VaultItemForm } from './vault-form';
import { takeHandedPassword } from './vault-handoff';
import { VaultItemView } from './vault-item';
import { VaultList } from './vault-list';
import { VaultAgentAccess } from './vault-access';
import { NewVaultPassword, RecoveryKeyPanel, type NewPasswordValue } from './vault-password';
import { VaultSettingsPanel } from './vault-settings';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; vault: VaultStatus };

/** Cabeçalho da página: "Cofre" e, no celular com uma tela do cofre aberta, o Voltar à lista (passa pela guarda de alteração não salva). */
function VaultHeader({ onBack }: { onBack?: () => void }) {
  return (
    <header className="flex h-12 items-center gap-2 md:h-[52px]">
      {onBack ? (
        <Button variant="ghost" size="icon" aria-label="Voltar ao cofre" onClick={onBack} className="-ml-2 md:hidden">
          <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
        </Button>
      ) : null}
      <h1 className="min-w-0 flex-1 truncate text-[18px]/[26px] font-semibold text-fg">Cofre</h1>
    </header>
  );
}

export function VaultPage() {
  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-2 px-4 pb-10 md:px-6">
      <VaultPageBody />
    </div>
  );
}

function VaultPageBody() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchVaultStatus().then(
      (vault) => !cancelled && setLoad({ status: 'ready', vault }),
      (error: unknown) => !cancelled && setLoad({ status: 'error', message: apiErrorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (load.status === 'loading') {
    return (
      <>
        <VaultHeader />
        <ListSkeleton label="Carregando o cofre" rows={4} />
      </>
    );
  }
  if (load.status === 'error') {
    return (
      <>
        <VaultHeader />
        <Alert tone="danger" title="Não foi possível abrir o cofre" action={<Button onClick={() => setAttempt((n) => n + 1)}>Tentar novamente</Button>}>
          {load.message}
        </Alert>
      </>
    );
  }
  if (!load.vault.setUp) {
    return (
      <>
        <VaultHeader />
        <VaultSetup onReady={(vault) => setLoad({ status: 'ready', vault })} />
      </>
    );
  }
  return (
    <VaultProvider initialStatus={load.vault}>
      <VaultMain />
    </VaultProvider>
  );
}

function VaultMain() {
  const { route, go } = useVault();
  const pane =
    route.screen === 'item' ? (
      <VaultItemView key={route.id} id={route.id} />
    ) : route.screen === 'new' ? (
      <NewItemForm key={`novo-${route.kind}`} kind={route.kind} />
    ) : route.screen === 'draft' ? (
      <DraftForm key={route.id} id={route.id} />
    ) : route.screen === 'settings' ? (
      <VaultSettingsPanel />
    ) : (
      <p className="flex h-full min-h-40 items-center justify-center rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">
        Escolha um item da lista ou crie um novo.
      </p>
    );
  const open = route.screen !== 'list';
  return (
    <div className="@container/vault">
      <VaultHeader onBack={open ? () => go({ screen: 'list' }) : undefined} />
      {/* Duas colunas: a lista rola com a página e o item fica preso no topo (`sticky`), com rolagem própria quando é mais alto que a tela. Assim, clicar num item
          no fim de uma lista longa mostra o item sem voltar ao topo. `items-start` deixa a coluna do item com a altura dele, o que o `sticky` exige. */}
      <div className="grid gap-5 @min-[640px]/vault:grid-cols-[320px_minmax(0,1fr)] @min-[640px]/vault:items-start">
        <div className={cn('min-w-0', open && '@max-[639px]/vault:hidden')}>
          <VaultList />
        </div>
        {/* `-m-1 p-1`: a rolagem própria cortaria o anel de foco dos campos na borda; a folga o mantém visível sem desalinhar a coluna. */}
        <div
          className={cn(
            'min-w-0 @min-[640px]/vault:sticky @min-[640px]/vault:top-4 @min-[640px]/vault:-m-1 @min-[640px]/vault:max-h-[calc(100dvh-2rem)] @min-[640px]/vault:overflow-y-auto @min-[640px]/vault:p-1',
            !open && '@max-[639px]/vault:hidden',
          )}
        >
          {pane}
        </div>
      </div>
    </div>
  );
}

/** Formulário de um tipo novo, com a senha que o campo de mensagem mandou (tomada uma vez, ao montar). */
function NewItemForm({ kind }: { kind: VaultItemKind }) {
  const [password] = useState(() => (kind === 'note' ? undefined : takeHandedPassword()));
  return <VaultItemForm kind={kind} password={password} />;
}

type DraftLoad = { status: 'loading' } | { status: 'gone' } | { status: 'error'; message: string } | { status: 'ready'; draft: VaultDraft };

/** Formulário do rascunho de um agente (`&item=rascunho-<id>`, aberto pelo cartão da conversa). Vencido ou já usado: o aviso, sem formulário. */
function DraftForm({ id }: { id: string }) {
  const { go } = useVault();
  const [load, setLoad] = useState<DraftLoad>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    fetchVaultDraft(id).then(
      (draft) => !cancelled && setLoad({ status: 'ready', draft }),
      (error: unknown) =>
        !cancelled && setLoad(error instanceof ApiError && error.code === 'VAULT_ITEM_NOT_FOUND' ? { status: 'gone' } : { status: 'error', message: apiErrorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [id]);
  if (load.status === 'loading') return <ListSkeleton label="Carregando o rascunho" rows={3} />;
  if (load.status === 'ready') return <VaultItemForm kind={load.draft.kind} draft={load.draft} />;
  return (
    <Alert tone={load.status === 'gone' ? 'info' : 'danger'} title={load.status === 'gone' ? 'Este rascunho venceu ou já foi usado' : 'Não foi possível abrir o rascunho'} action={<Button onClick={() => go({ screen: 'list' })}>Ver o cofre</Button>}>
      {load.status === 'gone' ? 'O rascunho do agente vale 24 horas e some quando vira item. Peça outro ao agente, se precisar.' : load.message}
    </Alert>
  );
}

/**
 * Primeira vez: o que o cofre faz, a senha nova, a chave de recuperação e "Quem pode usar o cofre" (passo 9, V17), em que o dono já liga o acesso dos agentes.
 * Cada chave grava na hora, então "Pular" e "Concluir" só abrem o cofre. A sessão que cria já fica destrancada.
 */
function VaultSetup({ onReady }: { onReady: (vault: VaultStatus) => void }) {
  const { csrfToken } = useSession();
  const [step, setStep] = useState<'intro' | 'password'>('intro');
  const [next, setNext] = useState<NewPasswordValue>({ password: '', ready: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ recoveryKey: string; status: VaultStatus } | null>(null);
  const [agents, setAgents] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!next.ready || pending) return;
    setPending(true);
    setError(null);
    try {
      setCreated(await setupVault(next.password, csrfToken));
    } catch (failure) {
      setError(failure instanceof ApiError && failure.code === 'VAULT_PASSWORD_WEAK' ? 'A senha ainda é fraca para proteger o cofre.' : apiErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  if (created && agents) {
    return (
      <section aria-labelledby="cofre-setup-agentes" className="flex max-w-xl flex-col gap-4 rounded-lg border border-line bg-surface p-4 md:p-5">
        <h3 id="cofre-setup-agentes" className="text-[16px]/6 font-semibold text-fg">
          Quem pode usar o cofre
        </h3>
        <p className="text-sm text-muted">O agente com acesso acha um login e mostra o cartão para você, e prepara itens novos. Ele nunca recebe a senha.</p>
        <VaultAgentAccess variant="setup" />
        <p className="text-[13px]/[18px] text-muted">Dá para mudar depois nos ajustes do cofre. Agente novo nasce sem acesso e pode pedir na conversa.</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => onReady(created.status)}>Pular</Button>
          <Button variant="primary" onClick={() => onReady(created.status)}>
            Concluir
          </Button>
        </div>
      </section>
    );
  }

  if (created) {
    return (
      <section className="max-w-xl rounded-lg border border-line bg-surface p-4 md:p-5">
        <RecoveryKeyPanel recoveryKey={created.recoveryKey} onDone={() => setAgents(true)} doneLabel="Continuar" />
      </section>
    );
  }

  if (step === 'intro') {
    return (
      <section className="flex max-w-xl flex-col gap-4 rounded-lg border border-line bg-surface p-5">
        <KeyRound className="size-8 text-muted" strokeWidth={1.5} aria-hidden />
        <h3 className="text-[16px]/6 font-semibold text-fg">Guarde logins e senhas no Aion</h3>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted">
          <li>Os agentes acham o item e mostram um cartão, mas nunca recebem a senha.</li>
          <li>Avisa senha fraca, repetida, vazada ou na hora de trocar, e gera senhas novas.</li>
          <li>Tudo fica cifrado com uma senha só do cofre, separada da do Aion.</li>
        </ul>
        <Button variant="primary" onClick={() => setStep('password')} className="self-start">
          <ShieldCheck className="size-4" strokeWidth={1.5} aria-hidden />
          Criar o cofre
        </Button>
      </section>
    );
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4 rounded-lg border border-line bg-surface p-4 md:p-5">
      <div>
        <h3 className="text-sm font-semibold text-fg">Senha do cofre</h3>
        <p className="mt-1 text-sm text-muted">
          Separada da senha do Aion: quem entrar na sua conta ainda não abre o cofre. Ninguém, nem o servidor, recupera esta senha; por isso você recebe uma
          chave de recuperação no próximo passo.
        </p>
      </div>
      <NewVaultPassword onChange={setNext} autoFocus />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => setStep('intro')}>
          Voltar
        </Button>
        <Button type="submit" variant="primary" disabled={!next.ready || pending}>
          {pending ? <LoaderCircle className="size-4 animate-spin" strokeWidth={1.5} aria-hidden /> : null}
          {pending ? 'Criando…' : 'Criar o cofre'}
        </Button>
      </div>
    </form>
  );
}
