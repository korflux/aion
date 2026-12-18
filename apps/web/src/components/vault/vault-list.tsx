'use client';

// Lista do cofre (telas `cofre-lista`, `cofre-reutilizadas`, `cofre-tipo`, `cofre-filtro` e lista vazia): busca, os dois filtros que se combinam (V9: tipo e
// situação, com a contagem que o servidor já calcula respeitando o outro filtro), os itens com a inicial do nome no lugar do favicon e o selo, e "Novo item".
//
// - Celular: duas fileiras de chips (Tipo e Situação); "Novo item" é o botão flutuante e abre a folha dos tipos.
// - Desktop: "Tipo" e "Situação" são botões com menu de marca única e contagem; "Novo item" abre o menu dos tipos junto do botão.
// - No filtro Reutilizada os itens vêm agrupados pela mesma senha (o servidor ordena pelo grupo), com "Trocar" (abre o primeiro item do grupo) e "Aceitar o grupo".
// - Cabeçalho: estado da chave neste aparelho (Destrancado com "Trancar", ou Trancado com "Destrancar") e os ajustes do cofre.
//
// A busca espera o dono parar de digitar; o texto da busca vai na query string da API (é o que ele procura, não um segredo).
import { VAULT_ITEM_KINDS, VAULT_STATUSES, type VaultItem, type VaultItemKind, type VaultItemStatus, type VaultList as VaultListData } from '@aion/shared';
import { ChevronDown, FileText, KeyRound, Lock, LockOpen, LogIn, Plus, Search, Settings2, SquareAsterisk } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/settings/status-badge';
import { Alert } from '@/components/ui/alert';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Button, FLOATING_BUTTON_MOBILE } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Input } from '@/components/ui/input';
import { ListGroup, ListSkeleton } from '@/components/ui/list';
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu';
import { apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { useMediaQuery } from '@/lib/use-media-query';
import { useNow } from '@/lib/use-now';
import { acceptVaultItem, fetchVaultItems, lockVault } from './vault-api';
import { useVault } from './vault-context';
import { IconAction } from './secret-value';
import { KIND_LABELS, STATUS_LABELS, initialOf } from './vault-model';

export const KIND_ICONS: Record<VaultItemKind, typeof LogIn> = { login: LogIn, password: KeyRound, pin: SquareAsterisk, note: FileText };

/** A lista carregada guarda o filtro de situação com que foi pedida: ao trocar o filtro, a lista anterior segue na tela até a nova chegar, e o agrupamento
 * das reutilizadas vale só para a lista que o servidor já devolveu agrupada. */
type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; list: VaultListData; grouped: boolean };

