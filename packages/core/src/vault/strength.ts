// Medidor de força das senhas do cofre: fonte única da nota (0 a 4) e do rótulo que a tela mostra.
//
// Usa o zxcvbn-ts com os dicionários comuns e os de português do Brasil, carregados uma vez por processo na primeira medição (os dicionários pesam alguns
// MB e não precisam existir num processo que nunca mede). Nota 0 e 1 é Fraca, 2 é Razoável, 3 e 4 é Forte (regras dos selos no plano do cofre).
//
// `userInputs` entra como dicionário extra (nome do item, endereço, usuário): uma senha que repete esses dados perde força, como o zxcvbn recomenda.
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as ptBr from '@zxcvbn-ts/language-pt-br';

export type StrengthLabel = 'weak' | 'fair' | 'strong';

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: StrengthLabel;
}

let factory: ZxcvbnFactory | undefined;

function estimator(): ZxcvbnFactory {
  factory ??= new ZxcvbnFactory({
    translations: ptBr.translations,
    graphs: common.adjacencyGraphs,
    dictionary: { ...common.dictionary, ...ptBr.dictionary },
  });
  return factory;
}

export function labelForScore(score: number): StrengthLabel {
  if (score >= 3) return 'strong';
  return score === 2 ? 'fair' : 'weak';
}

/** Mede uma senha. Determinística para a mesma senha e as mesmas entradas extras. */
export function measurePassword(password: string, userInputs: string[] = []): PasswordStrength {
  const score = estimator().check(password, userInputs).score as PasswordStrength['score'];
  return { score, label: labelForScore(score) };
}
