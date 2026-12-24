// Ferramentas de acompanhamento (P3): `follow_up` anota quando o agente volta a um assunto que o dono contou, `list_follow_ups` lê os pendentes e `cancel_follow_up`
// tira um. Internas e isentas de aprovação (SEC-03): só marcam uma conversa futura, que aparece na tela com Desfazer.
//
// Só entram no registry com a proatividade ligada (`FollowUpToolSource.load`, uma leitura por execução); o serviço confere a chave de novo ao gravar.
// A descrição de `follow_up` é a CASA ÚNICA da regra do que vale acompanhar. Texto novo aqui é medido no `aion-bench` (CTX-01).
import { FOLLOW_UP_MAX_PENDING, FOLLOW_UP_SUBJECT_MAX } from '@aion/shared';
import { z } from 'zod';
import type { Pool } from '../db/pool';
import { DomainError } from '../errors';
import { FollowUpService } from '../proactivity/followups';
import { readProactivity } from '../proactivity/service';
import { localDateTimeToInstant } from '../routines/zoned-time';
import { readAppSettings } from '../settings/service';
import { defineTool, toolFailure, type ToolContext, type ToolHandler } from './tools';

export const FOLLOW_UP_TOOL = 'follow_up';
export const LIST_FOLLOW_UPS_TOOL = 'list_follow_ups';
export const CANCEL_FOLLOW_UP_TOOL = 'cancel_follow_up';

/** Até quando se pode marcar: além disso é melhor uma rotina. */
const MAX_AHEAD_MS = 366 * 86_400_000;

const FOLLOW_UP_DESCRIPTION =
  'Anota quando VOCÊ volta por conta própria a um assunto que o dono contou, sem ele pedir. Chame na mesma resposta em que ele contar algo com data ou desfecho ' +
  'pela frente e que valha retomar: consulta, exame, viagem, entrevista, reunião importante, festa ou visita à família ("como foi?", depois da hora provável do fim), ou algo que ele prometeu ' +
  'fazer ou espera de alguém (perto do prazo). Vale também quando isso vem dentro de outro pedido: se ele mandar pôr a consulta ou a viagem na agenda, faça o pedido e anote aqui também. Não chame para o que já aconteceu, comentário sem data nem desfecho, compromisso banal do dia a dia, nem quando ele ' +
  'pedir um lembrete ou tarefa com hora (isso é rotina). Não é lembrete: não prometa avisar. Um por assunto; se ele mudar ou desmarcar, cancele com cancel_follow_up. ' +
  'Não peça permissão e não explique: o dono vê a anotação na tela com Desfazer. Responda à mensagem dele normalmente.';

const localTime = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/);

export class FollowUpToolSource {
  private readonly tools: ToolHandler[];
  private readonly service: FollowUpService;
  private readonly pool: Pool;

  constructor({ pool, now }: { pool: Pool; now: () => Date }) {
    this.pool = pool;
    this.service = new FollowUpService({ pool, now });
    this.tools = [this.noteTool(), this.listTool(), this.cancelTool()];
  }

  /** As três ferramentas com a proatividade ligada; nenhuma com ela desligada ou sem resposta. */
  async load(): Promise<ToolHandler[]> {
    return (await readProactivity(this.pool)).enabled === true ? this.tools : [];
  }

  private async pendingText({ botId }: ToolContext): Promise<string> {
    const [items, { timeZone }] = await Promise.all([this.service.list(botId), readAppSettings(this.pool)]);
    if (items.length === 0) return 'Nenhum acompanhamento pendente.';
    return items.map((item) => `- ${item.id}: ${item.subject} (${new Date(item.dueAt).toLocaleString('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })})`).join('\n');
  }

  private noteTool(): ToolHandler {
    const argsSchema = z.strictObject({ subject: z.string().trim().min(1).max(FOLLOW_UP_SUBJECT_MAX), at: localTime });
    return defineTool({
      definition: {
        name: FOLLOW_UP_TOOL,
        description: FOLLOW_UP_DESCRIPTION,
        parameters: {
          type: 'object',
          properties: {
            subject: { type: 'string', maxLength: FOLLOW_UP_SUBJECT_MAX, description: 'Rótulo curto do assunto, como "Depois da consulta" ou "Proposta para a Ana".' },
            at: { type: 'string', description: 'Quando voltar ao assunto, no fuso do dono: AAAA-MM-DDTHH:mm.' },
          },
          required: ['subject', 'at'],
          additionalProperties: false,
        },
      },
      argsSchema,
      label: () => 'Anotou um acompanhamento',
      execute: async ({ subject, at }, { botId, conversationId, runId, now }) => {
        const { timeZone } = await readAppSettings(this.pool);
        const dueAt = new Date(localDateTimeToInstant(at, timeZone));
        const ahead = dueAt.getTime() - now().getTime();
        if (ahead <= 0) throw toolFailure('VALIDATION_FAILED', 'Esse horário já passou. Use uma data e hora futuras, no fuso do dono.');
        if (ahead > MAX_AHEAD_MS) throw toolFailure('VALIDATION_FAILED', 'Esse horário passa de um ano. Não anote.');
        try {
          const { followUp, created } = await this.service.note({ botId, conversationId, runId, subject, dueAt });
          return { result: created ? `Anotado (id ${followUp.id}). O dono já vê a anotação na tela; não a comente nem prometa avisar.` : `Já estava anotado (id ${followUp.id}).` };
        } catch (error) {
          if (error instanceof DomainError && error.code === 'FOLLOW_UP_LIMIT') throw toolFailure('FOLLOW_UP_LIMIT', `Você já tem ${FOLLOW_UP_MAX_PENDING} acompanhamentos pendentes. Não anote mais; responda ao dono.`);
          if (error instanceof DomainError && error.code === 'PROACTIVITY_DISABLED') throw toolFailure('PROACTIVITY_DISABLED', 'O dono desligou a proatividade. Não anote; responda ao dono.');
          throw error;
        }
      },
    });
  }

  private listTool(): ToolHandler {
    return defineTool({
      definition: { name: LIST_FOLLOW_UPS_TOOL, description: 'Lista os seus acompanhamentos pendentes: id, assunto e quando você volta a cada um.', parameters: { type: 'object', properties: {}, additionalProperties: false } },
      argsSchema: z.strictObject({}),
      label: () => 'Consultou os acompanhamentos',
      execute: async (_args, context) => ({ result: await this.pendingText(context) }),
    });
  }

  private cancelTool(): ToolHandler {
    return defineTool({
      definition: {
        name: CANCEL_FOLLOW_UP_TOOL,
        description: 'Cancela um acompanhamento seu, quando o dono desmarcar, mudar a data (cancele e anote de novo) ou não quiser mais falar do assunto. O id vem de follow_up ou de list_follow_ups.',
        parameters: { type: 'object', properties: { id: { type: 'string', description: 'Id do acompanhamento.' } }, required: ['id'], additionalProperties: false },
      },
      argsSchema: z.strictObject({ id: z.uuid() }),
      label: () => 'Cancelou um acompanhamento',
      execute: async ({ id }, context) => {
        if (await this.service.cancelAsBot(context.botId, id)) return { result: 'Acompanhamento cancelado.' };
        throw toolFailure('FOLLOW_UP_NOT_FOUND', `Nenhum acompanhamento pendente com esse id. Pendentes:\n${await this.pendingText(context)}`);
      },
    });
  }
}
