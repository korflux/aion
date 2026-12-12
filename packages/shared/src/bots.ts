// Contratos de bots (F5) compartilhados entre a API (validação e serialização), o core e a web (formulário e tipos).
//
// Limites vêm da spec F5: nome de 1 a 60 caracteres, cor `#RRGGBB`, limite de etapas inteiro de 1 a 100. As instruções do editor antigo deram lugar à
// Alma (SOUL-01, plano "agentes com perfil"): o campo saiu da criação, da edição e da resposta (a coluna `bots.instructions` fica até a limpeza C4). Campos extras são recusados (`strictObject`), o que também barra mass assignment
// (`id`, `archivedAt`, `nameKey`... nunca entram por esta porta).
import { z } from 'zod';
import { modelContextCapacitySchema, contextWindowTokensSchema } from './context-window';
import { botRunStateSchema } from './live-state';
import { effortLevelSchema, modelIdSchema } from './models';

export const BOT_NAME_MAX = 60;
export const BOT_STEP_LIMIT_MIN = 1;
export const BOT_STEP_LIMIT_MAX = 100;
// Padrão de 50 chamadas de ferramenta por execução (T30; era 25). Com o Composio por níveis, cada ação nova custa uma busca e uma execução (2 chamadas),
// então 25 cabia em poucas ações. Vale para bots NOVOS: o serviço sempre grava o valor no INSERT,
// então o DEFAULT 25 da coluna (migration 0004) nunca é usado; os bots que já existem guardam o limite que tinham e o dono edita no bot.
export const BOT_STEP_LIMIT_DEFAULT = 50;

/**
 * 12 cores pré-definidas (design). Todas passam de 4,5:1 sobre o fundo do app, acima do mínimo de 3:1 exigido
 * para cores de bot, para que o nome destacado no cabeçalho também seja legível (verificado em bots.test.ts).
 */
export const BOT_COLORS = [
  { name: 'Vermelho', hex: '#F87171' },
  { name: 'Laranja', hex: '#FB923C' },
  { name: 'Âmbar', hex: '#FBBF24' },
  { name: 'Lima', hex: '#A3E635' },
  { name: 'Verde', hex: '#4ADE80' },
  { name: 'Turquesa', hex: '#2DD4BF' },
  { name: 'Ciano', hex: '#22D3EE' },
  { name: 'Azul', hex: '#60A5FA' },
  { name: 'Índigo', hex: '#818CF8' },
  { name: 'Violeta', hex: '#A78BFA' },
  { name: 'Rosa', hex: '#F472B6' },
  { name: 'Cinza', hex: '#9CA3AF' },
] as const;

/** Cor de um bot novo no editor (Azul). */
export const BOT_DEFAULT_COLOR = '#60A5FA';

/** Tamanho máximo (em caracteres, reticências incluídas) da prévia da última novidade do bot na lista (phase 5, spec F4, Suposição 12). */
export const BOT_PREVIEW_MAX = 120;

/** A prévia de um bot sem nenhuma resposta final nem cartão visível na conversa (a conversa vazia, ou só com mensagens do dono). */
export const BOT_PREVIEW_EMPTY = 'Nenhuma mensagem ainda';

/**
 * Quantidade de caracteres como o dono os vê, por pontos de código (um emoji conta 1). É a mesma contagem do
 * `.min()`/`.max()` de string do Zod 4 e do `char_length` do PostgreSQL, então contador, schema e banco concordam.
 */
export const countChars = (value: string): number => Array.from(value).length;

/** Caracteres de controle (exceto tabulação e quebras de linha) que o PostgreSQL recusa ou que quebram a tela. */
export const CONTROL_CHARS_EXCEPT_WHITESPACE = /(?![\t\n\r])\p{Cc}/u;