export function VaultList() {
  const { route, go, changed, markChanged, csrfToken, withUnlock } = useVault();
  const desktop = useMediaQuery('(min-width: 768px)');
  const [kind, setKind] = useState<VaultItemKind | null>(null);
  const [status, setStatus] = useState<VaultItemStatus | null>(null);
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setSearched(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    fetchVaultItems({ kind: kind ?? undefined, status: status ?? undefined, q: searched }).then(
      (list) => !cancelled && setLoad({ status: 'ready', list, grouped: status === 'reused' }),
      (error: unknown) => !cancelled && setLoad({ status: 'error', message: apiErrorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [kind, status, searched, changed, attempt]);

  const selectedId = route.screen === 'item' ? route.id : null;
  const list = load.status === 'ready' ? load.list : null;

  async function acceptGroup(item: VaultItem) {
    try {
      await withUnlock(() => acceptVaultItem(item.id, true, true, csrfToken));
      toast.success('Grupo aceito como está. Um item novo com a mesma senha reabre o aviso.');
      markChanged();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <ListHeader />
      <label className="relative block">
        <span className="sr-only">Buscar no cofre</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" strokeWidth={1.5} aria-hidden />
        <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar no cofre" className="pl-9" autoComplete="off" />
      </label>
      {list ? (
        desktop ? (
          <div className="flex flex-wrap gap-2">
            <FilterMenu
              label="Tipo"
              valueLabel={kind ? KIND_LABELS[kind] : 'Tudo'}
              value={kind ?? 'all'}
              options={[{ value: 'all', label: 'Tudo', count: Object.values(list.counts.kind).reduce((a, b) => a + b, 0) }, ...VAULT_ITEM_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k], count: list.counts.kind[k] }))]}
              onChange={(value) => setKind(value === 'all' ? null : (value as VaultItemKind))}
            />
            <FilterMenu
              label="Situação"
              valueLabel={status ? STATUS_LABELS[status].label : 'Qualquer'}
              value={status ?? 'all'}
              options={[{ value: 'all', label: 'Qualquer' }, ...VAULT_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s].label, count: list.counts.status[s] }))]}
              onChange={(value) => setStatus(value === 'all' ? null : (value as VaultItemStatus))}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div role="group" aria-label="Tipo" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5">
              <Chip active={kind === null} onClick={() => setKind(null)}>
                Tudo
              </Chip>
              {VAULT_ITEM_KINDS.map((k) => (
                <Chip key={k} active={kind === k} count={list.counts.kind[k]} onClick={() => setKind(kind === k ? null : k)}>
                  {KIND_LABELS[k]}
                </Chip>
              ))}
            </div>
            <div role="group" aria-label="Situação" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5">
              <Chip active={status === null} onClick={() => setStatus(null)}>
                Qualquer
              </Chip>
              {VAULT_STATUSES.filter((s) => list.counts.status[s] > 0 || status === s).map((s) => (
                <Chip key={s} active={status === s} count={list.counts.status[s]} onClick={() => setStatus(status === s ? null : s)}>
                  {STATUS_LABELS[s].label}
                </Chip>
              ))}
            </div>
          </div>
        )
      ) : null}

      {load.status === 'loading' ? <ListSkeleton label="Carregando os itens" rows={4} /> : null}
      {load.status === 'error' ? (
        <Alert tone="danger" title="Não foi possível carregar os itens" action={<Button onClick={() => setAttempt((n) => n + 1)}>Tentar novamente</Button>}>
          {load.message}
        </Alert>
      ) : null}
      {list && list.items.length === 0 ? (
        list.counts.total === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-line p-5">
            <p className="text-sm font-medium text-fg">O cofre está vazio</p>
            <p className="text-sm text-muted">Guarde o primeiro login, senha, PIN ou nota em &ldquo;Novo item&rdquo;. Você também pode pedir a um agente com acesso que prepare um.</p>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-line p-5">
            <p className="text-sm text-muted">Nenhum item com esta busca ou estes filtros.</p>
            <Button
              size="sm"
              onClick={() => {
                setKind(null);
                setStatus(null);
                setQuery('');
              }}
            >
              Limpar filtros
            </Button>
          </div>
        )
      ) : null}
      {list && list.items.length > 0 ? (
        load.status === 'ready' && load.grouped ? (
          <ReusedGroups items={list.items} selectedId={selectedId} onOpen={(id) => go({ screen: 'item', id })} onAccept={acceptGroup} />
        ) : (
          <ListGroup aria-label="Itens do cofre">
            {list.items.map((item) => (
              <ItemRow key={item.id} item={item} selected={item.id === selectedId} onOpen={() => go({ screen: 'item', id: item.id })} />
            ))}
          </ListGroup>
        )
      ) : null}
      {desktop ? null : <NewItemButton floating />}
    </div>
  );
}

/** Estado da chave neste aparelho e o atalho dos ajustes do cofre. */
function ListHeader() {
  const { status, setStatus, csrfToken, requestUnlock, go } = useVault();
  const desktop = useMediaQuery('(min-width: 768px)');
  // O servidor tranca sozinho pelo prazo; o relógio só faz a tela acompanhar (o próximo pedido confirma de qualquer jeito).
  const now = useNow(15_000);
  const unlocked = status.unlockedUntil !== null && new Date(status.unlockedUntil).getTime() > now;
  async function lock() {
    try {
      setStatus(await lockVault(csrfToken));
      toast.success('Cofre trancado neste aparelho.');
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }
  return (
    <div className="flex items-center gap-2">
      {/* O texto visível é só o estado, para caber ao lado de "Novo item" na coluna de 300 px da lista; a ação vai no nome acessível, que começa pelo texto visível. */}
      <Button
        variant="ghost"
        size="sm"
        onClick={unlocked ? lock : () => void requestUnlock()}
        aria-label={unlocked ? 'Destrancado · Trancar' : 'Trancado · Destrancar'}
        className="-ml-2 gap-1.5 text-muted"
      >
        {unlocked ? <LockOpen className="size-4" strokeWidth={1.5} aria-hidden /> : <Lock className="size-4" strokeWidth={1.5} aria-hidden />}
        {unlocked ? 'Destrancado' : 'Trancado'}
      </Button>
      <span className="flex-1" />
      <IconAction label="Ajustes do cofre" icon={Settings2} onClick={() => go({ screen: 'settings' })} />
      {desktop ? <NewItemButton /> : null}
    </div>
  );
}

function ItemRow({ item, selected, onOpen }: { item: VaultItem; selected: boolean; onOpen: () => void }) {
  const detail = [item.host ?? KIND_LABELS[item.kind], item.usernameMasked ?? item.label].filter(Boolean).join(' · ');
  const badge = item.status ? STATUS_LABELS[item.status] : null;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
          selected && 'bg-selected',
        )}
      >
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md bg-panel text-sm font-semibold text-fg">
          {initialOf(item.name)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-fg">{item.name}</span>
          <span className="truncate text-[13px]/[18px] text-muted">{detail}</span>
        </span>
        {badge && item.status !== 'strong' ? <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge> : null}
      </button>
    </li>
  );
}

