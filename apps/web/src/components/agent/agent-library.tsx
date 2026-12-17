'use client';

// Página da Biblioteca do agente (`/bots/[id]/biblioteca`, A12 do plano "agentes com perfil"): docs, tabelas e arquivos do agente numa lista só, do mais recente
// para o mais antigo, paginada no servidor (`GET /api/bots/:id/library`, 30 por página, "Carregar mais"). Filtro por tipo e busca pelo título vão ao servidor,
// com a busca esperando o dono parar de digitar. Ações: doc e tabela (os diálogos de criação, com o agente já marcado) e "Enviar arquivo", que guarda o arquivo
// na conversa do agente fora de qualquer mensagem; as três ficam atrás de "Novo", num menu no desktop (W7 do plano do web) e numa folha sob o botão flutuante no
// celular (passo 5 do plano do celular). Doc e tabela abrem na página própria; arquivo abre a lista de arquivos do agente, que mostra o conteúdo e permite excluir.
import { ATTACHMENT_UPLOAD_MAX, LIBRARY_QUERY_MAX, type Bot, type LibraryItem, type LibraryItemType, type LibraryPage } from '@aion/shared';
import { FileText, Image as ImageIcon, LoaderCircle, Paperclip, Plus, SearchX, Shapes, Table2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { artifactPageHref } from '@/components/artifacts/artifact-card';
import { NewTableDialog } from '@/components/tables/new-table-dialog';
import { BotLoadError, BotLoading, BotNotFound } from '@/components/bots/bot-states';
import { useBots } from '@/components/bots/bots-store';
import { useBot } from '@/components/bots/use-bot';
import { uploadLibraryFile } from '@/components/conversation/attachments-api';
import { FILE_PICKER_ACCEPT } from '@/components/conversation/use-attachments';
import { NewDocDialog } from '@/components/docs/new-doc';
import { EmptyState, PageHeader } from '@/components/page';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Button, FLOATING_BUTTON } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiErrorMessage, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/format';
import { useSession } from '@/lib/session-context';

/** Espera depois da última tecla antes de buscar. */
const SEARCH_DEBOUNCE_MS = 300;

const TYPE_FILTERS: readonly { value: 'all' | LibraryItemType; label: string }[] = [
  { value: 'all', label: 'Tudo' },
  { value: 'doc', label: 'Docs' },
  { value: 'table', label: 'Tabelas' },
  { value: 'file', label: 'Arquivos' },
];

const KIND_LABEL: Record<LibraryItemType, string> = { doc: 'Doc', table: 'Tabela', file: 'Arquivo' };

/** Endereço da consulta da Biblioteca: tipo, busca e cursor só quando presentes (o servidor recusa campo vazio). */
export function libraryUrl(botId: string, type: 'all' | LibraryItemType, query: string, cursor: string | null): string {
  const params = new URLSearchParams();
  if (type !== 'all') params.set('type', type);
  const q = query.trim().slice(0, LIBRARY_QUERY_MAX);
  if (q !== '') params.set('q', q);
  if (cursor !== null) params.set('cursor', cursor);
  const search = params.toString();
  return `/api/bots/${botId}/library${search ? `?${search}` : ''}`;
}

/** Destino de cada item: a página própria do doc ou da tabela; o arquivo, a lista de arquivos do agente. */
export const libraryItemHref = (botId: string, item: LibraryItem): string =>
  item.type === 'file' ? `/bots/${botId}/arquivos` : artifactPageHref({ type: item.type, id: item.id });

function ItemIcon({ item }: { item: LibraryItem }) {
  const Icon = item.type === 'doc' ? FileText : item.type === 'table' ? Table2 : item.file?.kind === 'image' ? ImageIcon : Paperclip;
  return <Icon aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.5} />;
}

type ListLoad = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; items: LibraryItem[]; nextCursor: string | null };

