'use client';

// Configurações → Conexões: o corpo da seção no modal (`settings-modal.tsx`).
//
// - Desktop (768 px ou mais): os cinco cartões empilhados, como sempre (OpenCode Go, Anthropic, Composio, Pesquisa na web e Python); `?conexao=` é ignorado.
// - Celular, sem `?conexao=`: a lista-resumo do catálogo (`cfgConexoes` em `docs/identidade/telas/12-celular-e-app.html`): provedores de modelo, a chave e as
//   contas do Composio e os outros serviços, uma linha por item com o estado SEMPRE no selo. Cada linha abre o detalhe.
// - Celular, com `?conexao=<id>` (`CONNECTIONS` em `settings-sections.ts`): o detalhe é o cartão que já existe, sozinho, com o Voltar do modal à lista.
//
// A lista só lê, pelas mesmas rotas dos cartões (credenciais, contas do Composio, pesquisa na web e Python), e nunca altera nada: salvar, liberar e remover ficam
// no detalhe. Cada leitura falha sozinha: a linha diz que o estado não foi lido e o detalhe tem o "Tentar novamente" do cartão. As contas são lidas ao vivo no
// Composio, como no cartão, e só com a chave do Composio salva.
import type { BotSummary, ConnectorAccountView, CredentialStatus, CredentialsOverview, PythonStatus, WebSearchSettings as WebSearchState } from '@aion/shared';
import { Blocks, ChevronRight, Code, Cpu, Globe, KeyRound, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useBots } from '@/components/bots/bots-store';
import { ListGroup, SectionLabel } from '@/components/ui/list';
import { useMediaQuery } from '@/lib/use-media-query';
import { ConnectorSettings } from './connector-settings';
import { fetchConnectorAccounts, fetchCredentials } from './credentials-api';
import { AnthropicSettings, ProviderSettings } from './provider-settings';
import { PYTHON_STATES, PythonSettings } from './python-settings';
import { fetchPythonStatus, fetchWebSearchSettings } from './settings-api';
import { CONNECTION_PARAM, connectionOf, type ConnectionId } from './settings-sections';
import { ConnectorAccountStatusBadge, StatusBadge } from './status-badge';
import { useSettingsHref } from './use-settings-href';
import { WebSearchSettings } from './web-search-settings';

/** O cartão de cada conexão, que o detalhe do celular mostra sozinho (o desktop mostra os cinco, na ordem de `CONNECTIONS`). */
const CARDS: Readonly<Record<ConnectionId, () => ReactNode>> = {
  opencode: () => <ProviderSettings />,
  anthropic: () => <AnthropicSettings />,
  composio: () => <ConnectorSettings />,
  web: () => <WebSearchSettings />,
  python: () => <PythonSettings />,
};

export function ConnectionsSettings() {
  const desktop = useMediaQuery('(min-width: 768px)');
  const connection = connectionOf(useSearchParams().get(CONNECTION_PARAM));
  if (desktop) {
    return (
      <>
        <ProviderSettings />
        <AnthropicSettings />
        <ConnectorSettings />
        <WebSearchSettings />
        <PythonSettings />
      </>
    );
  }
  if (connection) return <>{CARDS[connection.id]()}</>;
  return <ConnectionsOverview />;
}

