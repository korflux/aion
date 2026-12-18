// Detector de "isto parece uma senha" do campo de mensagem (V11 do plano do cofre). Puro e sem rede: o composer o chama a cada mudança do texto.
//
// Regra: alguma palavra (separada por espaço) com 8 a 64 caracteres, com letra minúscula, número e (símbolo ou letra maiúscula fora da primeira letra), que não seja
// endereço (`://`, `www.`), e-mail, caminho ou trecho de código entre crases. Valores como "R$1.500,00", datas, horários, palavras comuns e nome com ano colado
// ("Brasil2026", "Windows11") não disparam. Pontuação de fim de frase colada (ponto, vírgula, exclamação no fim) não conta como parte da senha.
//
// ponytail: heurística por palavra, sem dicionário; um identificador de código fora de crases ("useState2") e nome de produto como "iPhone15pro" ainda disparam. Trocar pelo medidor do servidor se os
// falsos avisos incomodarem.
const MIN = 8;
const MAX = 64;

/** A palavra que parece senha, ou `null`. */
export function passwordLike(text: string): string | null {
  const withoutCode = text.replace(/`[^`]*`/g, ' ');
  for (const raw of withoutCode.split(/\s+/)) {
    const word = raw.replace(/^["'(\[]+/, '').replace(/[.,;:)\]"']+$/, '');
    if (word.length < MIN || word.length > MAX) continue;
    if (/:\/\/|^www\./i.test(word) || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(word) || /^[~./\\]/.test(word)) continue;
    const lower = /\p{Ll}/u.test(word);
    const upper = /\p{Lu}/u.test(word.slice(1));
    const digit = /\d/.test(word);
    const symbol = /[^\p{L}\d]/u.test(word);
    if (lower && digit && (upper || symbol)) return word;
  }
  return null;
}
