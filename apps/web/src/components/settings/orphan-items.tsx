'use client';

// Itens sem agente (A14 do plano "agentes com perfil", Configurações → Atividade e armazenamento): docs e tabelas que não estão na Biblioteca de nenhum
// agente, lidos de `GET /api/library/orphans` (paginado no servidor, mais recentes primeiro). Cada item abre a página própria do doc ou da tabela, onde o dono
// pode ligá-lo a um agente ("Agentes") ou excluí-lo.
import { libraryPageSchema, type LibraryItem } from '@aion/shared';
import { FileText, LoaderCircle, Table2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { artifactPageHref } from '@/components/artifacts/artifact-card';
import { Button } from '@/components/ui/button';
import { apiErrorMessage, apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; items: LibraryItem[]; nextCursor: string | null };

const orphansUrl = (cursor: string | null) => `/api/library/orphans${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`;

async function fetchOrphans(cursor: string | null) {
  return libraryPageSchema.parse(await apiFetch<unknown>(orphansUrl(cursor)));
}

export function OrphanItems() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchOrphans(null).then(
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
  }, [attempt]);

  async function loadMore() {
    if (load.status !== 'ready' || load.nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchOrphans(load.nextCursor);
      setLoad({ status: 'ready', items: [...load.items, ...page.items], nextCursor: page.nextCursor });
    } catch (error) {
      setLoad({ status: 'error', message: apiErrorMessage(error) });
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section aria-labelledby="itens-sem-agente" className="rounded-lg border border-line bg-panel p-4">
      <h3 id="itens-sem-agente" className="text-sm font-semibold text-fg">
        Itens sem agente
      </h3>
      <p className="text-xs text-muted">Docs e tabelas que não estão na Biblioteca de nenhum agente</p>
      {load.status === 'loading' ? (
        <p role="status" className="mt-3 text-sm text-muted">
          Carregando…
        </p>
      ) : load.status === 'error' ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-sm text-danger">{load.message}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setLoad({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}
          >
            Tentar novamente
          </Button>
        </div>
      ) : load.items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Todos os docs e tabelas estão na Biblioteca de algum agente.</p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-line">
            {load.items.map((item) => {
              const Icon = item.type === 'doc' ? FileText : Table2;
              const type = item.type === 'doc' ? 'doc' : 'table';
              return (
                <li key={`${item.type}:${item.id}`}>
                  <Link
                    href={artifactPageHref({ type, id: item.id })}
                    className="flex min-h-11 items-center gap-3 rounded-md py-2 focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-sm text-fg">{item.title}</span>
                    <span className="shrink-0 text-xs text-subtle">
                      {item.type === 'doc' ? 'Doc' : 'Tabela'} · {formatRelativeTime(item.updatedAt)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {load.nextCursor !== null ? (
            <Button variant="secondary" size="sm" className="mt-3" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? <LoaderCircle className="size-4 animate-spin" strokeWidth={1.5} aria-hidden /> : null}
              Carregar mais
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
