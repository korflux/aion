'use client';

// Seção "Aprovações do bot" do editor (F10; design "Tela: Editor do bot"): as ações com regra PRÓPRIA do bot (nome e slug `mono`, app e
// seletor com Permitir, Perguntar, Negar e "Usar a global", que remove a regra e devolve a decisão à regra global). Sem regras:
// "Este agente segue as regras globais." As regras nascem no cartão da conversa ("Sempre permitir" e "Negar sempre") ou aqui já
// existem; mudar ou remover vale na próxima chamada do bot e é salvo na hora (não depende do botão Salvar do editor). O seletor é um menu no desktop (`RuleMenu`)
// e, no celular, a linha abre a escolha numa folha (`RuleSheet`), os dois em `rule-sheet.tsx` e com as mesmas quatro opções.
// Acima da lista, "Permitir tudo", "Perguntar tudo", "Negar tudo" e "Usar a global em tudo" (F12) valem para TODAS as ações conhecidas pelo servidor, mesmo as
// que a lista não mostra (ela só traz as regras próprias): os três primeiros gravam a regra do bot em cada ação e "Usar a global em tudo" remove todas as regras próprias.
import { BOT_RULE_VALUES, RULE_LABELS, USE_GLOBAL_LABEL, type BotRule, type BotRules, type BotRuleView, type GlobalRule } from '@aion/shared';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { fetchBotRules, removeAllBotRules, removeBotRule, setAllBotRules, setBotRule } from './approvals-api';
import { BulkRuleButtons } from './bulk-rule-buttons';
import { RuleMenu, RuleSheet } from './rule-sheet';
import type { SegmentedOption } from './segmented-control';

const BOT_OPTIONS: readonly SegmentedOption<BotRule>[] = BOT_RULE_VALUES.map((value) => ({ value, label: RULE_LABELS[value] }));

/** Opção da folha do celular que remove a regra (não é um valor gravado). */
const USE_GLOBAL = 'global';
/** As opções da folha do celular: as três regras e "Usar a global". */
const SHEET_OPTIONS: readonly SegmentedOption<BotRule | typeof USE_GLOBAL>[] = [...BOT_OPTIONS, { value: USE_GLOBAL, label: USE_GLOBAL_LABEL }];

/** Valor de `busy` enquanto um lote "tudo" roda; um slug de ação nunca contém `*` (ver `actionSlugSchema`), então não colide com uma ação. */
const BULK = '*';

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; rules: BotRuleView[] };

export function BotApprovalRules({ botId }: { botId: string }) {
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** Ação cuja alteração ou remoção está em curso, ou `BULK` num lote "tudo" (os controles ficam desabilitados até o servidor responder). */
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchBotRules(botId).then(
      (result: BotRules) => {
        if (!cancelled) setLoad({ status: 'ready', rules: result.rules });
      },
      (error: unknown) => {
        if (!cancelled) setLoad({ status: 'error', message: apiErrorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [botId, attempt]);

  /** Executa a alteração, mostra a lista devolvida pelo servidor e avisa o resultado (texto fixo, ou calculado a partir da lista nova). */
  const run = useCallback(async (action: string, work: () => Promise<BotRules>, message: string | ((result: BotRules) => string)) => {
    setBusy(action);
    try {
      const result = await work();
      setLoad({ status: 'ready', rules: result.rules });
      toast(typeof message === 'function' ? message(result) : message);
    } catch (error) {
      toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setBusy(null);
    }
  }, []);

  if (load.status === 'loading') return <div role="status" aria-busy="true" aria-label="Carregando regras do agente" className="h-11 animate-pulse rounded-md bg-surface" />;
  if (load.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <p>{load.message}</p>
        <Button variant="secondary" size="sm" onClick={() => { setLoad({ status: 'loading' }); setAttempt((value) => value + 1); }}>
          Tentar novamente
        </Button>
      </div>
    );
  }

  /** "Permitir/Perguntar/Negar tudo" grava a regra do bot em todas as ações conhecidas; "Usar a global em tudo" remove as regras próprias (o bot não tem regra "neutra"). */
  const applyAll = (value: GlobalRule) => {
    if (value === 'neutral') {
      void run(BULK, () => removeAllBotRules(botId, csrfToken), 'Regras do agente removidas: vale a global');
      return;
    }
    void run(BULK, () => setAllBotRules(botId, value, csrfToken), (result) =>
      result.rules.length === 0 ? 'Nenhuma ação conhecida ainda. Conecte o Composio em Conectores.' : `Regra de todas as ações: ${RULE_LABELS[value]}`,
    );
  };

  return (
    <div>
      <BulkRuleButtons
        label="Todas as ações"
        scope="agent"
        allowWarning="Este agente passa a executar todas as ações conhecidas sem pedir aprovação, não só as que aparecem na lista abaixo, e as regras próprias que ele já tem são substituídas."
        disabled={busy !== null}
        onApply={applyAll}
      />
      {load.rules.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Este agente segue as regras globais.</p>
      ) : (
        <ul className="mt-4 flex flex-col">
          {load.rules.map((rule) => {
            const busyRule = busy === rule.action || busy === BULK;
            const label = `Regra do agente para ${rule.label}`;
            const change = (value: BotRule) => void run(rule.action, () => setBotRule(botId, rule.action, value, csrfToken), `Regra de ${rule.label}: ${RULE_LABELS[value]}`);
            const removeRule = () => void run(rule.action, () => removeBotRule(botId, rule.action, csrfToken), `Regra de ${rule.label} removida: vale a global`);
            return (
              <li key={rule.action} className="relative flex items-center justify-between gap-3 border-b border-line py-3 first:pt-0 last:border-b-0 md:gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-fg [overflow-wrap:anywhere]">{rule.label}</p>
                  <p className="font-mono text-[13px]/5 text-subtle [overflow-wrap:anywhere]">{rule.action}</p>
                </div>
                {/* Desktop: o seletor com as mesmas opções da folha do celular, "Usar a global" incluída (remove a regra do agente). */}
                <RuleMenu
                  label={label}
                  options={SHEET_OPTIONS}
                  value={rule.value}
                  onChange={(value) => (value === USE_GLOBAL ? removeRule() : change(value))}
                  disabled={busyRule}
                  className="max-md:hidden"
                />
                {/* Celular: a linha inteira abre a folha, com as mesmas opções. */}
                <RuleSheet
                  title={rule.label}
                  description={`Regra deste agente; prevalece sobre a global. "${USE_GLOBAL_LABEL}" remove a regra e devolve a decisão à regra global.`}
                  label={label}
                  options={SHEET_OPTIONS}
                  value={rule.value}
                  onChange={(value) => (value === USE_GLOBAL ? removeRule() : change(value))}
                  disabled={busyRule}
                  className="md:hidden"
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
