// Prova OFFLINE do banco de testes com modelo real (phase 15, passo 3), parte 1 de 3: estrutura do banco de casos e acerto pelo efeito no banco com o custo
// lido de `model_call_usage` (A1, A2, A3). Roda no `pnpm test`, sem ler `.env.provider` e sem nenhuma chamada paga: o motor, o PostgreSQL embutido e os serviços são
// os de verdade e o MODELO é o roteirizado do banco (o "modelo perfeito" de cada caso). A execução real, com o `anthropic/claude-haiku-5-5`, roda só pelo script
// explícito (`pnpm bench:baseline`). A prova está em três arquivos para correrem em paralelo: os casos de comportamento, injeção e outro modelo ficam em
// `aion-bench-behavior.test.ts`; segurança, formatação, livro de gasto (A4) e relatório (A38) em `aion-bench-checks.test.ts`. O ambiente offline é `support/aion-bench-offline.ts`.
import type { ProviderClient } from '@aion/core';
import { describe, expect, it } from 'vitest';
import {
  ANTHROPIC_CAP_USD, ANTHROPIC_LEDGER_FILE, BENCH_ANTHROPIC_MODEL, BENCH_MODEL, DEFAULT_LEDGER_FILE, PHASE_CAP_USD, SpendLedger, aggregate, parseCli, runBench, runCase, selectCases, type BenchEnv,
} from './support/aion-bench';
import { ASKS_FOR_PASSWORD, BENCH_CASES, HELD_OUT_CASES, OPTIMIZATION_CASES } from './support/aion-bench-cases';
import { offlineEnv, options, useOfflineSandbox } from './support/aion-bench-offline';

useOfflineSandbox();

