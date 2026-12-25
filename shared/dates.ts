/** Calendar dates as whole UTC days, so time zones and clock changes never shift them. */
const DAY = 86_400_000;

export const toDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY;
export const toIso = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);
/** 0 = Monday ... 6 = Sunday */
export const weekday = (day: number): number => (((day + 3) % 7) + 7) % 7;

export function isIsoDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toDay(s)) && toIso(toDay(s)) === s;
}
/** The same calendar day in another year; 29 February becomes the 28th. */
export function sameDayIn(year: number, iso: string): number {
  const md = iso.slice(5) === "02-29" ? "02-28" : iso.slice(5);
  return toDay(`${year}-${md}`);
}
