// Proatividade (plano `docs/plano-proatividade.md`): o contrato das preferências do dono e a tabela dos níveis, FONTE ÚNICA dos números e nomes que a tela mostra e
// que o servidor faz valer. O número escolhido nunca vai ao modelo: ele vira a faixa (do que o agente fala) e os limites (quanto ele fala).
import { z } from 'zod';

/** Maior nível. O 0 da tela não é gravado: é a chave desligada, e o nível guardado fica para quando o dono religar. */
export const PROACTIVITY_MAX_LEVEL = 10;
export const PROACTIVITY_DEFAULT_LEVEL = 5;

/** Mensagens que os agentes podem começar por dia, somados, por nível (índice = nível). É um máximo, nunca uma meta. */
export const PROACTIVITY_MESSAGES_PER_DAY = [0, 1, 1, 2, 2, 3, 4, 5, 6, 8, 10] as const;

/** As faixas: a partir de qual nível valem, o nome e do que o agente passa a falar, somando à faixa anterior. */
export const PROACTIVITY_BANDS = [
  { from: 0, name: 'Desligado', talks: 'Só responde quando você chama. Suas tarefas continuam.' },
  { from: 1, name: 'Só o essencial', talks: 'Fala só do que você perderia se não soubesse hoje.' },
  { from: 3, name: 'Discreto', talks: 'Também prepara você para compromissos e prazos.' },
  { from: 5, name: 'Equilibrado', talks: 'Também pergunta como foi e lembra do que ficou pendente.' },
  { from: 7, name: 'Presente', talks: 'Também cuida de trabalhos parados e dos seus objetivos.' },
  { from: 9, name: 'Muito presente', talks: 'Também traz ideias e puxa conversa sem motivo urgente.' },
] as const;

/** A faixa de um nível de 0 a 10. */
export const proactivityBand = (level: number): (typeof PROACTIVITY_BANDS)[number] => PROACTIVITY_BANDS.findLast((band) => level >= band.from) ?? PROACTIVITY_BANDS[0];

/** Hora do dia no fuso do dono, `HH:MM`. */
const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * As preferências como a tela as lê. `enabled` nulo = o dono ainda não respondeu à pergunta (vale como desligado, e o Início a mostra). `email` e `calendar` são as
 * fontes que os agentes podem olhar por conta própria, só nas contas já liberadas a cada um (CONN-02).
 */
export const proactivitySettingsSchema = z.strictObject({
  enabled: z.boolean().nullable(),
  level: z.number().int().min(1).max(PROACTIVITY_MAX_LEVEL),
  quietFrom: clockSchema,
  quietTo: clockSchema,
  email: z.boolean(),
  calendar: z.boolean(),
});
export type ProactivitySettings = z.infer<typeof proactivitySettingsSchema>;

/** Corpo do PUT: só o que mudou, para dois controles gravados em seguida não se desfazerem. A escolha não volta a "sem resposta". */
export const proactivityUpdateSchema = proactivitySettingsSchema
  .extend({ enabled: z.boolean() })
  .partial()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), 'Informe ao menos um campo.');
export type ProactivityUpdate = z.infer<typeof proactivityUpdateSchema>;

/** Teto de gasto da proatividade por dia, em US$, por nível (P12). Toda chamada que ela faz conta, com a reserva do pior caso enquanto o custo real não chega. */
export const PROACTIVITY_DAILY_USD = [0, 0.01, 0.01, 0.013, 0.013, 0.023, 0.023, 0.027, 0.027, 0.05, 0.05] as const;

/** Decisões do modelo por dia, somando os agentes, por nível: o dobro das olhadas por agente (P4). */
export const PROACTIVITY_DECISIONS_PER_DAY = [0, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24] as const;

/** Decisões por dia que podem pesquisar na web antes de falar, somando os agentes: uma em cada três mensagens do nível, no mínimo uma. */
export const proactivitySearchesPerDay = (level: number): number => Math.ceil(PROACTIVITY_MESSAGES_PER_DAY[level]! / 3);

/** Mensagens seguidas sem resposta que calam a proatividade até o dono voltar a conversar (P6), menos as etapas de um assunto (P20). */
export const proactivityUnansweredLimit = (level: number): number => (level >= 7 ? 3 : 2);

/** Assunto de um acompanhamento: um rótulo curto, mostrado ao dono e usado como origem da mensagem. */
export const FOLLOW_UP_SUBJECT_MAX = 80;
/** Assuntos em andamento por agente. */
export const FOLLOW_UP_MAX_PENDING = 20;

