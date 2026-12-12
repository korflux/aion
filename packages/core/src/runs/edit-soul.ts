// Ferramenta interna "editar a Alma" (SOUL-01, plano "agentes com perfil" passo 2): o agente ajusta o próprio texto de quem ele é, o objetivo do trabalho e como
// o dono quer que ele trabalhe. Substitui `update_objective` (o objetivo virou parte da Alma na migration 0056). Interna e isenta de aprovação, como
// `edit_memory` (SEC-03): toda mudança tem versão e Desfazer pelo cartão.
//
// Escopo: escreve SOMENTE na Alma do agente que a chamou. O id vem do contexto da execução e o schema estrito recusa qualquer outro argumento.
//
// Aprendizado automático (A2): com `app_settings.soul_autolearn` ligado, a mudança é aplicada e vira o cartão "Alma atualizada" com Desfazer; desligado, vira
// proposta no cartão e só vale quando o dono aplica (`MemoryService.editSoulAsBot`). O resultado diz ao agente qual dos dois aconteceu.
//
// A descrição abaixo é a CASA ÚNICA da regra de quando a Alma muda e do que não entra nela (o que é fato do dono vai para a memória). Texto novo aqui muda o
// pedido ao modelo e é medido no `aion-bench` (CTX-01).
import { SOUL_MAX_CHARS, SOUL_WARN_CHARS, memoryContentInputSchema } from '@aion/shared';
import { z } from 'zod';
import { MemoryService } from '../memory/service';
import { defineTool, toolFailure, type ToolOutcome } from './tools';

export const EDIT_SOUL_TOOL = 'edit_soul';

const limitText = SOUL_MAX_CHARS.toLocaleString('pt-BR');

/**
 * O que fazer depois de gravar (lição do `update_objective`, phase 15 A16): sem esta frase o modelo tratava a mudança de direção como tarefa para fazer já e
 * seguia chamando ferramentas. A Alma orienta as próximas execuções; o que o dono pediu para agora continua valendo.
 */
const NEXT_STEP = 'A Alma orienta as próximas execuções; mudá-la não é uma tarefa para fazer agora. Confirme ao dono em uma frase e só faça já o que a mensagem dele também pediu para agora.';

export const editSoulTool = defineTool({
  definition: {
    name: EDIT_SOUL_TOOL,
    description:
      'Edita a SUA Alma: quem você é para o dono, o objetivo do seu trabalho e como ele quer que você trabalhe (seção "Alma do agente"; se não aparece, ' +
      'está vazia). Chame quando o dono disser em que você vai ajudar, mudar a direção contínua do seu trabalho, ou corrigir seu jeito de trabalhar ' +
      'de um modo que vale para as próximas vezes (tom, formato, prioridades, o que evitar). Não grave aqui fatos e dados do dono (use edit_memory), ' +
      'pedidos pontuais, segredos, nem o que você consegue fazer ou quais ferramentas tem. Leia a Alma exibida para não repetir. Só diga que mudou ' +
      `depois de a ferramenta confirmar. Limite de ${limitText} caracteres. "append" entra no fim, em nova linha; "replace" troca a Alma inteira ` +
      '(use para reorganizar ou encurtar, mantendo o que o dono definiu).',
    parameters: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['append', 'replace'], description: 'append acrescenta ao fim; replace troca a Alma inteira.' },
        content: { type: 'string', description: 'Texto (Markdown) a acrescentar ou a nova Alma inteira.' },
      },
      required: ['operation', 'content'],
      additionalProperties: false,
    },
  },
  argsSchema: z.strictObject({ operation: z.enum(['append', 'replace']), content: memoryContentInputSchema.min(1) }),
  label: ({ operation }) => (operation === 'append' ? 'Ajustou a Alma' : 'Reescreveu a Alma'),

  async execute({ operation, content }, { pool, botId, conversationId, runId }): Promise<ToolOutcome> {
    const result = await new MemoryService({ pool }).editSoulAsBot(botId, { operation, content }, { conversationId, runId });
    if (result.status === 'too_large') {
      throw toolFailure(
        'SOUL_TOO_LARGE',
        `A edição deixaria a Alma com ${result.size.toLocaleString('pt-BR')} caracteres, acima do limite de ${limitText}. ` +
          'Nada foi alterado. Reorganize: use "replace" com um texto mais curto que mantenha o que o dono definiu.',
      );
    }
    const usage = `Tamanho: ${result.size.toLocaleString('pt-BR')} de ${limitText} caracteres.`;
    if (result.status === 'repeated') return { result: `Essa mudança já foi registrada nesta execução; nada foi repetido. ${usage}` };
    if (result.status === 'unchanged') return { result: `A Alma já era exatamente esse texto; nada foi alterado. ${usage}` };
    if (result.status === 'proposed') {
      return { result: `Proposta registrada: o dono decide se aplica (o aprendizado automático está desligado), e a Alma ainda não mudou. ${usage} ${NEXT_STEP}` };
    }
    const nearLimit = result.size > SOUL_WARN_CHARS ? ' A Alma está perto do limite: na próxima edição, resuma e reorganize.' : '';
    return { result: `Alma atualizada (versão ${result.version}); o dono pode desfazer pelo cartão. ${usage}${nearLimit} ${NEXT_STEP}` };
  },
});
