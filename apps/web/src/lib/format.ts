// Formatação de datas para a interface, em PT-BR, e a dobra de texto das buscas (`foldText`). Funções puras (o relógio entra por parâmetro) para
// serem testáveis e para o SSR e o cliente concordarem quando o mesmo `now` é usado.

const relative = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto', style: 'short' });

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "agora", "há 5 min", "há 2 h", "ontem"... a partir de uma data ISO e do instante de referência. */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const diff = new Date(iso).getTime() - now.getTime();
  const abs = Math.abs(diff);
  if (abs < 45_000) return 'agora';
  for (const [unit, size] of STEPS) {
    if (abs >= size || unit === 'minute') return relative.format(Math.round(diff / size), unit);
  }
  return 'agora';
}

/** Fuso do navegador (o do dono neste momento), ou `null` se o navegador não informa. */
export function browserTimeZone(): string | null {
  return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
}

/**
 * Data e hora de um instante num fuso IANA, em PT-BR com o dia da semana ("seg., 05/10/2026, 07:00"). É o formato da prévia das
 * rotinas e dos cartões: o horário aparece no fuso da rotina, não no do navegador. Fuso desconhecido cai no fuso do navegador.
 */
export function formatDateTimeInZone(iso: string, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat('pt-BR', options).format(new Date(iso));
  }
}

/** Só hora e minuto de um instante num fuso ("07:00"). */
export function formatTimeInZone(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  }
}

/** `AAAA-MM-DD` do instante no fuso (a data de calendário dele, não a do UTC). */
export function dayKeyInZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/**
 * Próxima execução de uma rotina em poucas palavras ("hoje 07:00", "amanhã 07:00", "05/10 07:00"), no fuso da rotina. O relógio entra
 * por parâmetro (função pura).
 */
export function formatNextRun(iso: string, timeZone: string, now: Date = new Date()): string {
  const target = new Date(iso);
  let zone = timeZone;
  try {
    dayKeyInZone(target, zone);
  } catch {
    zone = browserTimeZone() ?? 'UTC';
  }
  const time = formatTimeInZone(iso, zone);
  const targetDay = dayKeyInZone(target, zone);
  const today = dayKeyInZone(now, zone);
  const tomorrow = dayKeyInZone(new Date(now.getTime() + 86_400_000), zone);
  if (targetDay === today) return `hoje ${time}`;
  if (targetDay === tomorrow) return `amanhã ${time}`;
  const [, month, day] = targetDay.split('-');
  return `${day}/${month} ${time}`;
}

/** O dia por extenso curto ("Quarta, 30/12"), no fuso dado. */
export function formatDayInZone(iso: string, timeZone: string): string {
  const target = new Date(iso);
  const weekday = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'long' }).format(target).replace('-feira', '');
  const [, month, day] = dayKeyInZone(target, timeZone).split('-');
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${day}/${month}`;
}

/** O dia de um instante passado para o separador da conversa ("Hoje", "Ontem", "Quarta, 30/12"), no fuso dado. */
export function formatPastDayInZone(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = dayKeyInZone(new Date(iso), timeZone);
  if (day === dayKeyInZone(now, timeZone)) return 'Hoje';
  return day === dayKeyInZone(new Date(now.getTime() - 86_400_000), timeZone) ? 'Ontem' : formatDayInZone(iso, timeZone);
}

/** Instante passado em poucas palavras ("Hoje, 14:20", "Ontem, 09:40", "05/10, 07:00"), no fuso dado. */
export function formatPastInZone(iso: string, timeZone: string, now: Date = new Date()): string {
  const target = new Date(iso);
  const day = dayKeyInZone(target, timeZone);
  const [, month, date] = day.split('-');
  const name = day === dayKeyInZone(now, timeZone) ? 'Hoje' : day === dayKeyInZone(new Date(now.getTime() - 86_400_000), timeZone) ? 'Ontem' : `${date}/${month}`;
  return `${name}, ${formatTimeInZone(iso, timeZone)}`;
}

/** Deslocamento do fuso em minutos num instante (`GMT-03:00` → -180), lido do próprio `Intl`. */
function offsetMinutesInZone(date: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

/**
 * O instante (ISO em UTC) da meia-noite de hoje no fuso: o começo do feed "Hoje" do perfil (A8). O deslocamento é conferido na própria meia-noite, então o dia em
 * que o horário de verão muda também começa certo. Fuso inválido cai no do navegador.
 */
export function startOfDayInZone(now: Date, timeZone: string): string {
  let zone = timeZone;
  try {
    dayKeyInZone(now, zone);
  } catch {
    zone = browserTimeZone() ?? 'UTC';
  }
  const [year, month, day] = dayKeyInZone(now, zone).split('-').map(Number) as [number, number, number];
  const midnightUtc = Date.UTC(year, month - 1, day);
  const guess = midnightUtc - offsetMinutesInZone(new Date(midnightUtc), zone) * 60_000;
  return new Date(midnightUtc - offsetMinutesInZone(new Date(guess), zone) * 60_000).toISOString();
}

/** Texto sem acentos e em minúsculas, para as buscas ignorarem maiúsculas e acentuação ("e-mail" acha "E-MAIL", "iris" acha "Íris"). */
export const foldText = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