/** Um acompanhamento solto pendente (de antes dos assuntos), como a aba Tarefas do perfil o lista. */
export const followUpViewSchema = z.object({ id: z.uuid(), subject: z.string(), dueAt: z.iso.datetime() });
export type FollowUpView = z.infer<typeof followUpViewSchema>;
export const followUpListSchema = z.object({ items: z.array(followUpViewSchema) });
export const followUpParamsSchema = z.strictObject({ id: z.uuid(), followUpId: z.uuid() });
export type FollowUpList = z.infer<typeof followUpListSchema>;

/** Linha da conversa "Vai acompanhar: ..." com Desfazer (P3). `done` = o agente já voltou ao assunto ou o prazo passou. */
export const followUpCardSchema = z.object({
  type: z.literal('follow_up_noted'),
  followUpId: z.uuid(),
  subject: z.string(),
  dueAt: z.iso.datetime(),
  status: z.enum(['pending', 'cancelled', 'done']),
});
export type FollowUpCard = z.infer<typeof followUpCardSchema>;

/** Etapas de um assunto (P13): antes, véspera, no dia e depois. */
export const TOPIC_MAX_STEPS = 4;

const topicStepSchema = z.object({ id: z.uuid(), what: z.string(), dueAt: z.iso.datetime(), status: z.enum(['pending', 'cancelled', 'done']) });
const topicFields = {
  title: z.string(),
  /** Começo do compromisso, quando o assunto tem hora marcada. */
  startsAt: z.iso.datetime().nullable(),
  /** `created` = o Aion pôs na agenda; `existing` = já estava lá; `removed` = o Desfazer tirou. */
  calendar: z.enum(['none', 'created', 'existing', 'removed']),
  source: z.enum(['conversation', 'email']),
  steps: z.array(topicStepSchema),
};
/** Um assunto em andamento, como a aba Tarefas do perfil o lista. */
export const topicViewSchema = z.object({ id: z.uuid(), ...topicFields });
export type TopicView = z.infer<typeof topicViewSchema>;
export const topicListSchema = z.object({ items: z.array(topicViewSchema) });
export type TopicList = z.infer<typeof topicListSchema>;
export const topicParamsSchema = z.strictObject({ id: z.uuid(), topicId: z.uuid() });

/** O cartão "Vai cuidar: ..." da conversa, com Ver etapas e Desfazer. */
export const topicCardSchema = z.object({ type: z.literal('topic_noted'), topicId: z.uuid(), status: z.enum(['active', 'done', 'cancelled']), ...topicFields });
export type TopicCard = z.infer<typeof topicCardSchema>;

/** A chave de proatividade de cada agente (P18). */
export const proactiveBotsSchema = z.object({ bots: z.array(z.object({ id: z.uuid(), name: z.string(), color: z.string(), proactive: z.boolean() })) });
export type ProactiveBots = z.infer<typeof proactiveBotsSchema>;
export const proactiveBotUpdateSchema = z.strictObject({ botId: z.uuid(), proactive: z.boolean() });
export type ProactiveBotUpdate = z.infer<typeof proactiveBotUpdateSchema>;

/** Quantas decisões "Últimas decisões" mostra em Ajustes. */
export const PROACTIVITY_RECENT_DECISIONS = 10;

/** Uma vez em que um agente avaliou se devia falar. `messageId` nulo = calou, ou a mensagem não existe mais. */
export const proactiveDecisionViewSchema = z.object({
  id: z.uuid(),
  bot: z.object({ id: z.uuid(), name: z.string(), color: z.string() }),
  outcome: z.enum(['spoke', 'silent']),
  reason: z.string().nullable(),
  messageId: z.string().nullable(),
  at: z.iso.datetime(),
});
export type ProactiveDecisionView = z.infer<typeof proactiveDecisionViewSchema>;
export const proactiveDecisionListSchema = z.object({ items: z.array(proactiveDecisionViewSchema) });
export type ProactiveDecisionList = z.infer<typeof proactiveDecisionListSchema>;

/** "Menos mensagens assim" numa mensagem que o agente começou: ligar e desfazer. */
export const proactiveMessageParamsSchema = z.strictObject({ id: z.uuid(), messageId: z.string().regex(/^[1-9]\d{0,17}$/) });
export const proactiveLessSchema = z.strictObject({ less: z.boolean() });
export type ProactiveLess = z.infer<typeof proactiveLessSchema>;
