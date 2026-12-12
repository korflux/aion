// Cartão antigo "Objetivo atualizado". O objetivo do bot virou parte da Alma (plano "agentes com perfil", migration 0056) e o cartão deixou de ser criado,
// mas os já gravados continuam no histórico da conversa: o esquema fica para lê-los, e a tela os mostra como linha sem ação.
import { z } from 'zod';

export const objectiveCardSchema = z.object({ type: z.literal('objective_updated'), version: z.number().int().positive(), previousVersion: z.number().int().nonnegative(),
  content: z.string(), status: z.enum(['applied', 'undone']), undoneVersion: z.number().int().positive().optional() });
export type ObjectiveCard = z.infer<typeof objectiveCardSchema>;
