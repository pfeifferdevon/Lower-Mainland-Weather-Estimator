import type { RainWindow } from "./types.ts";

/**
 * The 50-year record holds full-day rain totals only. Entry i is the full-day total reached as often as
 * i mm between 5 am and 5 pm, measured on four stations with hourly rain (Vancouver Harbour, Pitt Meadows,
 * Agassiz, Delta) over 2014-2025, rounded to 0.5 mm.
 */
const FULL_DAY = [
  0, 3.5, 5.5, 7, 9, 10.5, 12, 13.5, 15.5, 17, 18.5, 20, 21.5, 22.5, 24, 25.5, 27, 29, 30.5, 32, 34, 35.5, 37, 38, 40,
  40.5, 41.5, 43, 45, 46.5, 47.5,
];
export const MAX_RAIN = FULL_DAY.length - 1;

export function fullDayMm(mm: number, window: RainWindow): number {
  return window === "day" ? mm : FULL_DAY[Math.min(MAX_RAIN, Math.max(1, Math.round(mm)))]!;
}
