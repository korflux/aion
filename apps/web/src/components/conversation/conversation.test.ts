// Prova da lógica pura da conversa no cliente: aplicar eventos do SSE (upsert idempotente, ordem por id, descartados, execuções
// abertas), o que a tela esconde e a frase da linha ao vivo. As entradas da conversa são de `timeline.test.ts`.
import type { ActivityView, CardView, ConversationSnapshot, MessageView, RunView, TextMessageView } from '@aion/shared';
import { describe, expect, it } from 'vitest';
import { activeRunOf, applyComplement, applyDraft, applyMessage, applyRun, compareIds, dropComplement, fromSnapshot, prependPage, queuedRunsOf } from './conversation-state';
import { isWaitingApproval, isWorking, lastVisibleItem, visibleItems, workingDocId, workingPhrase } from './timeline';

const AT = '2026-03-01T12:00:00.000Z';
const text = (id: string, role: 'user' | 'assistant', content: string, status: TextMessageView['status'] = 'done'): TextMessageView => ({
  id, runId: '1', createdAt: AT, kind: 'text', role, status, content,
});
const activity = (id: string, status: ActivityView['status'] = 'completed'): ActivityView => ({
  id, runId: '1', createdAt: AT, kind: 'activity', status, step: 1, tool: 'search_history', label: `Pesquisou ${id}`, arguments: '{}', result: status === 'running' ? null : 'ok', detail: null, awaitingApproval: false,
});
const card = (id: string): CardView => ({
  id, runId: '1', createdAt: AT, kind: 'card', status: 'done', content: 'Execução interrompida pelo dono.', card: { type: 'run_interrupted', steps: [], maybeCompleted: [] },
});
const run = (id: string, status: RunView['status']): RunView => ({ id, status, input: status === 'queued' ? 'texto' : null, routineName: null, toolCalls: 0, failureCode: null, createdAt: AT, startedAt: null, finishedAt: null });

const snapshot = (items: MessageView[], runs: RunView[] = []): ConversationSnapshot => ({
  items, hasMore: false, runs, lastEventId: '0', model: { model: 'opencode/glm-5.1', effort: null }, providerConfigured: true,
});

describe('estado da conversa', () => {
  it('compara ids inteiros em texto pelo valor, não pela ordem alfabética', () => {
    expect(['10', '9', '100', '2'].sort(compareIds)).toEqual(['2', '9', '10', '100']);
  });

  it('aplicar a mesma mensagem duas vezes dá o mesmo estado; o texto em streaming é substituído pelo estado atual da linha', () => {
    let state = fromSnapshot(snapshot([text('1', 'user', 'oi')]));
    state = applyMessage(state, text('2', 'assistant', 'Ol', 'streaming'));
    state = applyMessage(state, text('2', 'assistant', 'Olá, tudo', 'streaming'));
    const once = applyMessage(state, text('2', 'assistant', 'Olá, tudo bem?', 'done'));
    expect(applyMessage(once, text('2', 'assistant', 'Olá, tudo bem?', 'done'))).toEqual(once);
    expect(once.items.map((item) => [item.id, item.kind === 'text' && item.content, item.status])).toEqual([
      ['1', 'oi', 'done'],
      ['2', 'Olá, tudo bem?', 'done'],
    ]);
  });

  it('mantém a ordem por id mesmo quando um evento chega fora de ordem e descarta o que o worker abandonou', () => {
    let state = fromSnapshot(snapshot([text('10', 'user', 'a'), text('12', 'assistant', 'c')]));
    state = applyMessage(state, text('11', 'assistant', 'b'));
    state = applyMessage(state, text('9', 'user', 'antes'));
    expect(state.items.map((item) => item.id)).toEqual(['9', '10', '11', '12']);
    state = applyMessage(state, text('11', 'assistant', 'b', 'discarded'));
    expect(state.items.map((item) => item.id)).toEqual(['9', '10', '12']);
    expect(applyMessage(state, text('99', 'assistant', 'nunca vista', 'discarded'))).toBe(state); // descartar o que não existe não muda nada
  });

  it('só as execuções abertas ficam na lista: a que termina sai, a nova entra, e a fila mantém a ordem', () => {
    let state = fromSnapshot(snapshot([], [run('5', 'running'), run('6', 'queued')]));
    expect(activeRunOf(state)?.id).toBe('5');
    expect(queuedRunsOf(state).map((queued) => queued.id)).toEqual(['6']);
    state = applyRun(state, run('7', 'queued'));
    expect(state.runs.map((item) => item.id)).toEqual(['5', '6', '7']);
    state = applyRun(state, run('5', 'completed'));
    expect(state.runs.map((item) => item.id)).toEqual(['6', '7']);
    expect(activeRunOf(state)).toBeNull();
    state = applyRun(state, run('6', 'running'));
    expect(activeRunOf(state)?.id).toBe('6');
    expect(applyRun(state, run('1', 'failed'))).toBe(state); // terminal desconhecida: nada a remover
  });

  it('junta a página mais antiga no começo, sem repetir o que já estava na lista', () => {
    const state = fromSnapshot({ ...snapshot([text('3', 'user', 'c'), text('4', 'assistant', 'd')]), hasMore: true });
    const next = prependPage(state, { items: [text('1', 'user', 'a'), text('2', 'assistant', 'b'), text('3', 'user', 'c')], hasMore: false });
    expect(next.items.map((item) => item.id)).toEqual(['1', '2', '3', '4']);
    expect(next.hasMore).toBe(false);
  });
});

