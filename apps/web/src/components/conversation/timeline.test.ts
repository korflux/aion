// Prova das entradas da conversa (`timeline.ts`; C1 a C9 em `docs/plano-conversa.md`): uma caixa por execução, o andamento guardado, as verificações sem novidade numa linha por dia e o
// separador de dia. As frases marcadas como medidas saíram de conversas reais com o Haiku (2026-12-24): são o contrato do que pode e do que não pode ser guardado.
import type { ActivityView, ArtifactRef, CardView, ConversationAttachment, MessageView, RunView, SystemCard, TextMessageView } from '@aion/shared';
import { describe, expect, it } from 'vitest';
import { actionsLabel, buildEntries, isNarration, liveSentence, type AnswerEntry, type Entry } from './timeline';

const at = (minute: number, day = 24): string => `2026-12-${day}T12:${String(minute).padStart(2, '0')}:00.000Z`;
const dayOf = (iso: string): string => iso.slice(0, 10);
const LONG = 'Dois e-mails pedem resposta hoje: o contrato da gráfica e a reunião de quinta com o fornecedor.';

let next = 1;
const base = (runId: string | null, createdAt: string) => ({ id: String(next++), runId, createdAt });
const owner = (runId: string | null, content = 'Faça', when = at(0)): TextMessageView => ({ ...base(runId, when), kind: 'text', role: 'user', status: 'done', content });
const say = (runId: string | null, content: string, when = at(1), extra: Partial<TextMessageView> = {}): TextMessageView => ({ ...base(runId, when), kind: 'text', role: 'assistant', status: 'done', content, ...extra });
const act = (runId: string, extra: Partial<ActivityView> = {}, when = at(1)): ActivityView => ({ ...base(runId, when), kind: 'activity', status: 'completed', step: 1, tool: 'web_search', label: 'Pesquisou', arguments: '{}', result: 'ok', detail: null, awaitingApproval: false, ...extra });
const card = (runId: string | null, value: SystemCard, when = at(1)): CardView => ({ ...base(runId, when), kind: 'card', status: 'done', content: '', card: value });
const open = (id: string, status: RunView['status'] = 'running'): RunView => ({ id, status, input: null, routineName: null, toolCalls: 0, failureCode: null, createdAt: at(0), startedAt: at(0), finishedAt: null });
const memory: SystemCard = { type: 'memory_updated', version: 2, previousVersion: 1, status: 'applied', added: 1, removed: 0, size: 10, limit: 8000, preview: [] };
const approval = (status: 'pending' | 'approved'): SystemCard => ({ type: 'approval', approvalId: '1', status, decision: status === 'approved' ? 'allow_once' : null, action: 'GMAIL_SEND_EMAIL', actionLabel: 'Send Email · Gmail', appName: 'Gmail', params: [], omitted: { count: 0, names: [] }, expiresAt: at(59) });
const task = (state: 'completed' | 'failed' | 'interrupted', quietReason?: string): SystemCard => ({ type: 'routine_run', routineId: null, routineName: 'Resumo do dia', scheduledFor: at(0), startedAt: at(0), manual: false, state, finishedAt: at(1), failureCode: null, ...(quietReason === undefined ? {} : { quietReason }) });

const entriesOf = (items: MessageView[], runs: RunView[] = []): Entry[] => buildEntries(items, runs, dayOf).filter((entry) => entry.type !== 'day');
const typesOf = (items: MessageView[], runs: RunView[] = []): string[] => entriesOf(items, runs).map((entry) => entry.type);
const answers = (items: MessageView[], runs: RunView[] = []): AnswerEntry[] => entriesOf(items, runs).filter((entry): entry is AnswerEntry => entry.type === 'answer');
const contents = (entry: AnswerEntry | undefined): string[] => (entry?.texts ?? []).map((message) => message.content);

