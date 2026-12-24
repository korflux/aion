// Ferramentas de acompanhamento (P3 e P13): `follow_up` passa a cuidar de um assunto que o dono contou, com as etapas em que o agente volta a ele e o compromisso na agenda;
// `list_follow_ups` lê o que está em andamento e `cancel_follow_up` encerra um. Internas e isentas de aprovação (SEC-03): marcam conversas futuras, que aparecem na tela com
// Desfazer, e o compromisso é criado pelo servidor, com argumentos fixos (`proactivity/calendar.ts`).
//
// Só entram no registry com a proatividade geral e a do agente ligadas (`FollowUpToolSource.load`, uma leitura por execução); o serviço confere de novo ao gravar.
// A descrição de `follow_up` é a CASA ÚNICA da regra do que vale acompanhar. Texto novo aqui é medido no `aion-bench` (CTX-01).
import { FOLLOW_UP_MAX_PENDING, FOLLOW_UP_SUBJECT_MAX, TOPIC_MAX_STEPS, type TopicCard } from '@aion/shared';
import { z } from 'zod';
import type { Pool } from '../db/pool';
import { DomainError } from '../errors';
// Só o tipo: `calendar.ts` depende de `composio-tools.ts`, e importar o valor aqui fecharia um ciclo com o catálogo de ferramentas.
import type { CalendarChoice, TopicCalendar } from '../proactivity/calendar';
import { FollowUpService } from '../proactivity/followups';
import { isProactive, readProactivity } from '../proactivity/service';
import { TopicService, plainTitle } from '../proactivity/topics';
import { localDateTimeToInstant } from '../routines/zoned-time';
import { readAppSettings } from '../settings/service';
import { defineTool, toolFailure, type ToolContext, type ToolHandler } from './tools';

export const FOLLOW_UP_TOOL = 'follow_up';
export const LIST_FOLLOW_UPS_TOOL = 'list_follow_ups';
export const CANCEL_FOLLOW_UP_TOOL = 'cancel_follow_up';

/** Até quando se pode marcar: além disso é melhor uma rotina. */
const MAX_AHEAD_MS = 366 * 86_400_000;
/** Duração de um compromisso contado sem hora de fim. */
const EVENT_DEFAULT_MS = 3_600_000;

const FOLLOW_UP_DESCRIPTION =
  'Passa a cuidar de um assunto do dono do começo ao fim, sem ele pedir: põe o compromisso na agenda e marca as etapas em que VOCÊ volta a falar com ele. Chame na mesma resposta em que ele contar algo com data ou desfecho ' +
  'pela frente e que valha retomar: viagem, consulta, exame, entrevista, reunião importante, conta ou prazo a vencer, festa ou visita à família, ou algo que ele prometeu fazer ou espera de alguém. ' +
  'Vale também quando isso vem dentro de outro pedido. Não chame para o que já aconteceu, comentário sem data nem desfecho, tarefa banal do dia a dia (mesmo com hora; se ele pedir na agenda, use só o conector), nem quando ele pedir só um lembrete ou tarefa com hora (isso é rotina).\n' +
  'event: preencha sempre que houver dia e hora marcados, mesmo sem ele pedir agenda. O servidor confere se já existe e não duplica, então não crie o mesmo compromisso pelo conector. Conta e prazo não levam event.\n' +
  'steps, de 1 a 4. Compromisso marcado para depois de amanhã ou mais longe leva sempre a etapa de preparo, na véspera ou antes (mala e documentos de viagem 2 dias antes; treinar para a entrevista; exames e dúvidas para a consulta; ' +
  'ingresso e trajeto), e a de depois, perguntar como foi, passada a hora provável do fim. No dia, hora de sair ou o que levar, se ajudar. Conta: véspera e dia do vencimento. Promessa ou espera de alguém: uma etapa, perto do prazo.\n' +
  'Um assunto por chamada; se ele mudar ou desmarcar, encerre com cancel_follow_up. Não peça permissão nem liste as etapas na resposta: o dono as vê na tela, com Desfazer.';

const localTime = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/);
const label = z.string().transform(plainTitle).pipe(z.string().min(1).max(FOLLOW_UP_SUBJECT_MAX));
const LOCAL = 'no fuso do dono: AAAA-MM-DDTHH:mm';