function Library({ bot }: { bot: Bot }) {
  const { csrfToken } = useSession();
  const { bots } = useBots();
  const [type, setType] = useState<'all' | LibraryItemType>('all');
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [load, setLoad] = useState<ListLoad>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  /** Incrementar relê a primeira página (tentar de novo, arquivo enviado). */
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState<'doc' | 'table' | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const archived = bot.archivedAt !== null;

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<LibraryPage>(libraryUrl(bot.id, type, query, null)).then(
      (page) => {
        if (!cancelled) setLoad({ status: 'ready', items: page.items, nextCursor: page.nextCursor });
      },
      (error: unknown) => {
        if (!cancelled) setLoad({ status: 'error', message: apiErrorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bot.id, type, query, reloadKey]);

  async function loadMore() {
    if (load.status !== 'ready' || load.nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await apiFetch<LibraryPage>(libraryUrl(bot.id, type, query, load.nextCursor));
      setLoad((current) => (current.status === 'ready' ? { status: 'ready', items: [...current.items, ...page.items], nextCursor: page.nextCursor } : current));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    } finally {
      setLoadingMore(false);
    }
  }

  async function upload(files: File[]) {
    if (files.length === 0 || uploading) return;
    setUploading(true);
    let sent = 0;
    for (const file of files) {
      if (file.size > ATTACHMENT_UPLOAD_MAX) {
        toast.error(`${file.name}: o arquivo passa do limite de ${Math.round(ATTACHMENT_UPLOAD_MAX / 1024 / 1024)} MB.`);
        continue;
      }
      try {
        await uploadLibraryFile(bot.id, file, file.name, csrfToken, new AbortController().signal);
        sent += 1;
      } catch (error) {
        toast.error(`${file.name}: ${apiErrorMessage(error)}`);
      }
    }
    setUploading(false);
    if (sent > 0) {
      toast(sent === 1 ? 'Arquivo enviado' : `${sent} arquivos enviados`);
      setReloadKey((value) => value + 1);
    }
  }

  const filtered = type !== 'all' || query.trim() !== '';

  return (
    <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col">
      <PageHeader title={`Biblioteca de ${bot.name}`} />
      <div className="flex flex-col gap-4 px-4 pb-8 max-md:pb-24 md:px-6">
        {archived ? null : (
          // "Novo" num menu junto do botão (W7; catálogo do web, "Biblioteca: novo"): doc, tabela ou enviar arquivo, as mesmas três da folha do celular.
          <Menu>
            <MenuTrigger asChild>
              <Button size="sm" variant="secondary" className="self-start max-md:hidden" disabled={uploading} aria-busy={uploading || undefined}>
                {uploading ? <LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.5} /> : <Plus aria-hidden className="size-4" strokeWidth={1.5} />}
                Novo
              </Button>
            </MenuTrigger>
            <MenuContent align="start">
              <MenuItem onSelect={() => setCreating('doc')}>
                <FileText aria-hidden className="size-4 text-muted" strokeWidth={1.5} />
                Doc
              </MenuItem>
              <MenuItem onSelect={() => setCreating('table')}>
                <Table2 aria-hidden className="size-4 text-muted" strokeWidth={1.5} />
                Tabela
              </MenuItem>
              <MenuItem onSelect={() => fileRef.current?.click()}>
                <Upload aria-hidden className="size-4 text-muted" strokeWidth={1.5} />
                Enviar arquivo
              </MenuItem>
            </MenuContent>
          </Menu>
        )}
        {/* No celular as três criações ficam atrás do botão flutuante "Novo", numa folha (passo 5 do plano do celular); o seletor de arquivo é o mesmo. */}
        {archived ? null : (
          <>
            <Button
              variant="primary"
              className={cn(FLOATING_BUTTON, 'md:hidden')}
              aria-haspopup="dialog"
              onClick={() => setNewSheetOpen(true)}
            >
              <Plus aria-hidden className="size-4" strokeWidth={1.5} />
              Novo
            </Button>
            <BottomSheet open={newSheetOpen} onOpenChange={setNewSheetOpen}>
              <BottomSheetContent title="Novo na Biblioteca">
                <SheetHeader title={`Novo na Biblioteca de ${bot.name}`} />
                <SheetOptions>
                  <SheetOption icon={<FileText strokeWidth={1.5} />} label="Doc" detail="Texto em Markdown, com versões" onClick={() => { setNewSheetOpen(false); setCreating('doc'); }} />
                  <SheetOption icon={<Table2 strokeWidth={1.5} />} label="Tabela" detail="Colunas, registros e vistas" onClick={() => { setNewSheetOpen(false); setCreating('table'); }} />
                  <SheetOption icon={<Upload strokeWidth={1.5} />} label="Enviar arquivo" detail="Fica guardado na Biblioteca" disabled={uploading} onClick={() => { setNewSheetOpen(false); fileRef.current?.click(); }} />
                </SheetOptions>
              </BottomSheetContent>
            </BottomSheet>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={FILE_PICKER_ACCEPT}
              className="hidden"
              aria-label="Escolher arquivos para a Biblioteca"
              onChange={(event) => {
                void upload(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
          </>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {/* No celular os tipos são chips de 32 (catálogo, "Biblioteca"), com o ativo em `action`; no desktop seguem como botões pequenos. */}
          <div role="group" aria-label="Tipo" className="flex gap-1 max-md:-mx-4 max-md:gap-2 max-md:overflow-x-auto max-md:px-4">
            {TYPE_FILTERS.map((filter) => (
              <Button
                key={filter.value}
                size="sm"
                variant={type === filter.value ? 'secondary' : 'ghost'}
                aria-pressed={type === filter.value}
                onClick={() => setType(filter.value)}
                className={cn('shrink-0 max-md:h-8 max-md:rounded-full max-md:border max-md:border-line max-md:px-3 max-md:text-[13px]', type === filter.value && 'max-md:border-transparent max-md:bg-action max-md:text-action-fg max-md:hover:bg-action')}
              >
                {filter.label}
              </Button>
            ))}
          </div>
          <Input
            type="search"
            aria-label="Buscar pelo título"
            placeholder="Buscar pelo título"
            value={typed}
            maxLength={LIBRARY_QUERY_MAX}
            onChange={(event) => setTyped(event.target.value)}
            className="sm:ml-auto sm:max-w-64"
          />
        </div>

        {load.status === 'loading' ? (
          <p role="status" className="text-sm text-muted">
            Carregando a Biblioteca…
          </p>
        ) : load.status === 'error' ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-danger">{load.message}</p>
            <Button size="sm" variant="secondary" onClick={() => setReloadKey((value) => value + 1)}>
              Tentar novamente
            </Button>
          </div>
        ) : load.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={SearchX}>Nada encontrado com esse filtro.</EmptyState>
          ) : (
            <EmptyState icon={Shapes}>A Biblioteca de {bot.name} está vazia. Docs, tabelas e arquivos do agente aparecem aqui.</EmptyState>
          )
        ) : (
          <>
            <ul aria-label="Itens da Biblioteca" className="-mx-2 flex flex-col">
              {load.items.map((item) => (
                <li key={`${item.type}:${item.id}`}>
                  <Link href={libraryItemHref(bot.id, item)} className={cn('flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-surface-hover')}>
                    <ItemIcon item={item} />
                    <span className="min-w-0 flex-1 truncate text-sm text-fg">{item.title}</span>
                    <span className="shrink-0 text-xs text-muted">
                      {KIND_LABEL[item.type]} · {formatRelativeTime(item.updatedAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {load.nextCursor !== null ? (
              <Button size="sm" variant="secondary" className="self-center" disabled={loadingMore} aria-busy={loadingMore || undefined} onClick={() => void loadMore()}>
                Carregar mais
              </Button>
            ) : null}
          </>
        )}
      </div>
      {creating === 'doc' ? <NewDocDialog defaultBotIds={[bot.id]} onClose={() => setCreating(null)} /> : null}
      {creating === 'table' ? <NewTableDialog bots={bots} defaultBotId={bot.id} onClose={() => setCreating(null)} /> : null}
    </div>
  );
}

/** `/bots/[id]/biblioteca`: carrega o agente (nome e estado) e entrega a lista. */
export function AgentLibrary({ botId }: { botId: string }) {
  const { load, retry } = useBot(botId);
  if (load.status === 'loading') return <BotLoading label="Carregando a Biblioteca" />;
  if (load.status === 'not-found') return <BotNotFound />;
  if (load.status === 'error') return <BotLoadError message={load.message} onRetry={retry} />;
  return <Library bot={load.bot} />;
}
