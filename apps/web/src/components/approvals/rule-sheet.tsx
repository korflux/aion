'use client';

// Escolha de uma regra de aprovação no celular (catálogo `cfgPermissoes` de `docs/identidade/telas/12-celular-e-app.html`: "cada linha abre a escolha numa folha").
// O gatilho mostra a regra atual no selo, com a seta, e abre a folha de baixo com uma opção de 48 px por regra, a atual com o visto. No desktop o par é `RuleMenu`
// (no fim deste arquivo), o mesmo gatilho abrindo um menu junto dele: quem usa esconde um ou outro por CSS. As opções têm o mesmo nome nas duas larguras (radiogrupo na
// folha, `menuitemradio` no menu). A escolha fecha a folha ou o menu; gravar e avisar é de quem usa (`onChange`).
//
// O gatilho estende o alvo à linha inteira (`::after` absoluto, como o `Switch`): quem usa põe `relative` no bloco da linha, que não pode ter outro controle por baixo.
import { Ban, Bot, ChevronDown, ChevronRight, CircleHelp, ShieldCheck, Undo2, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge, type BadgeTone } from '@/components/settings/status-badge';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import type { SegmentedOption } from './segmented-control';

/** Tom do selo de cada regra (permitir verde e negar vermelho, como a opção ativa do controle segmentado); as demais, sem juízo de cor. */
const TONES: Readonly<Record<string, BadgeTone>> = { allow: 'success', deny: 'danger' };

/**
 * Ícone de cada regra nas folhas (esta e a do lote, `bulk-rule-buttons.tsx`): permitir, perguntar, negar, "Regra do agente" (`neutral`, global) e "Usar a global"
 * (`global`, remover a regra do agente). Decorativo: o nome vem do rótulo.
 */
export const RULE_ICONS: Readonly<Record<string, LucideIcon>> = { allow: ShieldCheck, ask: CircleHelp, deny: Ban, neutral: Bot, global: Undo2 };

interface RuleSheetProps<T extends string> {
  /** Título da folha: a ação ("Send Email · Gmail"). */
  title: string;
  /** O que a escolha significa neste escopo, abaixo do título. */
  description: string;
  /** Nome acessível do radiogrupo (o mesmo do controle segmentado, ex.: "Regra global de Send Email · Gmail"); o gatilho o leva com a regra atual. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}

export function RuleSheet<T extends string>({ title, description, label, options, value, onChange, disabled = false, className }: RuleSheetProps<T>) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${label}: ${current?.label ?? ''}`}
        disabled={disabled}
        onClick={() => setOpen(true)}
        className={cn(
          'flex min-h-11 shrink-0 items-center gap-1.5 rounded-md after:absolute after:inset-0 after:content-[""] disabled:opacity-60',
          className,
        )}
      >
        <StatusBadge tone={TONES[value] ?? 'neutral'}>{current?.label}</StatusBadge>
        <ChevronRight className="size-4 text-subtle" strokeWidth={1.5} aria-hidden />
      </button>
      <BottomSheet open={open} onOpenChange={setOpen}>
        <BottomSheetContent title={title}>
          <SheetHeader title={title} description={description} />
          <SheetOptions role="radiogroup" aria-label={label}>
            {options.map((option) => {
              const checked = option.value === value;
              const Icon = RULE_ICONS[option.value] ?? CircleHelp;
              return (
                <SheetOption
                  key={option.value}
                  icon={<Icon strokeWidth={1.5} />}
                  label={option.label}
                  selected={checked}
                  role="radio"
                  aria-checked={checked}
                  disabled={disabled}
                  onClick={() => {
                    setOpen(false);
                    if (!checked) onChange(option.value);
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

/**
 * O seletor da regra no desktop (W9 do plano do web: um seletor por ação no lugar dos botões lado a lado): o gatilho mostra a regra atual no selo, com a seta, e
 * abre um menu junto dele com uma opção por regra, a atual com o visto (`menuitemradio` com `aria-checked`). Mesmo nome, opções e `onChange` da folha do celular,
 * que segue abaixo de 768 px; quem usa esconde um ou outro por CSS.
 */
export function RuleMenu<T extends string>({ label, options, value, onChange, disabled = false, className }: Omit<RuleSheetProps<T>, 'title' | 'description'>) {
  const current = options.find((option) => option.value === value);
  // Enquanto a regra é salva o seletor fica indisponível sem `disabled`: o menu devolve o foco ao gatilho ao fechar, e um botão desabilitado o perderia, tirando
  // a posição de quem escolheu pelo teclado. Ele continua focável, com `aria-disabled`, e o clique e as teclas não abrem o menu (o gatilho do Radix ignora o
  // evento com `preventDefault`).
  const block = (event: { preventDefault: () => void }) => {
    if (disabled) event.preventDefault();
  };
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${current?.label ?? ''}`}
          aria-disabled={disabled || undefined}
          onPointerDown={block}
          onKeyDown={block}
          className={cn('flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-line px-2 hover:bg-surface-hover aria-disabled:opacity-60', className)}
        >
          <StatusBadge tone={TONES[value] ?? 'neutral'}>{current?.label}</StatusBadge>
          <ChevronDown className="size-4 text-subtle" strokeWidth={1.5} aria-hidden />
        </button>
      </MenuTrigger>
      {/* O nome acessível do menu é o do seletor (o Radix liga o menu ao gatilho por `aria-labelledby`). */}
      <MenuContent>
        <MenuRadioGroup value={value} onValueChange={(next) => next !== value && onChange(next as T)}>
          {options.map((option) => {
            const Icon = RULE_ICONS[option.value] ?? CircleHelp;
            return (
              <MenuRadioItem key={option.value} value={option.value} disabled={disabled}>
                <Icon className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
                {option.label}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
