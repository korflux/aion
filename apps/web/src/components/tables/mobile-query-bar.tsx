'use client';

// Barra da consulta da tabela no celular (telas `tabela` e `tabelaVistas` de `docs/identidade/telas/12-celular-e-app.html`): um chip da vista, que abre a folha
// de vistas, seguido de chips só de filtro (um por coluna da vista ativa, aceso quando o filtro usa a coluna) e, na linha de baixo, a contagem da página com a
// ordem. A folha escolhe a vista e, no fim, leva a "Filtrar" e "Ordenar", que abrem o mesmo "Filtrar e organizar" do desktop (`view-editor.tsx`): não há
// consulta nem regra própria aqui, só a apresentação do estado que o `TableEditor` já guarda. A folha usa as peças `SheetOption` do kit. Vale abaixo de 768 px
// na página e no painel estreito (quem usa passa a classe de visibilidade da régua dele).
import type { DataTable, TableColumn, TableQueryDefinition, TableView } from '@aion/shared';
import { ArrowUpDown, ChevronDown, ChevronRight, ListFilter, Table2 } from 'lucide-react';
import { useState } from 'react';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions, SheetSeparator } from '@/components/ui/bottom-sheet';
import { Chip } from '@/components/ui/chip';
import { cn } from '@/lib/cn';
import { filterColumnNames, filterReferences, predicateCount, queryDefinition, sortSummary } from './configuration';

/** Resumo da vista na folha: filtros, ordem e quantas colunas mostra. */
function viewSummary(view: TableView, table: DataTable): string {
  const definition = queryDefinition(view);
  const parts = [
    predicateCount(definition.filter ?? null) ? `Filtro em ${filterColumnNames(definition.filter, table.columns).join(', ')}` : '',
    definition.sort?.length ? `Ordenada por ${sortSummary(definition.sort, table.columns)}` : '',
    `${definition.columns?.length ?? table.columns.length} coluna(s)`,
  ];
  return parts.filter(Boolean).join(' · ');
}

export function MobileQueryBar({ table, columns, views, view, definition, count, disabled, className, onChooseView, onFilters }: {
  table: DataTable;
  /** Colunas da vista ativa, na ordem dela: viram os chips de filtro. */
  columns: TableColumn[];
  views: TableView[];
  view: TableView | undefined;
  definition: TableQueryDefinition | undefined;
  /** Registros na página carregada (a API não devolve o total da consulta). */
  count: number;
  disabled: boolean;
  className: string;
  onChooseView: (view: TableView | undefined) => void;
  /** Abre "Filtrar e organizar"; com coluna, já com uma condição nela (`withColumnCondition`). */
  onFilters: (column?: TableColumn) => void;
}) {
  const [open, setOpen] = useState(false);
  const order = sortSummary(definition?.sort, table.columns);
  const filtered = filterColumnNames(definition?.filter, table.columns);
  /** Fecha a folha antes de agir: o editor de filtros é outro diálogo e não pode abrir por baixo dela. */
  const pick = (action: () => void) => { setOpen(false); action(); };
  return <div className={cn('flex min-w-0 flex-col gap-1', className)}>
    <div role="group" aria-label="Vista e filtros" className="flex min-w-0 items-center gap-2 overflow-x-auto py-1.5">
      <Chip active aria-pressed={undefined} aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)} className="gap-1">
        Vista: {view?.name ?? 'Todos'}<ChevronDown aria-hidden className="size-3.5" strokeWidth={1.5} />
      </Chip>
      {columns.map((column) => <Chip key={column.id} active={filterReferences(definition?.filter, column.id)} disabled={disabled} aria-label={`Filtrar por ${column.name}`} onClick={() => onFilters(column)}>{column.name}</Chip>)}
    </div>
    <p className="text-xs text-muted">{count} {count === 1 ? 'registro' : 'registros'} nesta página{order ? ` · ${order}` : ''}</p>
    <BottomSheet open={open} onOpenChange={setOpen}>
      <BottomSheetContent title="Vista">
        <SheetHeader title="Vista" />
        {/* O nome acessível de cada opção é só o rótulo (`aria-label`); o detalhe é apoio visual. */}
        <SheetOptions>
          <SheetOption icon={<Table2 strokeWidth={1.5} />} label="Todos" aria-label="Todos" detail="Todos os registros, todas as colunas" selected={!view} disabled={disabled} onClick={() => pick(() => onChooseView(undefined))} />
          {views.map((item) => <SheetOption key={item.id} icon={<Table2 strokeWidth={1.5} />} label={item.name} aria-label={item.name} detail={viewSummary(item, table)} selected={view?.id === item.id} disabled={disabled} onClick={() => pick(() => onChooseView(item))} />)}
          <SheetSeparator />
          <SheetOption icon={<ListFilter strokeWidth={1.5} />} label="Filtrar" aria-label="Filtrar" detail={filtered.length ? filtered.join(', ') : 'Sem filtros'} end={<ChevronRight aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.5} />} onClick={() => pick(() => onFilters())} />
          <SheetOption icon={<ArrowUpDown strokeWidth={1.5} />} label="Ordenar" aria-label="Ordenar" detail={order || 'Ordem padrão'} end={<ChevronRight aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.5} />} onClick={() => pick(() => onFilters())} />
        </SheetOptions>
      </BottomSheetContent>
    </BottomSheet>
  </div>;
}
