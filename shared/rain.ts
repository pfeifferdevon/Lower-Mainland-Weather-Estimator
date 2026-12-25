import type { RainWindow } from "./types.ts";

/**
 * The 50-year record holds full-day rain totals only. Entry i is the full-day total reached as often as
 * i mm between 4 am and 8 pm, measured on four stations with hourly rain (Vancouver Harbour, Pitt Meadows,
 * Agassiz, Delta) over 2014-2025, rounded to 0.5 mm.
 */
const FULL_DAY = [
  0, 2.5, 4, 5.5, 6.5, 8, 9.5, 10.5, 12, 13, 14, 16, 17.5, 18.5, 19.5, 20.5, 22, 23, 24.5, 26, 27.5, 29, 30, 31, 32.5,
  33.5, 35, 36, 37.5, 38.5, 40,
];
export const MAX_RAIN = FULL_DAY.length - 1;

export function fullDayMm(mm: number, window: RainWindow): number {
  return window === "day" ? mm : FULL_DAY[Math.min(MAX_RAIN, Math.max(1, Math.round(mm)))]!;
}