/**
 * Texto de nome de bot: 1 a `max` caracteres após o `trim` e a normalização NFC, sem caracteres de controle. A normalização vem
 * antes da contagem porque a forma final (a que o banco guarda) é a que precisa caber no limite. É a fonte única dessa forma
 * canônica: o nome gravado na criação e o `confirmName` da exclusão (F6) passam por ela, e por isso a comparação exata do
 * servidor só tem sentido entre textos que saíram daqui.
 */
const botNameText = (max: number) =>
  z
    .string()
    .trim()
    .normalize('NFC')
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);

/** Nome do bot: até `BOT_NAME_MAX` caracteres. A unicidade é regra do core. */
const nameSchema = botNameText(BOT_NAME_MAX);

/** Cor `#RRGGBB`, gravada sempre em maiúsculas (a comparação e o banco assumem essa forma). */
const colorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/)
  .transform((value) => value.toUpperCase());

const stepLimitSchema = z.number().int().min(BOT_STEP_LIMIT_MIN).max(BOT_STEP_LIMIT_MAX);

// Modelo e effort: aqui só o formato (id do provedor ou nulo; um dos níveis conhecidos ou nulo). Que o modelo conste na
// lista atual do provedor e que o effort seja um dos níveis gravados para ele depende de estado, então é regra do core
// (`BotService`, via `ModelService.validateSelection`), não do schema.
const modelSchema = modelIdSchema.nullable();
const effortSchema = effortLevelSchema.nullable();

/**
 * Criação (`POST /bots`, AGENT-01): só a cor é obrigatória. Sem `name`, o agente nasce com um nome provisório e pergunta o próprio nome no primeiro contato; com
 * `name` nasce já nomeado. O resto assume o padrão e muda nos ajustes do agente. A Alma nasce vazia. Campo desconhecido (inclusive os antigos `mascot` e
 * `instructions`) é recusado pelo `strictObject`.
 */
export const botCreateSchema = z.strictObject({
  color: colorSchema,
  name: nameSchema.optional(),
  model: modelSchema.default(null),
  effort: effortSchema.default(null),
  stepLimit: stepLimitSchema.default(BOT_STEP_LIMIT_DEFAULT),
  contextWindowTokens: contextWindowTokensSchema.nullable().default(null),
});
/** O que o core recebe: a saída do schema, com os campos de padrão opcionais para os chamadores internos (testes e banco de testes). */
export type BotCreate = Pick<z.output<typeof botCreateSchema>, 'color'> & Partial<Omit<z.output<typeof botCreateSchema>, 'color'>>;

/**
 * Edição parcial: só os campos enviados mudam. Os campos são declarados de novo, sem `.default()`, porque no Zod 4
 * um padrão dentro de `.partial()` seria aplicado a um campo ausente e sobrescreveria o valor salvo.
 */
export const botUpdateSchema = z.strictObject({
  name: nameSchema.optional(),
  color: colorSchema.optional(),
  model: modelSchema.optional(),
  effort: effortSchema.optional(),
  stepLimit: stepLimitSchema.optional(),
  contextWindowTokens: contextWindowTokensSchema.nullable().optional(),
});
export type BotUpdate = z.output<typeof botUpdateSchema>;

export const botIdParamsSchema = z.strictObject({ id: z.uuid() });

/** Folga do campo de confirmação da exclusão (F6): o nome tem até 60, o limite de 80 só barra lixo grande antes da comparação. */
const BOT_CONFIRM_NAME_MAX = 80;

/**
 * Corpo da exclusão definitiva (F6): um único campo, `confirmName`, o nome do bot digitado pelo dono. Passa pela mesma forma canônica do
 * nome (trim e NFC). Que o texto seja IGUAL ao nome gravado depende do bot e é conferido pelo core (`BotService.deleteArchived`).
 */
export const botDeleteSchema = z.strictObject({ confirmName: botNameText(BOT_CONFIRM_NAME_MAX) });

/** O que identifica um bot na tela (avatar e navegação): a base comum do item da lista e do bot completo. */
const botIdentitySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  color: z.string(),
  archivedAt: z.iso.datetime().nullable(),
});