describe('texto do agente ainda em escrita', () => {
  it('fica escondido até a etapa terminar; a mensagem do dono e os cartões aparecem em qualquer estado (T19)', () => {
    const writing = [text('1', 'user', 'faça'), activity('2', 'running'), text('3', 'assistant', 'Olá, tud', 'streaming')];
    expect(visibleItems(writing).map((item) => item.id)).toEqual(['1', '2']);
    expect(lastVisibleItem(writing)?.id).toBe('2');
    expect(lastVisibleItem([text('1', 'assistant', 'só escrevendo', 'streaming')])).toBeUndefined();
    expect(lastVisibleItem(writing.map((item) => (item.id === '3' ? text('3', 'assistant', 'Olá, tudo bem?') : item)))?.id).toBe('3');
    expect(visibleItems([text('1', 'user', 'oi', 'streaming'), card('2')]).map((item) => item.id)).toEqual(['1', '2']);
  });
});

describe('complemento e rascunho devolvido no cliente (phase 4, F5)', () => {
  const complement = (id: string) => ({ id, content: `complemento ${id}`, attachments: [], createdAt: AT });
  const draft = (id: string, content = 'rascunho') => ({ id, content, attachments: [], returnedAt: AT });

  it('o complemento enviado entra na execução ativa uma vez; cancelar o tira; sem execução ativa nada muda', () => {
    let state = fromSnapshot(snapshot([], [run('5', 'running'), run('6', 'queued')]));
    state = applyComplement(applyComplement(state, complement('70')), complement('70'));
    expect(activeRunOf(state)?.complements?.map((item) => item.id)).toEqual(['70']);
    expect(state.runs.find((item) => item.id === '6')?.complements).toBeUndefined();
    expect(activeRunOf(dropComplement(state, '70'))?.complements).toEqual([]);
    const idle = fromSnapshot(snapshot([]));
    expect(applyComplement(idle, complement('71'))).toBe(idle);
  });

  it('o snapshot traz o rascunho; o evento substitui, e `draft: null` só tira o rascunho do mesmo id', () => {
    const state = fromSnapshot({ ...snapshot([]), draft: draft('9') });
    expect(state.draft?.id).toBe('9');
    expect(applyDraft(state, { id: '8', draft: null }).draft?.id).toBe('9'); // evento atrasado de um rascunho antigo
    expect(applyDraft(state, { id: '9', draft: null }).draft).toBeNull();
    expect(applyDraft(state, { id: '9', draft: draft('9', 'juntado') }).draft?.content).toBe('juntado');
    expect(fromSnapshot(snapshot([])).draft).toBeNull();
  });
});

