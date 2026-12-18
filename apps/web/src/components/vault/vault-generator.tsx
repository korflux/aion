'use client';

// Gerador de senha e regra do site (telas `cofre-gerador` e `cofre-regra`, V10). A senha nasce no servidor (`POST /api/vault/generate`, sorteio criptográfico);
// esta tela só escolhe as opções: aleatória, frase ou só números, tamanho, conjuntos, símbolos editáveis, mínimo de números, evitar parecidos e começar com
// letra. Com a regra do site salva no item, as opções começam nela (tamanho máximo, conjuntos e símbolos aceitos), e o servidor aceita sozinho a senha gerada no
// máximo da regra (V8).
import type { VaultGenerate, VaultSiteRule } from '@aion/shared';
import { Minus, Plus } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/cn';

export type GeneratorOptions = Required<VaultGenerate>;

const SET_LABELS: Record<keyof VaultSiteRule['sets'], string> = { upper: 'Maiúsculas (A-Z)', lower: 'Minúsculas (a-z)', digits: 'Números (0-9)', symbols: 'Símbolos' };
export const DEFAULT_SYMBOLS = '!#$%&*@?';

/** Opções iniciais: da regra do site quando há (no máximo que ela permite), senão 20 caracteres com tudo; o PIN é só números, com 6 dígitos. */
export function initialOptions(kind: 'pin' | 'other', rule: VaultSiteRule | null): GeneratorOptions {
  if (kind === 'pin') return { mode: 'digits', length: 6, sets: { upper: false, lower: false, digits: true, symbols: false }, symbols: '', minDigits: 0, avoidSimilar: false, startWithLetter: false };
  if (rule) return { mode: 'random', length: rule.maxLength, sets: { ...rule.sets }, symbols: rule.symbols, minDigits: 0, avoidSimilar: true, startWithLetter: false };
  return { mode: 'random', length: 20, sets: { upper: true, lower: true, digits: true, symbols: true }, symbols: DEFAULT_SYMBOLS, minDigits: 2, avoidSimilar: true, startWithLetter: false };
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-fg">{label}</span>
      <div className="flex items-center gap-1" role="group" aria-label={label}>
        <Button size="icon" variant="ghost" aria-label={`Menos: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} className="size-8">
          <Minus className="size-4" strokeWidth={1.5} aria-hidden />
        </Button>
        <span className="w-8 text-center text-sm tabular-nums text-fg" aria-live="polite">
          {value}
        </span>
        <Button size="icon" variant="ghost" aria-label={`Mais: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className="size-8">
          <Plus className="size-4" strokeWidth={1.5} aria-hidden />
        </Button>
      </div>
    </div>
  );
}

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cn('flex min-h-9 cursor-pointer items-center gap-3 text-sm text-fg', disabled && 'cursor-not-allowed opacity-50')}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="size-4 accent-action" />
      {label}
    </label>
  );
}

/** As opções do gerador. `pin` fixa "só números" e limita o tamanho de 3 a 12, como o servidor aceita para PIN. */
export function GeneratorPanel({ options, onChange, pin = false, onGenerate, generating }: { options: GeneratorOptions; onChange: (options: GeneratorOptions) => void; pin?: boolean; onGenerate: () => void; generating: boolean }) {
  const id = useId();
  const set = (patch: Partial<GeneratorOptions>) => onChange({ ...options, ...patch });
  const max = pin ? 12 : options.mode === 'passphrase' ? 12 : 128;
  const min = pin ? 3 : options.mode === 'passphrase' ? 3 : 4;
  const noSet = options.mode === 'random' && !Object.values(options.sets).some(Boolean);
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-panel p-3">
      {pin ? null : (
        <div role="radiogroup" aria-label="Tipo de senha" className="grid grid-cols-3 gap-1 rounded-md bg-selected p-1">
          {(
            [
              ['random', 'Aleatória'],
              ['passphrase', 'Frase'],
              ['digits', 'Só números'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={options.mode === mode}
              onClick={() => set({ mode, length: mode === 'passphrase' ? 5 : mode === 'digits' ? 6 : 20 })}
              className={cn('h-8 rounded text-[13px] text-muted', options.mode === mode && 'bg-surface font-medium text-fg shadow-sm')}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <Stepper label={options.mode === 'passphrase' ? 'Palavras' : 'Tamanho'} value={options.length} min={min} max={max} onChange={(length) => set({ length })} />
      {options.mode === 'random' ? (
        <>
          {(Object.keys(SET_LABELS) as (keyof VaultSiteRule['sets'])[]).map((key) => (
            <Check key={key} label={SET_LABELS[key]} checked={options.sets[key]} onChange={(checked) => set({ sets: { ...options.sets, [key]: checked } })} />
          ))}
          {options.sets.symbols ? (
            <div>
              <Label htmlFor={`${id}-simbolos`}>Símbolos usados</Label>
              <Input id={`${id}-simbolos`} value={options.symbols} onChange={(event) => set({ symbols: event.target.value.replace(/\s/g, '') })} className="font-mono" autoComplete="off" spellCheck={false} />
            </div>
          ) : null}
          <Stepper label="Mínimo de números" value={options.minDigits} min={0} max={Math.min(32, options.length)} onChange={(minDigits) => set({ minDigits })} />
          <Check label="Evitar parecidos (l, 1, I, O, 0)" checked={options.avoidSimilar} onChange={(avoidSimilar) => set({ avoidSimilar })} />
          <Check label="Começar com letra" checked={options.startWithLetter} onChange={(startWithLetter) => set({ startWithLetter })} />
        </>
      ) : null}
      {noSet ? <p className="text-xs text-danger">Escolha ao menos um conjunto de caracteres.</p> : null}
      <Button variant="primary" size="sm" disabled={noSet || generating} onClick={onGenerate} className="self-end">
        {generating ? 'Gerando…' : 'Gerar com estas opções'}
      </Button>
    </div>
  );
}

/** Campos da regra do site: tamanho máximo e o que o site aceita. */
export function SiteRuleFields({ rule, onChange }: { rule: VaultSiteRule; onChange: (rule: VaultSiteRule) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Stepper label="Tamanho máximo" value={rule.maxLength} min={4} max={128} onChange={(maxLength) => onChange({ ...rule, maxLength })} />
      {(Object.keys(SET_LABELS) as (keyof VaultSiteRule['sets'])[]).map((key) => (
        <Check key={key} label={SET_LABELS[key]} checked={rule.sets[key]} onChange={(checked) => onChange({ ...rule, sets: { ...rule.sets, [key]: checked } })} />
      ))}
      {rule.sets.symbols ? (
        <div>
          <Label htmlFor={`${id}-simbolos`}>Símbolos aceitos pelo site</Label>
          <Input id={`${id}-simbolos`} value={rule.symbols} onChange={(event) => onChange({ ...rule, symbols: event.target.value.replace(/\s/g, '') })} className="font-mono" autoComplete="off" spellCheck={false} />
        </div>
      ) : null}
    </div>
  );
}