/** O que o agente precisa saber da agenda para responder certo. */
const CALENDAR_OFF: Record<Extract<CalendarChoice, { state: 'off' }>['why'], string> = {
  source: 'Não foi para a agenda: a agenda está desligada na proatividade. Se o dono pediu para pôr na agenda, use o conector.',
  rule: 'Não foi para a agenda: o dono quer aprovar cada compromisso. Se ele pediu para pôr na agenda, use o conector.',
  account: 'Não foi para a agenda: nenhum Google Agenda está liberado para você.',
  unavailable: 'Não foi para a agenda: ela não respondeu agora. Diga isso ao dono só se ele pediu a agenda.',
};
const calendarText = ({ calendar }: TopicCard, choice: CalendarChoice | null): string => {
  if (choice === null) return '';
  if (choice.state === 'off') return ` ${CALENDAR_OFF[choice.why]}`;
  if (calendar === 'created') return ' O compromisso está na agenda do dono, posto agora por você: diga isso a ele.';
  return calendar === 'existing' ? ' O compromisso já estava na agenda do dono.' : ` ${CALENDAR_OFF.unavailable}`;
};

export interface FollowUpToolSourceOptions {
  pool: Pool;
  now: () => Date;
  calendar?: TopicCalendar;
}

export class FollowUpToolSource {
  private readonly tools: ToolHandler[];
  private readonly loose: FollowUpService;
  private readonly topics: TopicService;
  private readonly calendar: TopicCalendar | undefined;
  private readonly pool: Pool;

  constructor({ pool, now, calendar }: FollowUpToolSourceOptions) {
    this.pool = pool;
    this.calendar = calendar;
    this.loose = new FollowUpService({ pool, now });
    this.topics = new TopicService({ pool, now, ...(calendar ? { calendar } : {}) });
    this.tools = [this.noteTool(), this.listTool(), this.cancelTool()];
  }

  /** As três ferramentas com a proatividade ligada, geral e deste agente; nenhuma com uma das duas desligada ou sem resposta do dono. */
  async load(botId: string): Promise<ToolHandler[]> {
    return (await readProactivity(this.pool)).enabled === true && (await isProactive(this.pool, botId)) ? this.tools : [];
  }

