// Gerador de senhas do cofre (V10), no servidor: aleatória, frase ou só números, com `crypto.randomInt` (sem viés de módulo).
//
// Aleatória: garante ao menos um caractere de cada conjunto ligado e o mínimo de números, completa com o alfabeto inteiro e embaralha (Fisher-Yates);
// "começar com letra" troca o primeiro por uma letra já sorteada. "Evitar parecidos" tira l, 1, I, O, 0 e o (e o | dos símbolos).
// Frase: palavras da lista de dados da EFF (7.776 palavras, cerca de 12,9 bits cada), já presente no pacote do medidor, separadas por hífen.
//
// Também confere se uma senha cabe numa regra do site (`fitsSiteRule`), usado no aceite automático (V8): a senha que segue a regra e tem o tamanho máximo que
// ela permite é aceita sem pedir nada ao dono, porque o site não deixa fazer melhor.
import { randomInt } from 'node:crypto';
import type { VaultGenerate, VaultSiteRule } from '@aion/shared';
import { dictionary } from '@zxcvbn-ts/language-common';
import { DomainError } from '../errors';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const SIMILAR = new Set(['l', '1', 'I', 'O', '0', 'o', '|']);
const WORDS = dictionary['diceware-common'];

const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)]!;
const invalid = (reason: string) => new DomainError('VALIDATION_FAILED', { fields: [{ field: 'length', reason }] });

export function generatePassword(options: VaultGenerate): string {
  if (options.mode === 'passphrase') {
    if (options.length < 3 || options.length > 12) throw invalid('A frase tem de 3 a 12 palavras.');
    return Array.from({ length: options.length }, () => WORDS[randomInt(WORDS.length)]!).join('-');
  }
  if (options.mode === 'digits') {
    if (options.length < 4 || options.length > 32) throw invalid('Só números tem de 4 a 32 dígitos.');
    return Array.from({ length: options.length }, () => pick(DIGITS)).join('');
  }
  if (options.length < 8) throw invalid('A senha aleatória tem ao menos 8 caracteres.');
  const strip = (alphabet: string) => (options.avoidSimilar ? [...alphabet].filter((char) => !SIMILAR.has(char)).join('') : alphabet);
  const symbols = strip([...new Set(options.symbols)].join(''));
  const sets = [
    options.sets.upper ? strip(UPPER) : '',
    options.sets.lower ? strip(LOWER) : '',
    options.sets.digits ? strip(DIGITS) : '',
    options.sets.symbols ? symbols : '',
  ].filter((set) => set.length > 0);
  if (sets.length === 0) throw invalid('Ligue ao menos um conjunto de caracteres.');
  if (options.minDigits > 0 && !options.sets.digits) throw invalid('O mínimo de números exige o conjunto de números.');
  const digits = strip(DIGITS);
  const required = [...sets.map(pick), ...Array.from({ length: Math.max(0, options.minDigits - (options.sets.digits ? 1 : 0)) }, () => pick(digits))];
  if (required.length > options.length) throw invalid('O tamanho não comporta os conjuntos e o mínimo de números.');
  const all = sets.join('');
  const chars = [...required, ...Array.from({ length: options.length - required.length }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  if (options.startWithLetter) {
    const letter = chars.findIndex((char) => /[A-Za-z]/.test(char));
    if (letter < 0) throw invalid('Começar com letra exige maiúsculas ou minúsculas.');
    [chars[0], chars[letter]] = [chars[letter]!, chars[0]!];
  }
  return chars.join('');
}

/** A senha usa só o que a regra aceita e tem o tamanho máximo dela (condição do aceite automático, V8). */
export function fitsSiteRuleAtMax(password: string, rule: VaultSiteRule): boolean {
  const allowed = new Set([...(rule.sets.upper ? UPPER : ''), ...(rule.sets.lower ? LOWER : ''), ...(rule.sets.digits ? DIGITS : ''), ...(rule.sets.symbols ? rule.symbols : '')]);
  const chars = [...password];
  return chars.length === rule.maxLength && chars.every((char) => allowed.has(char));
}
