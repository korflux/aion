'use client';

// Modal de Configurações (plano "agentes com perfil", UI-02 revista; 9 seções com o Cofre, V14 do plano do cofre): as seções de `settings-sections.ts` num diálogo sobre a tela em que o dono está, aberto e
// fechado pela query `?config=<secao>`. A URL é a fonte do estado: o link é compartilhável, o Voltar do navegador fecha o modal e as rotas antigas de
// `/configuracoes/*` chegam aqui pelos 308 de `next.config.ts`.
//
// - Desktop (768 px ou mais): diálogo largo, navegação das seções à esquerda e o conteúdo rolando à direita; `?config=` vazio mostra Geral. Trocar de seção usa
//   `replace`, para o Voltar fechar o modal em vez de percorrer as seções.
// - Celular: tela cheia; `?config=` vazio é a lista das seções (nome e descrição), e cada seção é uma tela com "Voltar" à lista. O detalhe de uma conexão
//   (`&conexao=`) tem o nome dela no cabeçalho e "Voltar" à lista de Conexões; o editor de um agente (`&agente=`) tem cabeçalho próprio (`bot-editor.tsx`, catálogo
//   `agenteAjustes`), então o do modal some no celular e fica só como nome acessível do diálogo.
// - Fechar (X, Esc ou toque fora) troca a URL pela mesma sem `config`, com `replace`, mantendo os outros parâmetros (como `?artefato=`).
// - Uma tela com alteração não salva (o formulário do cofre) pergunta antes de fechar, de trocar de seção e do "Voltar" do celular (`leave-guard.ts`).
// - No Cofre do celular, o item ou a tela aberta (`&item=`) volta à lista do cofre; o título fica "Cofre", e cada tela do cofre mostra o próprio nome.
//
// O conteúdo de cada seção são os componentes que antes formavam as páginas de Configurações, cada um com a própria leitura e o próprio erro.
import { botIdParamsSchema } from '@aion/shared';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowLeft, ChevronRight, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { AccountPanel } from '@/components/account/account-panel';
import { ActivitiesView } from '@/components/activities/activities-view';
import { SoulAutolearnSwitch } from '@/components/agent/soul-learnings';
import { ApprovalRulesView } from '@/components/approvals/rules-view';
import { StorageCard } from '@/components/files/storage-card';
import { GlobalMemory } from '@/components/memory/memory-editor';
import { TAB_BAR_RESERVE, TabBar } from '@/components/shell/tab-bar';
import { useTabBar } from '@/components/shell/tab-bar-visibility';
import { NotificationsPanel } from '@/components/push/notifications-panel';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { focusOrigin } from '@/lib/focus-origin';
import { useMediaQuery } from '@/lib/use-media-query';
import { VaultSection } from '@/components/vault/vault-section';
import { AgentsSettings } from './agents-settings';
import { ConnectionsSettings } from './connections-settings';
import { leaveGuarded } from './leave-guard';
import { MonthlySpend } from './monthly-spend';
import { OrphanItems } from './orphan-items';
import { OwnerNameSettings } from './owner-name-settings';
import { PreferencesSettings } from './preferences-settings';
import {
  AGENT_PARAM,
  CONNECTION_PARAM,
  SETTINGS_PARAM,
  SETTINGS_SECTIONS,
  VAULT_ITEM_PARAM,
  connectionOf,
  settingsHref,
  settingsSectionOf,
  withoutSettings,
  type SettingsSectionId,
} from './settings-sections';

/** O corpo de cada seção. As seções que juntam várias peças as empilham com o mesmo espaçamento. */
function SectionBody({ id }: { id: SettingsSectionId }) {
  switch (id) {
    case 'geral':
      return (
        <>
          <MonthlySpend />
          <OwnerNameSettings />
          <PreferencesSettings />
          <section aria-label="Alma" className="rounded-lg border border-line bg-panel p-4">
            <SoulAutolearnSwitch />
          </section>
        </>
      );
    case 'agentes':
      return <AgentsSettings />;
    case 'conexoes':
      return <ConnectionsSettings />;
    case 'permissoes':
      return <ApprovalRulesView />;
    case 'regras':
      return <GlobalMemory />;
    case 'notificacoes':
      return <NotificationsPanel />;
    case 'cofre':
      return <VaultSection />;
    case 'dados':
      return (
        <>
          <StorageCard />
          <OrphanItems />
          <ActivitiesView />
        </>
      );
    case 'seguranca':
      return <AccountPanel />;
  }
}

/** Link que passa pelo guarda de saída: com alteração não salva, o clique espera a confirmação e a navegação sai por `go`. */
function guardLink(event: MouseEvent, go: () => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  leaveGuarded(go);
}

const sectionInfo = (id: SettingsSectionId) => SETTINGS_SECTIONS.find((section) => section.id === id)!;

function CloseButton() {
  return (
    <DialogPrimitive.Close asChild>
      <Button variant="ghost" size="icon" aria-label="Fechar Configurações" className="max-md:hidden">
        <X className="size-4" strokeWidth={1.5} aria-hidden />
      </Button>
    </DialogPrimitive.Close>
  );
}