describe('o que é só andamento', () => {
  const answer = say('1', LONG);
  it.each([
    'A busca não achou a ação de listar e-mails. Vou tentar outros termos.',
    'A primeira busca trouxe um resultado irrelevante. Vou tentar outras palavras-chave.',
    'A busca não está retornando resultados úteis. Vou tentar ler diretamente uma página de hotéis de Londrina.',
    'Não tenho uma ferramenta de reservas de hotel. Vou pesquisar opções em Londrina para o dia 30 e montar o doc com elas.',
    'O conector retornou só um e-mail, sem remetente. Vou criar a tabela com o que está disponível.',
    'A busca de e-mails retornou só uma mensagem, com o assunto "Olá" e sem remetente, data ou corpo. Vou gravar sua preferência na memória e criar o doc com o que consegui, deixando claro o que falta.',
    "Let me check your inbox.",
  ])('guarda: %s', (text) => expect(isNarration(say('1', text), answer)).toBe(true));

  it.each([
    ['medida: resultado junto do aviso', '18% de 2.350 é **R$ 423,00**. Agora vou guardar na memória que sua comissão é de 18%.'],
    ['medida: valor em dinheiro', 'O total calculado é 49480 centavos, ou seja R$ 494,80. Agora vou gravar os três gastos na tabela.'],
    ['medida: sem próximo passo claro', 'O sandbox só aceita aritmética simples, então faço a soma sem imports.'],
    ['medida: acima do limite', 'A busca na web não devolveu informações úteis sobre Londrina: os resultados vieram vazios ou irrelevantes. Vou montar o roteiro com conhecimento geral, sinalizando o que precisa de confirmação, e guardá-lo no doc.'],
    ['pergunta', 'Vou usar a conta pessoal, tudo bem?'],
    ['lista', '- Vou ao banco'],
    ['link', 'Agora veja https://exemplo.com'],
    ['duas linhas', 'Vou começar.\nO contrato vence hoje.'],
    ['"vou" dentro de outra palavra', 'O dono já devolvou o livro.'],
  ])('mostra (%s)', (_name, text) => expect(isNarration(say('1', text), answer)).toBe(false));

  it('mostra quando o texto final não se sustenta sozinho, quando foi cortado e quando é a própria resposta', () => {
    const phrase = 'Vou olhar sua caixa de entrada.';
    expect(isNarration(say('1', phrase), say('1', 'Pronto.'))).toBe(false);
    expect(isNarration(say('1', phrase, at(1), { incomplete: true }), answer)).toBe(false);
    const only = say('1', phrase);
    expect(isNarration(only, only)).toBe(false);
  });
});

describe('uma caixa por execução', () => {
  it('junta frases, ações, resposta e o que mudou; a frase guardada fica entre as ações, na ordem', () => {
    const first = say('1', 'Vou olhar sua caixa de entrada.');
    const final = say('1', LONG, at(3));
    const items = [owner('1'), first, act('1'), act('1'), final, card('1', memory)];
    const [box] = answers(items);
    expect(typesOf(items)).toEqual(['user', 'answer']);
    expect(contents(box)).toEqual([LONG]);
    expect(box?.at).toBe(at(3));
    expect(box?.steps.map((step) => step.type)).toEqual(['say', 'action', 'action']);
    expect(box?.changes).toHaveLength(1);
    expect(box?.itemIds).toEqual(items.slice(1).map((item) => item.id));
  });

  it('o conteúdo escrito no meio continua à vista, e o texto seguido só de cartão também', () => {
    expect(contents(answers([owner('1'), say('1', '1. Contrato\n2. Reunião'), act('1'), say('1', LONG)])[0])).toEqual(['1. Contrato\n2. Reunião', LONG]);
    expect(contents(answers([owner('1'), say('1', 'Vou lembrar disso.'), card('1', memory), say('1', LONG)])[0])).toEqual(['Vou lembrar disso.', LONG]);
  });

  it('execução sem texto ainda mostra as ações; a falha que foi repetida é marcada', () => {
    const [box] = answers([owner('1'), act('1', { status: 'failed' }), act('1'), act('1', { status: 'failed', tool: 'doc_read' })]);
    expect(box?.texts).toEqual([]);
    expect(box?.steps.map((step) => step.type === 'action' && step.retried)).toEqual([true, false, false]);
  });

  it('o complemento lido no meio fica acima da resposta que o considera', () => {
    const items = [owner('1', 'Resuma'), act('1'), { ...owner('1', 'Use a nova'), complement: true }, act('1'), say('1', LONG)];
    expect(typesOf(items)).toEqual(['user', 'user', 'answer']);
    expect(answers(items)[0]?.steps).toHaveLength(2);
  });

  it('falha continua cartão, depois da caixa com o que foi feito', () => {
    expect(typesOf([owner('1'), act('1'), card('1', { type: 'run_failed', code: 'RUN_FAILED' })])).toEqual(['user', 'answer', 'card']);
  });

  it('artefatos: um por tabela ou doc, na ordem da primeira vez e com o último título; arquivos só os gerados', () => {
    const doc: ArtifactRef = { type: 'doc', id: 'd', title: 'Plano' };
    const table: ArtifactRef = { type: 'table', id: 't', title: 'Tarefas' };
    const file = (id: string, kind: ConversationAttachment['kind']): ConversationAttachment => ({ id, name: `${id}.csv`, kind, sizeBytes: 1, removed: false });
    const [box] = answers([owner('1'), act('1', { artifacts: [doc], attachments: [file('a', 'generated'), file('b', 'image')] }), act('1', { artifacts: [table] }), act('1', { artifacts: [{ ...doc, title: 'Plano 2' }], attachments: [file('c', 'generated')] }), say('1', LONG)]);
    expect(box?.artifacts).toEqual([{ ...doc, title: 'Plano 2' }, table]);
    expect(box?.files.map((item) => item.id)).toEqual(['a', 'c']);
  });

  it('a mensagem que o agente começou leva junto o cartão do que mudou, e duas seguidas são duas caixas', () => {
    const items = [say(null, LONG), card(null, memory), say(null, LONG)];
    expect(answers(items).map((box) => box.changes.length)).toEqual([1, 0]);
  });
});

