// O horário de silêncio do dono (P6), função pura usada pela decisão de falar e pela hora das etapas.
import type { ProactivitySettings } from '@aion/shared';
import { localPartsOf } from '../routines/zoned-time';

/** A hora local está no silêncio? O intervalo pode atravessar a meia-noite; o fim não entra. */
export function inQuietHours({ quietFrom, quietTo }: Pick<ProactivitySettings, 'quietFrom' | 'quietTo'>, at: Date, timeZone: string): boolean {
  const { hour, minute } = localPartsOf(at.getTime(), timeZone);
  const clock = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return quietFrom < quietTo ? clock >= quietFrom && clock < quietTo : clock >= quietFrom || clock < quietTo;
}