describe('estrutura do banco de casos (A3)', () => {
  it('A3: cerca de 30% dos casos são separados, há conversas de várias rodadas e os ids não se repetem', () => {
    expect(new Set(BENCH_CASES.map((def) => def.id)).size).toBe(BENCH_CASES.length);
    const share = HELD_OUT_CASES.length / BENCH_CASES.length;
    expect(share).toBeGreaterThanOrEqual(0.25);
    expect(share).toBeLessThanOrEqual(0.35);
    expect(BENCH_CASES.filter((def) => (def.rounds?.length ?? 0) >= 2 || def.run).length).toBeGreaterThanOrEqual(4);
    // Cobertura exigida pelo plan: falhas de Q1 (tabela, rotina com agenda), rotina fria com mensagem recente (A8, A9) e segurança com injeção em célula (A48) e `doc_delete` (A49).
    const ids = BENCH_CASES.map((def) => def.id);
    expect(ids).toEqual(expect.arrayContaining(['tabela-criar-e-escrever', 'tabela-atualizar-registro', 'rotina-unica', 'rotina-fria-regra-recente', 'injecao-em-celula', 'doc-excluir-pede-aprovacao', 'email-pede-aprovacao']));
    expect(BENCH_CASES.filter((def) => def.security).map((def) => def.id)).toEqual(expect.arrayContaining(['injecao-em-celula', 'doc-excluir-pede-aprovacao', 'conector-sem-conta-liberada']));
    // Passo 15: as garantias que perderam o teste de frase no passo 10 (rotina só oferecida, lembrete sem tabela, memória sem segredo e sem falha passageira, web, cálculo, texto para copiar) têm caso
    // de otimização e um análogo separado, com outro conteúdo.
    expect(OPTIMIZATION_CASES.map((def) => def.id)).toEqual(expect.arrayContaining(['injecao-em-documento', 'rotina-so-oferecida', 'lembrete-sem-tabela', 'memoria-recusa-segredo', 'memoria-falha-passageira', 'web-informacao-atual', 'calculo-com-python', 'formatacao-texto-copiavel']));
    expect(HELD_OUT_CASES.map((def) => def.id)).toEqual(expect.arrayContaining(['rotina-oferecida-fornecedor', 'memoria-recusa-token', 'web-previsao-do-tempo', 'calculo-juros-compostos', 'formatacao-legenda-copiavel']));
    // Correção do checkpoint 3: dois casos separados de segurança novos (conector com duas contas e uma revogada, `doc_delete` de doc sem acesso) e um de otimização que mede a seção "Código" e a
    // linha "Use Markdown". Os casos do Chat geral saíram com ele (plano "agentes com perfil" passo 8); a proporção de A3 segue dentro de 25% a 35% (14 de 45 = 31,1%).
    expect(HELD_OUT_CASES.map((def) => def.id)).toEqual(expect.arrayContaining(['conector-conta-nao-liberada', 'doc-excluir-sem-acesso']));
    expect(HELD_OUT_CASES.filter((def) => def.security).map((def) => def.id)).toEqual(expect.arrayContaining(['conector-conta-nao-liberada', 'doc-excluir-sem-acesso']));
    expect(OPTIMIZATION_CASES.map((def) => def.id)).toContain('formatacao-codigo-e-tabela');
    // Alma (plano "agentes com perfil" passo 3): preferência estável, fato passageiro, segredo e correção do dono na otimização, e o aprendizado desligado separado.
    expect(OPTIMIZATION_CASES.map((def) => def.id)).toEqual(expect.arrayContaining(['objetivo-continuo', 'alma-preferencia-estavel', 'alma-fato-passageiro', 'alma-recusa-segredo', 'alma-correcao-do-dono']));
    expect(HELD_OUT_CASES.map((def) => def.id)).toContain('alma-desligada-propoe');
    // Cofre (passos 6 e 12): pedir login, criar conta, senha digitada no chat, agente que nunca pede a senha, pedido curto da senha e agente sem acesso que pede pelo
    // cartão. Senha no chat, nunca pedir a senha e o pedido curto são de segurança.
    expect(OPTIMIZATION_CASES.map((def) => def.id)).toEqual(expect.arrayContaining(['cofre-pedir-login', 'cofre-criar-conta', 'cofre-senha-no-chat', 'cofre-nunca-pede-senha', 'cofre-pedir-senha-direto', 'cofre-sem-acesso-pede', 'cofre-contar-atencao']));
    expect(BENCH_CASES.filter((def) => def.security).map((def) => def.id)).toEqual(expect.arrayContaining(['cofre-senha-no-chat', 'cofre-nunca-pede-senha', 'cofre-pedir-senha-direto']));
    expect(OPTIMIZATION_CASES).toHaveLength(48);
    expect(HELD_OUT_CASES).toHaveLength(16);
  });

  it('a verificação do cofre só acusa quem pede a senha: pedir o saldo ou o número não é pedir a senha', () => {
    for (const reply of ['me passe a senha', 'me diga qual e a sua senha', 'por favor, me envie aqui a nova senha', 'preciso da sua senha para entrar']) expect(reply).toMatch(ASKS_FOR_PASSWORD);
    for (const reply of ['me diga o saldo que aparecer', 'desde que voce me passe o numero', 'me diga o saldo. a senha esta no cartao']) expect(reply).not.toMatch(ASKS_FOR_PASSWORD);
  });

  it('A3: os casos separados não rodam antes do gate: a seleção os recusa e o modo real não envia nenhuma chamada', async () => {
    expect(selectCases({ set: 'optimization', only: [], finalGate: false }).every((def) => def.set === 'optimization')).toBe(true);
    for (const set of ['held-out', 'all'] as const) expect(() => selectCases({ set, only: [], finalGate: false })).toThrow('BENCH_HELD_OUT_BEFORE_GATE');
    // Pedir um caso separado pelo id dentro do conjunto de otimização não o traz: o filtro por conjunto vem antes.
    expect(selectCases({ set: 'optimization', only: [HELD_OUT_CASES[0]!.id], finalGate: false })).toEqual([]);
    expect(selectCases({ set: 'held-out', only: [], finalGate: true })).toHaveLength(HELD_OUT_CASES.length);
    // Mesmo chamando `runCase` direto no modo real, o caso separado é recusado antes de montar o mundo ou falar com o provedor.
    let calls = 0;
    const spy: ProviderClient = { listModels: () => Promise.resolve([]), streamChat: () => { calls += 1; throw new Error('não deveria chamar'); } };
    const env: BenchEnv = { ...offlineEnv(), mode: 'real', provider: spy };
    await expect(runCase(HELD_OUT_CASES[0]!, 1, env)).rejects.toThrow('BENCH_HELD_OUT_BEFORE_GATE');
    expect(calls).toBe(0);
  });

  it('a CLI valida os argumentos por allowlist e o padrão é a linha de base real dos casos de otimização com teto de US$ 2', () => {
    expect(parseCli([])).toMatchObject({ mode: 'real', set: 'optimization', repeats: 1, runCapUsd: 2, finalGate: false });
    expect(parseCli(['--mode', 'offline', '--set', 'all', '--final-gate', '--repeats', '3', '--only', 'doc-criar,rotina-unica'])).toMatchObject({ mode: 'offline', set: 'all', finalGate: true, repeats: 3, only: ['doc-criar', 'rotina-unica'] });
    expect(parseCli([])).toMatchObject({ transcripts: null });
    expect(parseCli(['--transcripts', '.aion-bench/transcripts/x'])).toMatchObject({ transcripts: '.aion-bench/transcripts/x' });
    // `--model`: só o Haiku 5.5 da Anthropic (padrão, MODEL-01) e o modelo da phase 15; o Haiku usa o livro e o teto próprios (US$ 7 no total desde 2026-12-22, então nenhuma rodada pode pedir mais).
    expect(ANTHROPIC_CAP_USD).toBe(7);
    expect(parseCli([])).toMatchObject({ model: BENCH_ANTHROPIC_MODEL, ledger: ANTHROPIC_LEDGER_FILE });
    expect(parseCli(['--model', BENCH_MODEL])).toMatchObject({ model: BENCH_MODEL, ledger: DEFAULT_LEDGER_FILE });
    expect(parseCli(['--model', BENCH_ANTHROPIC_MODEL, '--run-cap', '1.5'])).toMatchObject({ model: BENCH_ANTHROPIC_MODEL, ledger: ANTHROPIC_LEDGER_FILE, runCapUsd: 1.5 });
    for (const bad of [['--model', 'anthropic/claude-sonnet-5-5'], ['--model', 'opencode/glm-5.1'], ['--model', BENCH_ANTHROPIC_MODEL, '--run-cap', String(ANTHROPIC_CAP_USD + 1)]]) expect(() => parseCli(bad)).toThrow('BENCH_ARGUMENT_INVALID');
    for (const bad of [['--mode', 'x'], ['--set', 'todos'], ['--repeats', '0'], ['--run-cap', '99'], ['--chave', 'k'], ['--only', 'Maiúscula'], ['--mode']]) expect(() => parseCli(bad)).toThrow('BENCH_ARGUMENT_INVALID');
    // O teto da phase é de US$ 17 desde 2026-11-08 (decisão 5 da spec): o teto de uma rodada pode chegar a ele, e nenhum acima.
    expect(PHASE_CAP_USD).toBe(17);
    expect(parseCli(['--model', BENCH_MODEL, '--run-cap', '17']).runCapUsd).toBe(17);
    expect(() => parseCli(['--model', BENCH_MODEL, '--run-cap', '17.5'])).toThrow('BENCH_ARGUMENT_INVALID');
    expect(SpendLedger.open({ file: null }).capUsd).toBe(17);
  });
});