  private async pendingText({ botId }: ToolContext): Promise<string> {
    const [topics, loose, { timeZone }] = await Promise.all([this.topics.list(botId), this.loose.list(botId), readAppSettings(this.pool)]);
    const when = (at: string) => new Date(at).toLocaleString('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' });
    const lines = [
      ...topics.map((topic) => `- ${topic.id}: ${topic.title}${topic.startsAt ? `, compromisso em ${when(topic.startsAt)}` : ''}. Etapas: ${topic.steps.filter((step) => step.status === 'pending').map((step) => `${step.what} (${when(step.dueAt)})`).join('; ')}`),
      ...loose.map((item) => `- ${item.id}: ${item.subject} (${when(item.dueAt)})`),
    ];
    return lines.length === 0 ? 'Nenhum acompanhamento pendente.' : lines.join('\n');
  }

  private noteTool(): ToolHandler {
    const argsSchema = z.strictObject({
      subject: label,
      event: z.strictObject({ start: localTime, end: localTime.nullish(), account: z.string().trim().min(1).max(80).nullish() }).nullish(), // o Haiku manda nulo no que não sabe
      steps: z.array(z.strictObject({ what: label, at: localTime })).min(1).max(TOPIC_MAX_STEPS),
    });
    return defineTool({
      definition: {
        name: FOLLOW_UP_TOOL,
        description: FOLLOW_UP_DESCRIPTION,
        parameters: {
          type: 'object',
          properties: {
            subject: { type: 'string', maxLength: FOLLOW_UP_SUBJECT_MAX, description: 'Nome curto do assunto, como "Viagem para Londrina". É também o título na agenda.' },
            event: {
              type: 'object',
              description: 'O compromisso, quando tem dia e hora.',
              properties: {
                start: { type: 'string', description: `Começo, ${LOCAL}.` },
                end: { type: 'string', description: 'Fim, só se ele disse.' },
                account: { type: 'string', description: 'Nome da conta, só quando há mais de uma agenda e o dono escolheu.' },
              },
              required: ['start'],
              additionalProperties: false,
            },
            steps: {
              type: 'array',
              minItems: 1,
              maxItems: TOPIC_MAX_STEPS,
              items: {
                type: 'object',
                properties: {
                  what: { type: 'string', maxLength: FOLLOW_UP_SUBJECT_MAX, description: 'O que você faz na hora, como "Preparar a mala" ou "Perguntar como foi".' },
                  at: { type: 'string', description: `Quando, ${LOCAL}.` },
                },
                required: ['what', 'at'],
                additionalProperties: false,
              },
            },
          },
          required: ['subject', 'steps'],
          additionalProperties: false,
        },
      },
      argsSchema,
      label: () => 'Passou a cuidar de um assunto',
      execute: async ({ subject, event, steps }, { botId, conversationId, runId, now, signal }) => {
        const { timeZone } = await readAppSettings(this.pool);
        const future = (at: string, name: string): Date => {
          const instant = new Date(localDateTimeToInstant(at, timeZone));
          const ahead = instant.getTime() - now().getTime();
          if (ahead <= 0) throw toolFailure('VALIDATION_FAILED', `${name} (${at}) já passou. Use só datas e horas futuras, no fuso do dono, e tire a etapa que não cabe mais.`);
          if (ahead > MAX_AHEAD_MS) throw toolFailure('VALIDATION_FAILED', `${name} (${at}) passa de um ano. Não anote.`);
          return instant;
        };
        const planned = steps.map((step) => ({ what: step.what, at: future(step.at, `A etapa "${step.what}"`) }));
        const startsAt = event ? future(event.start, 'O compromisso') : null;
        const end = !event?.end ? null : new Date(localDateTimeToInstant(event.end, timeZone));
        const choice = startsAt && this.calendar ? await this.calendar.choose(botId, event?.account ?? undefined) : null;
        if (choice?.state === 'choose') throw toolFailure('VALIDATION_FAILED', `Há mais de uma agenda: ${choice.labels.join(', ')}. Pergunte ao dono qual usar e chame de novo com event.account.`);
        try {
          const { card, created } = await this.topics.care(
            {
              botId, conversationId, runId, source: 'conversation', title: subject, steps: planned,
              ...(startsAt ? { event: { startsAt, endsAt: end && end > startsAt ? end : new Date(startsAt.getTime() + EVENT_DEFAULT_MS), ...(choice?.state === 'ready' ? { accountId: choice.accountId } : {}) } } : {}),
            },
            signal,
          );
          if (!created) return { result: `Você já cuida de "${card.title}" (id ${card.topicId}). Se algo mudou, encerre com cancel_follow_up e chame de novo.` };
          return { result: `Você está cuidando de "${card.title}" (id ${card.topicId}). O dono já vê as etapas na tela; não as liste.${calendarText(card, choice)}` };
        } catch (error) {
          if (error instanceof DomainError && error.code === 'FOLLOW_UP_LIMIT') throw toolFailure('FOLLOW_UP_LIMIT', `Você já cuida de ${FOLLOW_UP_MAX_PENDING} assuntos. Não anote mais; responda ao dono.`);
          if (error instanceof DomainError && error.code === 'PROACTIVITY_DISABLED') throw toolFailure('PROACTIVITY_DISABLED', 'O dono desligou a proatividade. Não anote; responda ao dono.');
          throw error;
        }
      },
    });
  }

  private listTool(): ToolHandler {
    return defineTool({
      definition: { name: LIST_FOLLOW_UPS_TOOL, description: 'Lista os assuntos que você está cuidando: id, assunto, compromisso e quando você volta a cada um.', parameters: { type: 'object', properties: {}, additionalProperties: false } },
      argsSchema: z.strictObject({}),
      label: () => 'Consultou os acompanhamentos',
      execute: async (_args, context) => ({ result: await this.pendingText(context) }),
    });
  }

  private cancelTool(): ToolHandler {
    return defineTool({
      definition: {
        name: CANCEL_FOLLOW_UP_TOOL,
        description: 'Encerra um assunto que você está cuidando, quando o dono desmarcar, mudar a data (encerre e chame follow_up de novo) ou não quiser mais falar dele. O id vem de follow_up ou de list_follow_ups. Não tira o compromisso da agenda.',
        parameters: { type: 'object', properties: { id: { type: 'string', description: 'Id do assunto.' } }, required: ['id'], additionalProperties: false },
      },
      argsSchema: z.strictObject({ id: z.uuid() }),
      label: () => 'Encerrou um acompanhamento',
      execute: async ({ id }, context) => {
        const topic = (await this.topics.list(context.botId)).find((item) => item.id === id);
        if ((await this.topics.cancelAsBot(context.botId, id)) || (await this.loose.cancelAsBot(context.botId, id)))
          return { result: topic?.startsAt && topic.calendar !== 'none' ? 'Encerrado. O compromisso continua na agenda do dono; diga isso a ele e, se ele quiser, mude pelo conector.' : 'Encerrado.' };
        throw toolFailure('FOLLOW_UP_NOT_FOUND', `Nenhum acompanhamento pendente com esse id. Pendentes:\n${await this.pendingText(context)}`);
      },
    });
  }
}
