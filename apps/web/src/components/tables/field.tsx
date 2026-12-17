'use client';

// Campo compartilhado pelo drawer e pela edição de célula. Valores calculados nunca viram entrada gravável.
//
// No celular (tela `tabelaRegistro` do catálogo do celular) o calculado é uma caixa de somente leitura (borda tracejada e cadeado) com a fórmula na ajuda, no
// lugar do botão "Ver fórmula"; e a relação do registro (`row`) é uma linha de lista com a coluna, os vínculos e a seta. No desktop nada disso muda.
import type { TableCell, TableColumn } from '@aion/shared';
import { ChevronRight, Lock, Table2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal, ModalActions, ModalContent } from '@/components/ui/modal';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { RelationPicker } from './relation-picker';
import { FormulaExpression } from './formula-editor';
import { cellLabel, fieldInput, formulaLabel } from './values';

/** Entradas escalares são strings até salvar; seleções e relações já carregam IDs tipados. `row`: relação como linha de lista no celular (formulário do registro). */
export function TableField({ column, columns = [column], value, zone, onChange, disabled, compact = false, row = false, id }: { column: TableColumn; columns?: TableColumn[]; value: TableCell | undefined; zone: string; onChange: (value: TableCell) => void; disabled?: boolean; compact?: boolean; row?: boolean; id: string }) {
  const [picker, setPicker] = useState(false);
  const [showFormula, setShowFormula] = useState(false);
  const string = typeof value === 'string' ? value : fieldInput(column, value, zone);
  if (column.type === 'calculated') return <><div id={id} className="whitespace-pre-wrap break-words text-sm max-md:flex max-md:min-h-11 max-md:items-center max-md:gap-2 max-md:rounded-md max-md:border max-md:border-dashed max-md:border-line-strong max-md:px-3 max-md:py-2"><span className="max-md:min-w-0 max-md:flex-1">{cellLabel(column, value, zone)}</span><span className="block text-xs text-muted max-md:sr-only">Somente leitura</span><Lock aria-hidden className="size-4 shrink-0 text-muted md:hidden" strokeWidth={1.5} /></div><p className="mt-1 break-words text-xs text-muted md:hidden">Calculado: {formulaLabel(column.formula, columns)}</p><Button size="sm" variant="ghost" className="max-md:hidden" onClick={() => setShowFormula(true)}>Ver fórmula de {column.name}</Button><Modal open={showFormula} onOpenChange={setShowFormula}><ModalContent title={column.name} description="Campo calculado, somente leitura."><div className="mt-4"><FormulaExpression value={column.formula} columns={columns} /></div><ModalActions><Button onClick={() => setShowFormula(false)}>Fechar</Button></ModalActions></ModalContent></Modal></>;
  if (column.type === 'relation') {
    const label = value === null || value === undefined ? 'Selecionar registros' : cellLabel(column, value, zone);
    // No celular o nome acessível continua vindo do rótulo do formulário (escondido lá); o nome da coluna aqui dentro é só visual.
    const content = row ? <><Table2 aria-hidden className="size-5 shrink-0 text-muted md:hidden" strokeWidth={1.5} /><span className="min-w-0 flex-1"><span className="block font-medium md:hidden">{column.name}</span><span className="max-md:line-clamp-2 max-md:text-xs max-md:font-normal max-md:text-muted">{label}</span></span><ChevronRight aria-hidden className="size-4 shrink-0 text-muted md:hidden" strokeWidth={1.5} /></> : label;
    return <><Button id={id} className={row ? 'h-auto min-h-10 w-full justify-start whitespace-normal break-words text-left max-md:min-h-14 max-md:gap-3 max-md:px-3' : 'h-auto min-h-10 w-full justify-start whitespace-normal break-words text-left'} variant="secondary" disabled={disabled} onClick={() => setPicker(true)}>{content}</Button>{picker ? <RelationPicker column={column} value={value} zone={zone} onApply={onChange} onClose={() => setPicker(false)} /> : null}</>;
  }
  if (column.type === 'multiselect') {
    const selected = Array.isArray(value) ? value : [];
    return <fieldset id={id} disabled={disabled} className="max-h-60 space-y-2 overflow-y-auto rounded-md border border-line p-3" aria-label={column.name}>{column.options.map((option) => <label key={option.id} className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={selected.includes(option.id)} onChange={(event) => onChange(event.target.checked ? [...selected, option.id] : selected.filter((item) => item !== option.id))} />{option.label}</label>)}<Button size="sm" variant="ghost" onClick={() => onChange(null)}>Limpar seleção</Button></fieldset>;
  }
  if (column.type === 'boolean' || column.type === 'select') return <Select id={id} aria-label={column.name} disabled={disabled} value={typeof value === 'boolean' ? String(value) : string} onChange={(event) => onChange(event.target.value)}><option value="">Vazio</option>{column.type === 'boolean' ? <><option value="true">Sim</option><option value="false">Não</option></> : column.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</Select>;
  if (column.type === 'text' && !compact) return <Textarea id={id} aria-label={column.name} disabled={disabled} value={string} maxLength={8000} onChange={(event) => onChange(event.target.value)} />;
  return <><Input id={id} aria-label={column.name} disabled={disabled} value={string} type={column.type === 'date' ? 'date' : column.type === 'time' ? 'time' : column.type === 'datetime' ? 'datetime-local' : 'text'} step={column.type === 'datetime' ? 0.001 : undefined} inputMode={column.type === 'number' || column.type === 'money' ? 'decimal' : undefined} maxLength={column.type === 'text' ? 8000 : undefined} onChange={(event) => onChange(event.target.value)} />{column.type === 'money' ? <p className="mt-1 text-xs text-muted">Moeda: {column.currency}. Sem separador de milhares.</p> : column.type === 'datetime' ? <p className="mt-1 text-xs text-muted">Fuso: {zone}</p> : null}</>;
}