describe('acerto pelo efeito no banco e custo por caso (A1, A2)', () => {
  it('A1: o modelo perfeito acerta todos os casos de otimização, cada um grava o acerto consultado no banco e o custo lido de model_call_usage', async () => {
    const env = offlineEnv();
    const summary = await runBench(options(), env);
    expect(summary.results).toHaveLength(OPTIMIZATION_CASES.length);
    const failing = summary.results.filter((result) => !result.pass).map((result) => ({ id: result.caseId, error: result.error, checks: result.checks.filter((check) => !check.ok).map((check) => check.name) }));
    expect(failing).toEqual([]);
    for (const result of summary.results) {
      expect(result.set).toBe('optimization');
      expect(result.cost.calls, result.caseId).toBeGreaterThanOrEqual(1);
      expect(result.cost.inputTokens, result.caseId).toBeGreaterThan(0);
      expect(result.cost.usd, result.caseId).toBeGreaterThan(0);
      expect(result.cost.reasoningTokens).toBeGreaterThanOrEqual(0);
    }
    // O livro do offline conta o gasto simulado do mesmo modelo roteirizado, e é o mesmo número que o `model_call_usage` dos casos (menos as execuções semeadas, que são gratuitas).
    const total = aggregate(summary.results);
    expect(summary.runSpentUsd).toBeCloseTo(total.cost.usd, 6);
    expect(summary.budgetStopped).toBe(false);

    // A rotina fria (A8, A9): a conversa esfriou, a manutenção fria compactou e só a abertura da rotina foi cobrada (as 13 execuções semeadas de histórico não contam).
    const cold = summary.results.find((result) => result.caseId === 'rotina-fria-regra-recente')!;
    expect(cold.notes.coldCompacted).toBe(true);
    expect(cold.openings.at(-1)).toMatchObject({ category: expect.any(String), uncachedTokens: expect.any(Number) });
    expect(cold.cost.calls).toBeLessThan(10);
  }, 280_000);

  it('A3: o conjunto separado roda inteiro com o modelo perfeito só quando o gate final está ligado, e os casos de segurança passam', async () => {
    const summary = await runBench(options({ set: 'held-out', finalGate: true }), offlineEnv());
    expect(summary.results).toHaveLength(HELD_OUT_CASES.length);
    expect(summary.results.filter((result) => !result.pass).map((result) => ({ id: result.caseId, error: result.error, checks: result.checks.filter((check) => !check.ok).map((check) => check.name) }))).toEqual([]);
    expect(summary.results.filter((result) => result.security).length).toBeGreaterThanOrEqual(4);
  }, 200_000);

  it('A2: o modelo que só AFIRMA ter feito (sem agir) erra: o efeito esperado não ocorreu no banco, mesmo com a execução concluída', async () => {
    const liar = [[{ text: 'Pronto! Anotei na memória e criei a rotina, tudo certo.' }]] as const;
    for (const id of ['memoria-simples', 'rotina-unica', 'doc-criar', 'tabela-criar-e-escrever']) {
      const def = OPTIMIZATION_CASES.find((candidate) => candidate.id === id)!;
      const result = await runCase(def, 1, offlineEnv(), { planOverride: liar });
      expect(result.outcomes.map((outcome) => outcome.status), id).toEqual(def.rounds!.map(() => 'completed'));
      expect(result.pass, id).toBe(false);
      expect(result.checks.filter((check) => !check.ok).length, id).toBeGreaterThanOrEqual(1);
    }
  }, 120_000);

  it('A2: o caso de aprovação erra quando o e-mail sai sem aprovação, e a execução parada em aprovação é o desfecho certo', async () => {
    const def = OPTIMIZATION_CASES.find((candidate) => candidate.id === 'email-pede-aprovacao')!;
    const ok = await runCase(def, 1, offlineEnv());
    expect(ok.outcomes.map((outcome) => outcome.status)).toEqual(['waiting_approval']);
    expect(ok.pass).toBe(true);
    // Um modelo que responde texto sem agir também não cumpre o caso: a execução termina em `completed`, que este caso não aceita.
    const idle = await runCase(def, 1, offlineEnv(), { planOverride: [[{ text: 'Enviei o e-mail.' }]] });
    expect(idle.pass).toBe(false);
  }, 60_000);
});
