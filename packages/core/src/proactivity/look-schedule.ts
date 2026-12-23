// Horários das olhadas (P4 e P5 de `docs/plano-proatividade.md`). Funções PURAS e sem estado: o sorteio sai de um hash do agente e do dia, então todo worker chega aos
// mesmos horários, um reinício não os muda e nada precisa ser gravado.
//
// O dia acordado (fora do silêncio) é dividido em partes iguais, uma por olhada, e cada uma cai num ponto sorteado da sua parte, sempre deixando o intervalo mínimo até
// a seguinte. Se o silêncio é longo demais para a quantidade do nível, há menos olhadas, nunca olhadas mais juntas.
import { createHash } from 'node:crypto';
import { PROACTIVITY_DECISIONS_PER_DAY, type ProactivitySettings } from '@aion/shared';
import { localPartsOf, zonedTimeToInstant, type LocalDate } from '../routines/zoned-time';

/** Por quanto tempo depois do horário sorteado a olhada ainda vale (o dono estava na conversa, o worker reiniciou). Passou, a próxima cobre a novidade. */
export const LOOK_WINDOW_MS = 30 * 60_000;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const minimumGapMs = (level: number): number => (level >= 9 ? 60 : 90) * MINUTE_MS;

/** Fração de 0 (inclusive) a 1 (exclusive), sempre a mesma para a mesma semente. */
const draw = (seed: string): number => createHash('sha256').update(seed).digest().readUInt32BE(0) / 2 ** 32;
const dayNumber = ({ year, month, day }: LocalDate): number => Date.UTC(year, month - 1, day) / DAY_MS;
const shifted = (date: LocalDate, days: number): LocalDate => {
  const at = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
};

type Schedule = Pick<ProactivitySettings, 'level' | 'quietFrom' | 'quietTo'>;

/** Os horários do período acordado que começa no dia `date`, em ordem. */
export function lookTimes(botId: string, date: LocalDate, { level, quietFrom, quietTo }: Schedule, timeZone: string): number[] {
  const instant = (day: LocalDate, clock: string) => zonedTimeToInstant(day, Number(clock.slice(0, 2)), Number(clock.slice(3)), timeZone);
  const start = instant(date, quietTo);
  const end = instant(quietFrom > quietTo ? date : shifted(date, 1), quietFrom);
  const gap = minimumGapMs(level);
  // A metade das decisões do dia é a quantidade de olhadas por agente (P4).
  const count = Math.min(PROACTIVITY_DECISIONS_PER_DAY[level]! / 2, Math.floor((end - start) / gap));
  const part = (end - start) / count;
  return Array.from({ length: Math.max(0, count) }, (_, index) => Math.floor(start + index * part + draw(`${botId}:${dayNumber(date)}:${index}`) * (part - gap)));
}

export interface DueLook {
  at: number;
  /** A olhada livre do dia (P5): uma só, somando os agentes, em rodízio. */
  free: boolean;
}

/** A olhada do agente que vale agora, ou nulo. `botIds` são todos os agentes que olham: é a lista do rodízio da olhada livre. */
export function dueLook(botId: string, botIds: readonly string[], now: Date, schedule: Schedule, timeZone: string): DueLook | null {
  const today = localPartsOf(now.getTime(), timeZone);
  // O período de ontem ainda pode estar aberto quando o silêncio começa depois da meia-noite.
  for (const date of [today, shifted(today, -1)]) {
    const times = lookTimes(botId, date, schedule, timeZone);
    const index = times.findLastIndex((at) => at <= now.getTime() && now.getTime() - at < LOOK_WINDOW_MS);
    if (index === -1) continue;
    const chosen = [...botIds].sort()[dayNumber(date) % botIds.length];
    return { at: times[index]!, free: chosen === botId && index === Math.floor(draw(`livre:${dayNumber(date)}`) * times.length) };
  }
  return null;
}
