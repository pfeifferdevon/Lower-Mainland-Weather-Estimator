import { toDay, toIso } from "./dates.ts";
import type { Seasonal, SeasonalSignal, WorkType } from "./types.ts";

/** Months used from each issue, counting the month it is named for. */
const LEADS = 4;
const NORMAL_YEARS = 30;

const monthStart = (day: number, add = 0) => {
  const d = new Date(day * 86_400_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1) / 86_400_000;
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/**
 * What the seasonal forecast says about the days from `first` to `last`: how far its rain and temperature sit from
 * the forecasts issued in the same month in 1991-2020, in standard deviations. A start date in the past gets the
 * issue of that month, so it is estimated as it would have been then. Null when no issue covers the dates.
 */
export function seasonalSignal(s: Seasonal, start: number, first: number, last: number): SeasonalSignal | null {
  const startMonth = toIso(start).slice(0, 7);
  const issue = Object.keys(s.issues).filter((k) => k <= startMonth).sort().at(-1);
  if (!issue) return null;
  const issued = toDay(`${issue}-01`);
  const to = Math.min(last, monthStart(issued, LEADS) - 1);
  if (first > to) return null;
  // Each forecast month counts by how many of the days fall in it.
  const share = Array.from({ length: LEADS }, (_, k) => {
    const from = Math.max(first, monthStart(issued, k));
    return Math.max(0, Math.min(to, monthStart(issued, k + 1) - 1) - from + 1) / (to - first + 1);
  });
  const over = (months: number[]) => months.reduce((t, v, k) => t + v * share[k]!, 0);
  const normals = s.normals[issue.slice(5)]!;
  const compare = (k: "rain" | "temp") => {
    const past = normals[k].map(over);
    const usual = mean(past);
    const spread = Math.sqrt(past.reduce((t, v) => t + (v - usual) ** 2, 0) / (NORMAL_YEARS - 1));
    const value = over(s.issues[issue]![k]);
    return { value, usual, z: (value - usual) / spread };
  };
  const rain = compare("rain");
  const temp = compare("temp");
  return {
    issue, from: toIso(first), to: toIso(to),
    rainPct: (100 * rain.value) / rain.usual,
    warmer: temp.value - temp.usual,
    rainZ: rain.z,
    tempZ: temp.z,
  };
}

/**
 * How far to move the estimate, in units of the usual spread between seasons. Much of the skill in the rain forecast
 * is in its first two weeks, so in tests it was worth half as much for dates starting 10 or more days into the month.
 */
export function seasonalShift(s: Seasonal, signal: SeasonalSignal, type: WorkType): number {
  const { rain, temp } = s.coefficients[type];
  const age = toDay(signal.from) - toDay(`${signal.issue}-01`);
  return rain * (1 - Math.min(age, 10) / 20) * signal.rainZ + temp * signal.tempZ;
}