/** Navegação do desktop: um link por seção, com a atual marcada. */
function SectionNav({ current, hrefFor }: { current: SettingsSectionId; hrefFor: (id: SettingsSectionId) => string }) {
  const router = useRouter();
  return (
    <nav aria-label="Seções de Configurações" className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-3">
      {SETTINGS_SECTIONS.map(({ id, label, icon: Icon }) => (
        <Link
          key={id}
          href={hrefFor(id)}
          replace
          scroll={false}
          onClick={(event) => guardLink(event, () => router.replace(hrefFor(id), { scroll: false }))}
          aria-current={id === current ? 'page' : undefined}
          className={cn(
            'flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-focus',
            id === current && 'bg-selected text-fg',
          )}
        >
          <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
          <span className="min-w-0 truncate">{label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Lista das seções no celular (`?config=` vazio): uma linha por seção, com o nome e a descrição, agrupadas nos três blocos de `block` (passo 7 do plano do celular). */
function SectionList({ hrefFor }: { hrefFor: (id: SettingsSectionId) => string }) {
  return (
    <div className="flex flex-col gap-2 px-4 pt-2 pb-6">
      {([1, 2, 3] as const).map((block) => (
        <ul key={block} className="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">
          {SETTINGS_SECTIONS.filter((section) => section.block === block).map(({ id, label, description, icon: Icon }) => (
            <li key={id}>
              <Link href={hrefFor(id)} scroll={false} className="flex min-h-14 items-center gap-3 px-3 py-3 hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus">
                <Icon className="size-[18px] shrink-0 text-muted" strokeWidth={1.5} aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium text-fg">{label}</span>
                  <span className="truncate text-[13px]/[18px] text-muted">{description}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

function SectionContent({ id }: { id: SettingsSectionId }) {
  return (
    <div className="flex flex-col gap-4 px-4 pb-10 pt-2 md:px-6 md:pt-5">
      <h2 className="text-[16px]/[24px] font-semibold text-fg max-md:sr-only">{sectionInfo(id).label}</h2>
      <SectionBody id={id} />
    </div>
  );
}

export function SettingsModal() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const desktop = useMediaQuery('(min-width: 768px)');
  const tabBar = useTabBar();
  const requested = settingsSectionOf(params.get(SETTINGS_PARAM));
  const open = requested !== null;
  const search = params.toString();
  const hrefFor = (id?: SettingsSectionId) => settingsHref(pathname, search, id);
  // Item aberto no celular: a conexão em Conexões e o agente em Agentes (um id que não é UUID cai na lista, como em `agents-settings.tsx`).
  const connection = !desktop && requested === 'conexoes' ? connectionOf(params.get(CONNECTION_PARAM)) : null;
  const editingAgent = !desktop && requested === 'agentes' && botIdParamsSchema.safeParse({ id: params.get(AGENT_PARAM) }).success;
  // No Cofre do celular, uma tela aberta dentro da seção (item, formulário, ajustes) volta à lista do cofre, não à lista das seções.
  const vaultInner = !desktop && requested === 'cofre' && Boolean(params.get(VAULT_ITEM_PARAM));

  // Quem abriu o modal (o link da engrenagem, de um aviso...) recebe o foco de volta ao fechar: o modal é controlado pela URL, sem `Dialog.Trigger`.
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) opener.current = focusOrigin();
  }, [open]);

  if (!open) return null;
  // No desktop não há lista: `?config=` vazio (ou desconhecido) mostra Geral.
  const section: SettingsSectionId | null = requested === 'indice' ? (desktop ? 'geral' : null) : requested;
  const close = () => leaveGuarded(() => router.replace(withoutSettings(pathname, search), { scroll: false }));
  const backHref = connection ? hrefFor('conexoes') : vaultInner ? hrefFor('cofre') : hrefFor();

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => (next ? undefined : close())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60 data-[state=open]:animate-[overlay-in_200ms_var(--ease-out)]" />
        {/* O título muda com a tela (Configurações no desktop; Ajustes ou a seção no celular), então o E2E acha o modal pelo `data-testid`. */}
        <DialogPrimitive.Content
          data-testid="settings-dialog"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
          className={cn(
            'fixed z-50 flex flex-col overflow-hidden bg-surface shadow-float data-[state=open]:animate-[overlay-in_200ms_var(--ease-out)]',
            'inset-0 h-dvh w-full pt-[env(safe-area-inset-top)]',
            'md:inset-auto md:left-1/2 md:top-1/2 md:h-[min(85dvh,760px)] md:w-[calc(100%-4rem)] md:max-w-[1000px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:border-line md:pt-0',
          )}
        >
          <header className={cn('flex h-12 md:h-[52px] shrink-0 items-center gap-2 border-b border-line px-4 md:px-5', editingAgent && 'max-md:hidden')}>
            {!desktop && section !== null ? (
              <Button asChild variant="ghost" size="icon">
                <Link
                  href={backHref}
                  replace
                  scroll={false}
                  onClick={(event) => guardLink(event, () => router.replace(backHref, { scroll: false }))}
                  aria-label={connection ? 'Voltar às conexões' : vaultInner ? 'Voltar ao cofre' : 'Voltar às seções'}
                >
                  <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
                </Link>
              </Button>
            ) : null}
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-[18px]/[26px] font-semibold text-fg">
              {desktop ? 'Configurações' : connection ? connection.label : section !== null ? sectionInfo(section).label : 'Ajustes'}
            </DialogPrimitive.Title>
            <CloseButton />
          </header>
          <div className="flex min-h-0 flex-1">
            {desktop && section !== null ? <SectionNav current={section} hrefFor={hrefFor} /> : null}
            {/* `key` pela seção e pela conexão aberta: trocar de tela volta a rolagem ao topo e remonta as leituras dela. */}
            <div key={`${section ?? 'lista'}:${connection?.id ?? ''}`} className={cn('min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain', tabBar.visible && TAB_BAR_RESERVE)}>
              {section === null ? <SectionList hrefFor={hrefFor} /> : <SectionContent id={section} />}
            </div>
          </div>
          <TabBar inSettings />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