// A frase e a presença da linha da Faísca acima do composer (phase 18, ID-04, A7 e A8): a tabela de frases tem uma casa só, `workingPhrase`.
describe('frase da linha da Faísca (A7)', () => {
  const DOC = '8f0c2f4e-5f5f-4f7a-9d7e-1f8a6a1d0002';
  const running = (tool: string, args = '{}', awaitingApproval = false): ActivityView => ({ ...activity('9', 'running'), tool, arguments: args, awaitingApproval });
  const titles = (docId: string): string | null => (docId === DOC ? 'Plano de maio' : null);

  it('busca de e-mails no Gmail, leitura de doc com o título, aprovação pendente e o resto: "Trabalhando…"', () => {
    expect(workingPhrase([running('GMAIL_FETCH_EMAILS')], false, titles)).toBe('Procurando e-mails no Gmail…');
    expect(workingPhrase([running('GMAIL_LIST_MESSAGES')], false, titles)).toBe('Procurando e-mails no Gmail…');
    expect(workingPhrase([running('doc_read', JSON.stringify({ docId: DOC }))], false, titles)).toBe('Lendo o doc Plano de maio…');
    expect(workingPhrase([running('GMAIL_SEND_EMAIL')], true, titles)).toBe('Aguardando sua aprovação');
    expect(workingPhrase([running('table_write')], false, titles)).toBe('Trabalhando…');
    expect(workingPhrase([], false, titles)).toBe('Trabalhando…');
  });

  it('a frase segue a ferramenta EM CURSO: a concluída não conta e a última em andamento vence', () => {
    const done: ActivityView = { ...activity('1'), tool: 'GMAIL_FETCH_EMAILS' };
    expect(workingPhrase([done], false, titles)).toBe('Trabalhando…');
    expect(workingPhrase([done, running('doc_read', JSON.stringify({ docId: DOC }))], false, titles)).toBe('Lendo o doc Plano de maio…');
    expect(workingPhrase([running('doc_read', JSON.stringify({ docId: DOC })), running('GMAIL_FETCH_EMAILS')], false, titles)).toBe('Procurando e-mails no Gmail…');
  });

  it('doc fora da lista (sem acesso ou excluído), argumento truncado ou sem docId: "Trabalhando…", sem lançar e sem id na frase', () => {
    expect(workingPhrase([running('doc_read', JSON.stringify({ docId: '7e57' }))], false, titles)).toBe('Trabalhando…');
    expect(workingPhrase([running('doc_read', '{"docId":"8f0c2f4e-5f5f-4f7a')], false, titles)).toBe('Trabalhando…');
    expect(workingPhrase([running('doc_read', '{}')], false, titles)).toBe('Trabalhando…');
    expect(workingDocId([running('doc_read', '{"docId":"8f0c')])).toBeNull();
    expect(workingDocId([running('doc_read', JSON.stringify({ docId: DOC }))])).toBe(DOC);
    expect(workingDocId([running('table_write', JSON.stringify({ docId: DOC }))])).toBeNull();
  });

  it('aprovação pendente vem da execução ou da atividade em andamento que a espera', () => {
    expect(isWaitingApproval('waiting_approval', [])).toBe(true);
    expect(isWaitingApproval('running', [running('GMAIL_SEND_EMAIL', '{}', true)])).toBe(true);
    expect(isWaitingApproval('running', [{ ...running('x', '{}', true), status: 'completed' }])).toBe(false);
    expect(isWaitingApproval(undefined, [])).toBe(false);
  });
});

describe('a linha da Faísca aparece só enquanto há trabalho (A6 e A8)', () => {
  it('execução rodando ou aguardando aprovação: sim; terminada, parada ou falha (sem execução aberta): não', () => {
    expect(isWorking(fromSnapshot(snapshot([text('1', 'user', 'oi')], [run('5', 'running')])))).toBe(true);
    expect(isWorking(fromSnapshot(snapshot([text('1', 'user', 'oi')], [run('5', 'waiting_approval')])))).toBe(true);
    expect(isWorking(fromSnapshot(snapshot([text('1', 'user', 'oi'), text('2', 'assistant', 'ok')])))).toBe(false);
  });

  it('fila: a execução que só espera na fila (do agente ou de rotina) não conta como trabalho', () => {
    expect(isWorking(fromSnapshot(snapshot([text('1', 'user', 'oi')], [run('5', 'queued')])))).toBe(false);
  });
});