describe('execução em curso', () => {
  it('não mostra caixa nem texto em escrita; terminada, a caixa surge inteira', () => {
    const items = [owner('1'), say('1', 'Vou olhar sua caixa de entrada.'), act('1'), say('1', 'Dois e-m', at(2), { status: 'streaming' })];
    expect(typesOf(items, [open('1')])).toEqual(['user']);
    expect(typesOf([...items.slice(0, 3), say('1', LONG)])).toEqual(['user', 'answer']);
  });

  it('a aprovação traz à vista o que veio antes dela; o que vem depois espera o fim', () => {
    const items = [owner('1'), say('1', 'Rascunho:\nBom dia, Carlos.'), act('1'), card('1', approval('pending'))];
    expect(typesOf(items, [open('1', 'waiting_approval')])).toEqual(['user', 'answer', 'card']);
    const answered = [...items.slice(0, 3), card('1', approval('approved')), act('1')];
    const [box] = answers(answered, [open('1')]);
    expect(box?.steps).toHaveLength(1);
    expect(box?.changes).toHaveLength(1);
  });

  it('a aprovação pedida sem nenhum texto não abre uma caixa vazia', () => {
    expect(typesOf([owner('1'), act('1'), card('1', approval('pending'))], [open('1', 'waiting_approval')])).toEqual(['user', 'card']);
  });

  it('a linha ao vivo repete a última frase de uma linha da execução, e nada quando o texto é longo ou de outra execução', () => {
    const phrase = say('1', ' Vou olhar sua caixa de entrada. ');
    expect(liveSentence([owner('1'), phrase, act('1')], '1')).toBe('Vou olhar sua caixa de entrada.');
    expect(liveSentence([phrase, say('1', '1. Contrato\n2. Reunião')], '1')).toBeNull();
    expect(liveSentence([phrase], '2')).toBeNull();
    expect(liveSentence([say(null, 'Vou ver.')], undefined)).toBeNull();
  });
});

describe('tarefas, verificações sem novidade e dias', () => {
  it('a tarefa que respondeu vira a origem da caixa; a que falhou continua cartão, depois do que ela fez; a que não deixou nada fica como aviso', () => {
    const [box] = answers([card('1', task('completed')), act('1'), say('1', LONG)]);
    expect(box?.routine?.routineName).toBe('Resumo do dia');
    expect(typesOf([card('1', task('failed')), act('1')])).toEqual(['answer', 'card']);
    expect(typesOf([card('1', task('interrupted'))])).toEqual(['card']);
  });

  it('as sem aviso do mesmo dia viram uma linha, no lugar da mais recente; outro dia tem a sua', () => {
    const items = [card('1', task('completed', 'nada novo'), at(1)), act('1'), owner('2', 'Oi', at(2)), say('2', LONG, at(3)), card('3', task('completed', 'nada urgente'), at(4)), card('4', task('completed', 'caixa vazia'), at(1, 25))];
    const entries = entriesOf(items);
    expect(entries.map((entry) => entry.type)).toEqual(['user', 'answer', 'quiet', 'quiet']);
    const line = entries[2];
    expect(line?.type === 'quiet' && line.runs.map((run) => run.card.quietReason)).toEqual(['nada novo', 'nada urgente']);
    expect(line?.type === 'quiet' && line.itemIds).toHaveLength(3);
  });

  it('a sem aviso que mudou algo não some: vira caixa', () => {
    expect(typesOf([card('1', task('completed', 'nada novo')), card('1', memory)])).toEqual(['answer']);
  });

  it('um separador por dia, sem voltar no tempo', () => {
    const entries = buildEntries([owner('1', 'Oi', at(0)), say('1', LONG, at(1)), owner('2', 'Oi', at(0, 25)), say('2', LONG, at(1, 25))], [], dayOf);
    expect(entries.map((entry) => entry.type)).toEqual(['day', 'user', 'answer', 'day', 'user', 'answer']);
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(entries.length);
  });
});

it('contagem de ações', () => expect([actionsLabel(1), actionsLabel(3)]).toEqual(['1 ação', '3 ações']));
