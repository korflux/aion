// Conferência de vazamento pela API de senhas do Have I Been Pwned (plano do cofre, "Vazamento"), só ao salvar ou trocar a senha (V6).
//
// k-anonimato: só os 5 primeiros caracteres do SHA-1 saem do servidor (`GET {base}/range/{prefixo}`); o resto é comparado aqui. `Add-Padding: true` faz a
// resposta vir completada com entradas falsas de contagem 0, para o tamanho dela não revelar o prefixo. Nenhum dado do dono vai no User-Agent.
// Falha (rede, prazo de 3 s, status diferente de 200, corpo fora do formato) devolve `null`, "não conferido": não impede salvar e não gera selo.
import { createHash } from 'node:crypto';
import { upstreamGetText, type FetchLike } from '../credentials/upstream-http';

export interface BreachChecker {
  /** Quantas vezes a senha aparece em vazamentos, `0` se nenhuma, `null` se não deu para conferir. */
  count(password: string): Promise<number | null>;
}

export interface HibpOptions {
  baseUrl: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

/** Uma resposta com preenchimento tem algumas centenas de linhas de ~40 bytes; o teto folgado barra um corpo anômalo. */
const MAX_BYTES = 256 * 1024;

export function createHibpClient({ baseUrl, fetchImpl = fetch, timeoutMs = 3_000 }: HibpOptions): BreachChecker {
  return {
    async count(password) {
      const hash = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
      const prefix = hash.slice(0, 5);
      const suffix = hash.slice(5);
      try {
        const response = await upstreamGetText({ url: `${baseUrl}/range/${prefix}`, headers: { 'add-padding': 'true', 'user-agent': 'Aion' }, timeoutMs, maxBytes: MAX_BYTES, fetchImpl });
        if (response.status !== 200) return null;
        let found = 0;
        for (const line of response.text.split(/\r?\n/)) {
          if (line.trim() === '') continue;
          const match = /^([0-9A-F]{35}):(\d+)$/.exec(line.trim());
          if (!match) return null;
          if (match[1] === suffix) found = Number(match[2]);
        }
        return found;
      } catch {
        return null;
      }
    },
  };
}
