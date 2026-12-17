'use client';

// Botões "Permitir tudo", "Perguntar tudo", "Negar tudo" e o neutro em lote (F12), compartilhados pela tela Aprovações (regra global, "Regra do agente em tudo") e
// pela seção "Aprovações do bot" do editor ("Usar a global em tudo"). Este componente só pergunta e avisa; QUEM aplica o lote e como (global ou do bot, e o que
// "neutro" significa em cada escopo, cujo nome sai de `scope`) é o `onApply` de quem o usa, que chama a rota de lote do servidor.
//
// "Permitir tudo" é a única opção que tira a pergunta de todas as ações de uma vez, então só ela pede confirmação (o texto diz o alcance real,
// que quem usa informa em `allowWarning`). As outras três apertam ou devolvem a decisão e aplicam na hora. O foco inicial do modal cai em
// "Cancelar" (o primeiro botão), a opção segura. Os botões têm sempre texto: a ação é crítica demais para depender de cor ou ícone.
//
// No desktop os quatro botões ficam numa linha. No celular os rótulos não cabem lado a lado em 375 px, então um botão abre a folha de baixo com as quatro
// opções de 48 px (M4 do plano do celular: folhas no lugar de menus); escolher fecha a folha e segue o mesmo caminho (confirmação só para "Permitir tudo").
import { GLOBAL_RULE_VALUES, RULE_LABELS, USE_GLOBAL_LABEL, type GlobalRule } from '@aion/shared';
import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Modal, ModalActions, ModalContent } from '@/components/ui/modal';
import { RULE_ICONS } from './rule-sheet';

interface BulkRuleButtonsProps {
  /** Texto visível e nome acessível do grupo (ex.: "Todas as ações"). */
  label: string;
  /** Escopo do lote, que dá o nome do neutro: "Regra do agente em tudo" na regra global e "Usar a global em tudo" na regra do agente. */
  scope: 'global' | 'agent';
  /** O que "Permitir tudo" muda de verdade neste escopo; aparece na confirmação. */
  allowWarning: string;
  /** Um lote em andamento: os botões ficam desabilitados até o servidor responder. */
  disabled: boolean;
  /** Chamado com a regra escolhida (para "Permitir tudo", só depois da confirmação). */
  onApply: (value: GlobalRule) => void;
}

export function BulkRuleButtons({ label, scope, allowWarning, disabled, onApply }: BulkRuleButtonsProps) {
  const labelId = useId();
  const [confirming, setConfirming] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const textOf = (value: GlobalRule) => (value !== 'neutral' ? `${RULE_LABELS[value]} tudo` : `${scope === 'global' ? RULE_LABELS.neutral : USE_GLOBAL_LABEL} em tudo`);
  const choose = (value: GlobalRule) => (value === 'allow' ? setConfirming(true) : onApply(value));

  return (
    <div role="group" aria-labelledby={labelId} className="mt-4">
      <p id={labelId} className="text-xs font-medium text-subtle">
        {label}
      </p>
      <div className="mt-2 flex flex-wrap gap-2 max-md:hidden">
        {GLOBAL_RULE_VALUES.map((value) => (
          <Button key={value} variant="secondary" size="sm" disabled={disabled} onClick={() => choose(value)}>
            {textOf(value)}
          </Button>
        ))}
      </div>
      <Button variant="secondary" className="mt-2 w-full justify-between md:hidden" aria-haspopup="dialog" disabled={disabled} onClick={() => setSheetOpen(true)}>
        Aplicar uma regra a todas
        <ChevronRight className="size-4 text-subtle" strokeWidth={1.5} aria-hidden />
      </Button>
      <BottomSheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <BottomSheetContent title={label}>
          <SheetHeader title={label} description="Vale para todas as ações conhecidas, não só as que a lista mostra." />
          <SheetOptions>
            {GLOBAL_RULE_VALUES.map((value) => {
              // O neutro do agente é "Usar a global" (remover a regra), com o ícone dele; o global, "Regra do agente".
              const Icon = RULE_ICONS[value === 'neutral' && scope === 'agent' ? 'global' : value]!;
              return (
                <SheetOption
                  key={value}
                  icon={<Icon strokeWidth={1.5} />}
                  label={textOf(value)}
                  disabled={disabled}
                  onClick={() => {
                    setSheetOpen(false);
                    choose(value);
                  }}
                />
              );
            })}
          </SheetOptions>
        </BottomSheetContent>
      </BottomSheet>

      <Modal open={confirming} onOpenChange={setConfirming}>
        <ModalContent title="Permitir tudo?" description={allowWarning}>
          <ModalActions>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              className="border border-danger/40"
              onClick={() => {
                setConfirming(false);
                onApply('allow');
              }}
            >
              Permitir tudo
            </Button>
          </ModalActions>
        </ModalContent>
      </Modal>
    </div>
  );
}