function ReusedGroups({ items, selectedId, onOpen, onAccept }: { items: VaultItem[]; selectedId: string | null; onOpen: (id: string) => void; onAccept: (item: VaultItem) => void }) {
  const groups = new Map<string, VaultItem[]>();
  // Item sem grupo (não deveria vir no filtro Reutilizada) vira um grupo próprio, em vez de quebrar a tela.
  for (const item of items) {
    const key = item.reuse?.groupKey ?? item.id;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px]/[18px] text-muted">Itens agrupados pela mesma senha. Quem compara é o servidor; os agentes só sabem que a senha se repete.</p>
      {[...groups.values()].map((group) => (
        <section key={group[0]!.reuse?.groupKey ?? group[0]!.id} aria-label={`Mesma senha em ${group.length} itens`} className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-subtle">Mesma senha em {group.length} itens</p>
          <ListGroup>
            {group.map((item) => (
              <ItemRow key={item.id} item={item} selected={item.id === selectedId} onOpen={() => onOpen(item.id)} />
            ))}
          </ListGroup>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" onClick={() => onOpen(group[0]!.id)}>
              Trocar
            </Button>
            <Button size="sm" onClick={() => onAccept(group[0]!)}>
              Aceitar o grupo
            </Button>
          </div>
        </section>
      ))}
    </div>
  );
}

function FilterMenu({ label, valueLabel, value, options, onChange }: { label: string; valueLabel: string; value: string; options: { value: string; label: string; count?: number }[]; onChange: (value: string) => void }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="sm" aria-label={`${label}: ${valueLabel}`}>
          <span className="text-muted">{label}:</span> {valueLabel}
          <ChevronDown className="size-3.5 text-muted" strokeWidth={1.5} aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="start">
        <MenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value}>
              <span className="flex-1">{option.label}</span>
              {option.count === undefined ? null : <span className="text-xs text-subtle">{option.count}</span>}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

/** "Novo item": menu dos tipos no desktop, botão flutuante com a folha dos tipos no celular (`cofre-tipo`). */
function NewItemButton({ floating = false }: { floating?: boolean }) {
  const { go } = useVault();
  const [open, setOpen] = useState(false);
  if (!floating) {
    return (
      <Menu>
        <MenuTrigger asChild>
          <Button size="sm" variant="primary">
            <Plus className="size-4" strokeWidth={1.5} aria-hidden />
            Novo item
          </Button>
        </MenuTrigger>
        <MenuContent>
          {VAULT_ITEM_KINDS.map((kind) => {
            const Icon = KIND_ICONS[kind];
            return (
              <MenuItem key={kind} onSelect={() => go({ screen: 'new', kind })}>
                <Icon className="size-4" strokeWidth={1.5} aria-hidden />
                {KIND_LABELS[kind]}
              </MenuItem>
            );
          })}
        </MenuContent>
      </Menu>
    );
  }
  return (
    <>
      <Button variant="primary" className={FLOATING_BUTTON_MOBILE} onClick={() => setOpen(true)}>
        <Plus className="size-4" strokeWidth={1.5} aria-hidden />
        Novo item
      </Button>
      <BottomSheet open={open} onOpenChange={setOpen}>
        <BottomSheetContent title="Novo item">
          <SheetHeader title="Novo item" description="O que você quer guardar?" />
          <SheetOptions>
            {VAULT_ITEM_KINDS.map((kind) => {
              const Icon = KIND_ICONS[kind];
              return (
                <SheetOption
                  key={kind}
                  icon={<Icon className="size-5" strokeWidth={1.5} aria-hidden />}
                  label={KIND_LABELS[kind]}
                  detail={kind === 'login' ? 'Site, usuário e senha' : kind === 'password' ? 'Wi-Fi, cofre, aparelho' : kind === 'pin' ? 'Só números' : 'Texto inteiro secreto'}
                  onClick={() => {
                    setOpen(false);
                    go({ screen: 'new', kind });
                  }}
                />
              );
            })}
          </SheetOptions>
        </BottomSheetContent>
      </BottomSheet>
    </>
  );
}