/** Uma leitura da lista: `null` enquanto lê, `'error'` se falhou. `read` é uma das funções fixas da API (não muda entre renderizações); `enabled` falso não lê (as contas, sem a chave do Composio). */
function useRead<T>(read: () => Promise<T>, enabled = true): T | 'error' | null {
  const [value, setValue] = useState<T | 'error' | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    read().then(
      (result) => {
        if (!cancelled) setValue(result);
      },
      () => {
        if (!cancelled) setValue('error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [read, enabled]);
  return value;
}

const NOT_READ = 'Não foi possível ler o estado. Abra para tentar de novo.';

/** Linha da lista (ListRow do catálogo): ícone, nome, uma linha de detalhe, o selo do estado e a seta; a linha inteira leva ao detalhe. */
function OverviewRow({ href, icon: Icon, title, detail, badge }: { href: string; icon: LucideIcon; title: string; detail: string | null; badge?: ReactNode }) {
  return (
    <li>
      <Link
        href={href}
        scroll={false}
        aria-busy={detail === null || undefined}
        className="flex min-h-16 items-center gap-3 px-3 py-2.5 hover:bg-surface-hover active:bg-selected focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      >
        <Icon className="size-[18px] shrink-0 text-muted" strokeWidth={1.5} aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-fg">{title}</span>
          {detail === null ? (
            <span aria-hidden className="mt-1.5 h-2.5 w-2/3 animate-pulse rounded-full bg-selected" />
          ) : (
            <span className="truncate text-[13px]/[18px] text-muted">{detail}</span>
          )}
        </span>
        {badge}
        <ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />
      </Link>
    </li>
  );
}

const pluralModels = (count: number) => `${count} ${count === 1 ? 'modelo' : 'modelos'}`;

/** Linha de um provedor de modelos: a chave mascarada e o total de modelos, ou a falta da chave (obrigatória no OpenCode Go, opcional na Anthropic). */
function providerRow(status: CredentialStatus | 'error' | null, required: boolean): { detail: string | null; badge?: ReactNode } {
  if (status === null) return { detail: null };
  if (status === 'error') return { detail: NOT_READ };
  if (!status.configured) {
    return {
      detail: required ? 'Sem chave: os agentes não rodam' : 'Opcional: libera os modelos Claude',
      badge: <StatusBadge tone={required ? 'warning' : 'neutral'}>Sem chave</StatusBadge>,
    };
  }
  const models = status.modelCount === null ? '' : ` · ${pluralModels(status.modelCount)}`;
  return { detail: `Chave ${status.masked ?? ''}${models}`, badge: <StatusBadge tone="success">Ativa</StatusBadge> };
}

const listFormat = new Intl.ListFormat('pt-BR', { style: 'long', type: 'conjunction' });

/** O detalhe de uma conta: desconectada, sem agente, ou os agentes liberados pelo nome (a quantidade, se a lista dos agentes não os tem). */
function accountDetail(account: ConnectorAccountView, bots: readonly BotSummary[]): string {
  if (account.status === 'disconnected') return 'Desconectada no Composio';
  if (account.botIds.length === 0) return 'Nenhum agente liberado';
  const names = account.botIds.flatMap((id) => bots.find((bot) => bot.id === id)?.name ?? []);
  if (names.length < account.botIds.length) return `Liberada para ${account.botIds.length} ${account.botIds.length === 1 ? 'agente' : 'agentes'}`;
  return `Liberada para ${listFormat.format(names)}`;
}

function ConnectionsOverview() {
  const settingsHref = useSettingsHref();
  const href = (id: ConnectionId) => settingsHref('conexoes', id);
  const credentials = useRead<CredentialsOverview>(fetchCredentials);
  const connectorReady = credentials !== null && credentials !== 'error' && credentials.connector.configured;
  const accounts = useRead(fetchConnectorAccounts, connectorReady);
  const web = useRead<WebSearchState>(fetchWebSearchSettings);
  const python = useRead<PythonStatus>(fetchPythonStatus);
  const bots = useBots();

  const of = (kind: keyof CredentialsOverview) => (credentials === null || credentials === 'error' ? credentials : credentials[kind]);
  const opencode = providerRow(of('provider'), true);
  const anthropic = providerRow(of('anthropic'), false);
  const connector = of('connector');
  const pythonState = python === null || python === 'error' ? null : PYTHON_STATES[python.status];

  return (
    <div>
      <SectionLabel as="h3">Provedores de modelo</SectionLabel>
      <ListGroup>
        <OverviewRow href={href('opencode')} icon={Cpu} title="OpenCode Go" {...opencode} />
        <OverviewRow href={href('anthropic')} icon={Cpu} title="Anthropic" {...anthropic} />
      </ListGroup>

      <SectionLabel as="h3">Composio</SectionLabel>
      <ListGroup>
        <OverviewRow
          href={href('composio')}
          icon={KeyRound}
          title="Chave do Composio"
          detail={connector === null ? null : connector === 'error' ? NOT_READ : connector.configured ? `Chave ${connector.masked ?? ''}` : 'Sem chave: os agentes ficam sem as ferramentas dos apps'}
          badge={
            connector === null || connector === 'error' ? undefined : connector.configured ? (
              <StatusBadge tone="success">Ativa</StatusBadge>
            ) : (
              <StatusBadge tone="neutral">Sem chave</StatusBadge>
            )
          }
        />
        {connectorReady && accounts === null ? <OverviewRow href={href('composio')} icon={Blocks} title="Contas conectadas" detail={null} /> : null}
        {connectorReady && accounts === 'error' ? <OverviewRow href={href('composio')} icon={Blocks} title="Contas conectadas" detail="Não foi possível ler as contas. Abra para tentar de novo." /> : null}
        {connectorReady && accounts !== null && accounts !== 'error'
          ? accounts.accounts.map((account) => (
              <OverviewRow
                key={account.id}
                href={href('composio')}
                icon={Blocks}
                title={account.label}
                detail={accountDetail(account, bots.bots)}
                badge={<ConnectorAccountStatusBadge status={account.status} />}
              />
            ))
          : null}
      </ListGroup>
      {connectorReady && accounts !== null && accounts !== 'error' && accounts.accounts.length === 0 ? (
        <p className="mt-1.5 text-xs text-muted">Nenhuma conta conectada no Composio.</p>
      ) : null}

      <SectionLabel as="h3">Outros</SectionLabel>
      <ListGroup>
        <OverviewRow
          href={href('web')}
          icon={Globe}
          title="Pesquisa na web"
          detail={web === null ? null : web === 'error' ? NOT_READ : web.key.configured ? `Parallel · chave ${web.key.masked ?? ''}` : 'Parallel · uso anônimo'}
          badge={web === null || web === 'error' ? undefined : web.enabled ? <StatusBadge tone="success">Ligada</StatusBadge> : <StatusBadge tone="neutral">Desligada</StatusBadge>}
        />
        <OverviewRow
          href={href('python')}
          icon={Code}
          title="Python"
          detail={python === null ? null : python === 'error' ? NOT_READ : 'Cálculos e arquivos num sandbox, sem internet'}
          badge={pythonState ? <StatusBadge tone={pythonState.tone}>{pythonState.badge}</StatusBadge> : undefined}
        />
      </ListGroup>
    </div>
  );
}