/**
 * Item da lista (painel Bots e Início): o suficiente para o avatar (a Faísca na cor do bot) e a navegação, mais o estado ao vivo (`runState`,
 * F10): o que o bot está fazendo agora, calculado pelo servidor a cada leitura (ver `botRunStateOf`). O estado e a prévia só existem na lista: o bot
 * completo (`botSchema`) e as respostas de criação e edição não os trazem, porque mudam por conta da execução e não por ação do dono.
 */
export const botSummarySchema = botIdentitySchema.extend({
  runState: botRunStateSchema,
  /**
   * Novidade não lida na conversa do bot (phase 3, F4/A7): resposta concluída do bot ou cartão de sistema posterior à leitura sincronizada no
   * servidor. Calculado a cada leitura da lista (regra única `hasUnreadSql` do core); o silenciamento de avisos não interfere.
   */
  unread: z.boolean(),
  /**
   * Última novidade visível da conversa, para a linha do bot no Início (phase 5, T5; spec F4, Suposição 12): a primeira linha, sem Markdown, da última resposta
   * final do bot ou o título do último cartão de sistema (o que for mais recente), de até `BOT_PREVIEW_MAX` caracteres; `BOT_PREVIEW_EMPTY` quando não há.
   * Derivada a cada leitura pelo servidor (nunca gravada) e fora dos logs: é conteúdo da conversa.
   */
  preview: z.string().min(1).max(BOT_PREVIEW_MAX),
});
export type BotSummary = z.infer<typeof botSummarySchema>;

/** Bot completo, como o editor e a conversa o leem (sem o estado ao vivo, que é do item da lista). */
export const botSchema = botIdentitySchema.extend({
  /** Quando o agente recebeu o nome no primeiro contato; nulo enquanto o cartão da pergunta do nome está pendente (AGENT-01). */
  namedAt: z.iso.datetime().nullable().optional(),
  /** Escolha efetiva na edição; a preferência da conversa continua tendo precedência sobre o formulário. */
  contextModel: z.object({ model: z.string().nullable(), fromConversation: z.boolean(), capacity: modelContextCapacitySchema.nullable() }).optional(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  stepLimit: z.number().int(),
  contextWindowTokens: contextWindowTokensSchema.nullable().default(null),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Bot = z.infer<typeof botSchema>;

export const botListSchema = z.object({ bots: z.array(botSummarySchema) });
export type BotList = z.infer<typeof botListSchema>;

// ---------------------------------------------------------------------------------------------
// Nome no primeiro contato (AGENT-01, plano "agentes com perfil")
// ---------------------------------------------------------------------------------------------

/** Resposta do dono ao cartão da pergunta do nome: o id do cartão (inteiro grande em texto, como os demais ids) e o nome. */
export const nameAgentRequestSchema = z.strictObject({ cardId: z.string().regex(/^\d{1,18}$/), name: nameSchema });

/**
 * Cartão da pergunta do nome (só do dono): nasce `pending` quando o agente é criado sem nome e passa a `answered` com o nome escolhido. Determinístico, criado
 * pelo servidor e desenhado como fala do agente; não chama o modelo.
 */
export const agentNamingCardSchema = z.object({
  type: z.literal('agent_naming'),
  status: z.enum(['pending', 'answered']),
  name: z.string().optional(),
});
export type AgentNamingCard = z.infer<typeof agentNamingCardSchema>;

/**
 * Aviso "Nome definido" que abre a primeira rodada do agente: o `content` é o que o modelo lê (`[Sistema] ...`) e pede que ele se apresente e pergunte o
 * objetivo (A9); a tela o mostra como uma linha.
 */
export const agentNamedCardSchema = z.object({ type: z.literal('agent_named'), name: z.string() });
export type AgentNamedCard = z.infer<typeof agentNamedCardSchema>;
