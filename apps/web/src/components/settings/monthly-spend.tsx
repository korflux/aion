'use client';

// Gasto do mês (A1 do plano "agentes com perfil", Configurações → Geral): o total do mês corrente no fuso do dono e a divisão por agente, lidos de
// `GET /api/usage/month` (soma de `model_call_usage` pela tabela única de preços do core). Só números e nomes de agente; a leitura que falha deixa só este
// cartão com o erro e "Tentar novamente", sem derrubar o resto da seção.
import { monthlyUsageSchema, type MonthlyAgentUsage, type MonthlyUsage } from '@aion/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiErrorMessage, apiFetch } from '@/lib/api-client';

const USD = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' });

/** Valor em dólar como o dono lê ("US$ 4,82"); nulo quando alguma chamada do conjunto não tem preço conhecido. */
export function formatUsd(value: number | null): string {
  return value === null ? 'sem preço conhecido' : USD.format(value);
}

/** Nome de cada linha: o agente; sem agente, o gasto histórico do Chat geral (removido no passo 8 do plano, o gasto sem `bot_id` continua no mês); agente apagado, "Agente excluído". */
export function spendLabel(agent: MonthlyAgentUsage): string {
  if (agent.botId === null) return 'Chat geral (removido)';
  return agent.name ?? 'Agente excluído';
}

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; usage: MonthlyUsage };

export function MonthlySpend() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiFetch<unknown>('/api/usage/month').then(
      (body) => {
        if (!cancelled) setLoad({ status: 'ready', usage: monthlyUsageSchema.parse(body) });
      },
      (error: unknown) => {
        if (!cancelled) setLoad({ status: 'error', message: apiErrorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <section aria-labelledby="gasto-do-mes" className="rounded-lg border border-line bg-panel p-4">
      <h3 id="gasto-do-mes" className="text-sm font-semibold text-fg">
        Gasto deste mês
      </h3>
      <p className="text-xs text-muted">OpenCode Go e Anthropic, pelo relatório de custo</p>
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
      ) : (
        <>
          <p className="mt-3 text-[22px]/[30px] font-semibold tabular-nums text-fg">{formatUsd(load.usage.totalUsd)}</p>
          {load.usage.agents.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Nenhuma chamada de modelo neste mês.</p>
          ) : (
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
              {load.usage.agents.map((agent) => (
                <li key={agent.botId ?? 'sem-agente'}>
                  {spendLabel(agent)} <span className="tabular-nums">{formatUsd(agent.totalUsd)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
