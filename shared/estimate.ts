import { isIsoDate, sameDayIn, toDay, toIso, weekday } from "./dates.ts";
import { fullDayMm } from "./rain.ts";
import { seasonalShift, seasonalSignal } from "./seasonal.ts";
import type { Area, AreaIndex, DayCodes, Estimate, EstimateRequest, Forecast, ForecastDay, ForecastDays, Reason, Rules, Season, Seasonal, SeasonalSignal, Summary } from "./types.ts";

export const DEFAULT_WEEKS = 13;
const SEASONS = 30;
const MIN_SEASONS = 15;
/** A past season counts only if at least this share of its working days has a record. */
const MIN_COVERAGE = 0.8;

/** Daily columns for one area; NaN marks a missing reading. */
export interface Weather {
  area: Area;
  firstDay: number;
  /** Last day of complete records; windows ending later are unfinished. */
  lastDay: number;
  rain: Float64Array;
  high: Float64Array;
  low: Float64Array;
  snow: Float64Array;
}

/** How one possible run of the chosen dates went. */
type Outcome = Pick<Season, "workable" | "lost" | "lostBy" | "days"> & {
  /** Workable days added by the seasonal forecast (negative when taken away); they are part of `workable`. */
  added?: number;
};

export class RequestError extends Error {}

export function parseWeather(csv: string, area: Area, index: AreaIndex): Weather {
  const lines = csv.trim().split("\n");
  if (lines[0]?.trim() !== "rain_mm,high_c,low_c,snow_cm") throw new Error(`Unexpected columns for ${area.id}`);
  const n = lines.length - 1;
  const cols = Array.from({ length: 4 }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    const cells = lines[i + 1]!.trim().split(",");
    for (let c = 0; c < 4; c++) cols[c]![i] = cells[c] ? Number(cells[c]) : NaN;
  }
  const [rain, high, low, snow] = cols as [Float64Array, Float64Array, Float64Array, Float64Array];
  return { area, firstDay: toDay(index.firstDay), lastDay: toDay(index.completeThrough), rain, high, low, snow };
}

/**
 * What the rules say about day i. Only rain decides whether a day has a record: if it depended on which rules
 * are on, ticking a rule would swap seasons in and out and move the count by itself. Comparisons with NaN are
 * false, so any other missing reading never stops work.
 */
function dayCode(w: Weather, i: number, r: Rules, rainMm: number): string {
  const rain = w.rain[i] ?? NaN;
  const before = w.rain[i - 1] ?? NaN;
  const high = w.high[i] ?? NaN;
  const low = w.low[i] ?? NaN;
  if (Number.isNaN(rain) || Number.isNaN(before)) return "x";
  if (r.rain.on && rain >= rainMm) return "r";
  const wetBefore = r.dayAfter.on && before > r.dayAfter.mm;
  if (wetBefore && r.dayAfter.stops) return "p";
  if (r.site === "low") for (let k = 1; k <= r.lowSiteDays; k++) if ((w.rain[i - k] ?? NaN) >= 25) return "s";
  if (r.cold.on && (r.cold.below ? high < r.cold.high : high <= r.cold.high)) return "c";
  if (r.frost.on && low < r.frost.low) return "f";
  if (r.snow.on && (w.snow[i] ?? NaN) >= r.snow.cm) return "n";
  if (r.heat.on && high >= r.heat.high) return "h";
  if (wetBefore) return "a";
  return "w";
}

const REASON: Record<string, Reason> = { r: "rain", s: "rain", a: "rain", p: "rain", c: "cold", f: "cold", n: "cold", h: "heat" };

/** Unless the prior day's rain stops work outright, crews work about half of these days, so each counts as half a day lost. */
const DAY_AFTER_LOSS = 0.5;

function lossOf(code: string): number {
  return code === "w" || code === "x" ? 0 : code === "a" ? DAY_AFTER_LOSS : 1;
}

const noLoss = (): Record<Reason, number> => ({ rain: 0, cold: 0, heat: 0 });

/** Counts a run of day codes; null when too few of the days have a record. */
function tally(days: DayCodes): Outcome | null {
  const lostBy = noLoss();
  let known = 0;
  for (const code of days) {
    if (code !== "x") known++;
    const reason = REASON[code];
    if (reason) lostBy[reason] += lossOf(code);
  }
  if (known < MIN_COVERAGE * days.length) return null;
  // Days without a record are assumed to go like the rest of that season.
  const scale = days.length / known;
  for (const k of Object.keys(lostBy) as Reason[]) lostBy[k] *= scale;
  const lost = lostBy.rain + lostBy.cold + lostBy.heat;
  return { workable: days.length - lost, lost, lostBy, days };
}

function replay(w: Weather, startDay: number, year: number, req: EstimateRequest): Season | null {
  const { rules } = req;
  const first = startDay - w.firstDay;
  const length = req.weeks * 7;
  if (first < 0 || startDay + length - 1 > w.lastDay) return null;
  const rainMm = fullDayMm(rules.rain.mm, rules.rain.window);
  let days: DayCodes = "";
  const rain: (number | null)[] = [];
  const high: (number | null)[] = [];
  for (let k = 0; k < length; k++) {
    if (weekday(startDay + k) >= rules.workWeek) continue;
    const i = first + k;
    days += dayCode(w, i, rules, rainMm);
    rain.push(Number.isNaN(w.rain[i]!) ? null : w.rain[i]!);
    high.push(Number.isNaN(w.high[i]!) ? null : w.high[i]!);
  }
  const counts = tally(days);
  return counts && { year, ...counts, rain, high };
}

/** Days before a date that can still affect it (the longest is a low-lying site's shutdown). */
const LOOK_BACK = 5;

/** The part of the forecast that falls inside the requested dates, as day offsets from the start. */
function overlap(req: EstimateRequest, forecast: Forecast | null) {
  if (!forecast || !req.useForecast) return null;
  const shift = toDay(forecast.from) - toDay(req.start);
  const from = Math.max(0, shift);
  const to = Math.min(req.weeks * 7 - 1, toDay(forecast.to) - toDay(req.start));
  return from <= to ? { shift, from, to } : null;
}

/**
 * Every forecast member followed by every past season: the forecast supplies the days it covers and the season
 * supplies the rest. Snow depth is not in the forecast, so that always comes from the season.
 */
function joinForecast(w: Weather, req: EstimateRequest, seasons: Season[], f: ForecastDays, span: { shift: number; from: number; to: number }): Outcome[] {
  const { rules } = req;
  const { shift, from, to } = span;
  const rainMm = fullDayMm(rules.rain.mm, rules.rain.window);
  const start = toDay(req.start);
  // Weekends fall where they will this time, not where they fell in each past year, to line up with the forecast days.
  const work: number[] = [];
  for (let k = 0; k < req.weeks * 7; k++) if (weekday(start + k) < rules.workWeek) work.push(k);
  // Forecast rain can also stop work on the first days after it.
  const before = work.filter((k) => k < from);
  const changed = work.filter((k) => k >= from && k <= to + LOOK_BACK);
  const after = work.filter((k) => k > to + LOOK_BACK);
  const outcomes: Outcome[] = [];
  for (const s of seasons) {
    const first = sameDayIn(s.year, req.start) - w.firstDay;
    const codes = (days: number[]) => days.map((k) => dayCode(w, first + k, rules, rainMm)).join("");
    const head = codes(before);
    const tail = codes(after);
    const base = first + from - LOOK_BACK;
    const cut = (column: Float64Array) => column.slice(Math.max(0, base), first + to + LOOK_BACK + 1);
    const near: Weather = { ...w, rain: cut(w.rain), high: cut(w.high), low: cut(w.low), snow: cut(w.snow) };
    const at = first - Math.max(0, base);
    for (let m = 0; m < f.rain.length; m++) {
      for (let k = from; k <= to; k++) {
        near.rain[at + k] = f.rain[m]![k - shift]!;
        near.high[at + k] = f.high[m]![k - shift]!;
        near.low[at + k] = f.low[m]![k - shift]!;
      }
      const outcome = tally(head + changed.map((k) => dayCode(near, at + k, rules, rainMm)).join("") + tail);
      if (outcome) outcomes.push(outcome);
    }
  }
  return outcomes;
}

/** Weibull quantile, the one the project's tests used: with 30 seasons, p = 0.2 falls near the 6th value. */
export function quantile(values: number[], p: number): number {
  const v = [...values].sort((a, b) => a - b);
  const pos = Math.min(v.length - 1, Math.max(0, (v.length + 1) * p - 1));
  const lo = Math.floor(pos);
  const a = v[lo]!;
  const b = v[Math.ceil(pos)]!;
  return a === b ? a : a + (b - a) * (pos - lo);
}

function pastSeasons(w: Weather, req: EstimateRequest): Season[] {
  const startYear = Number(req.start.slice(0, 4));
  const seasons: Season[] = [];
  // Only earlier years, so a start date in the past is estimated the way it would have been at the time.
  for (let y = Math.min(startYear - 1, 2100); y >= 1976 && seasons.length < SEASONS; y--) {
    const s = replay(w, sameDayIn(y, req.start), y, req);
    if (s) seasons.push(s);
  }
  if (seasons.length < MIN_SEASONS) throw new RequestError("There are too few past seasons before that date. Pick a later start.");
  return seasons.reverse();
}

function summarise(seasons: Outcome[]): Summary {
  const workable = seasons.map((s) => s.workable);
  return {
    workingDays: seasons[0]!.days.length,
    typical: quantile(workable, 0.5),
    cautious: quantile(workable, 0.2),
    veryCautious: quantile(workable, 0.1),
    good: quantile(workable, 0.9),
  };
}

/** Which working day (1-based) the needed work is done on, or Infinity if not within the window. */
function doneOn(s: Outcome, needed: number, far: SeasonalSpan | null): number {
  const usual = (s.workable - (s.added ?? 0)) / s.days.length;
  const extra = far && s.added ? s.added / (far.end - far.begin) : 0;
  let done = 0;
  for (let i = 0; i < s.days.length; i++) {
    done += s.days[i] === "x" ? usual : 1 - lossOf(s.days[i]!);
    if (far && i >= far.begin && i < far.end) done += extra;
    if (done >= needed - 1e-9) return i + 1;
  }
  return Infinity;
}

/** Workable days in part of a season, with days that have no record taken to go like the others. */
function workableIn(days: DayCodes): number {
  let known = 0;
  let kept = 0;
  for (const code of days) {
    if (code === "x") continue;
    known++;
    kept += 1 - lossOf(code);
  }
  return known ? (kept / known) * days.length : days.length;
}

interface SeasonalSpan {
  signal: SeasonalSignal;
  /** First working day covered, and the one after the last, counted from the start. */
  begin: number;
  end: number;
}

/** Moves every outcome by the same number of days, within the part the seasonal forecast covers. */
function applySeasonal(outcomes: Outcome[], seasons: Season[], shift: number, { begin, end }: SeasonalSpan): Outcome[] {
  const part = (o: Outcome) => workableIn(o.days.slice(begin, end));
  const counts = seasons.map(part);
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  const spread = Math.sqrt(counts.reduce((t, c) => t + (c - mean) ** 2, 0) / (counts.length - 1));
  return outcomes.map((o) => {
    const now = part(o);
    const added = Math.min(end - begin, Math.max(0, now + shift * spread)) - now;
    const lost = Math.max(0, o.lost - added);
    const { rain, cold, heat } = o.lostBy;
    const scale = o.lost ? lost / o.lost : 0;
    const lostBy = o.lost ? { rain: rain * scale, cold: cold * scale, heat: heat * scale } : { rain: lost, cold: 0, heat: 0 };
    return { days: o.days, workable: o.days.length - lost, lost, lostBy, added };
  });
}

/** Environment Canada's forecasts, where they are available. */
export interface Outlook {
  forecast?: Forecast | null;
  seasonal?: Seasonal | null;
}

/**
 * The past seasons, and the outcomes to count. Those start as the past seasons. The 10-day forecast replaces the days
 * it covers, and the seasonal forecast then moves the count for the months after that.
 */
function play(w: Weather, req: EstimateRequest, { forecast = null, seasonal = null }: Outlook) {
  const seasons = pastSeasons(w, req);
  const days = forecast?.areas[w.area.id];
  const span = days ? overlap(req, forecast) : null;
  const joined = days && span ? joinForecast(w, req, seasons, days, span) : [];
  const near = joined.length ? { days: days!, span: span! } : null;
  let outcomes: Outcome[] = near ? joined : seasons;

  let far: SeasonalSpan | null = null;
  if (seasonal && req.useSeasonal) {
    const start = toDay(req.start);
    const first = near ? start + near.span.to + 1 : start;
    const last = start + req.weeks * 7 - 1;
    const signal = first <= last ? seasonalSignal(seasonal, start, first, last) : null;
    if (signal) {
      const workingDays = (until: number) => {
        let n = 0;
        for (let d = start; d < until; d++) if (weekday(d) < req.rules.workWeek) n++;
        return n;
      };
      const begin = workingDays(first);
      const end = workingDays(toDay(signal.to) + 1);
      if (end > begin) {
        far = { signal, begin, end };
        outcomes = applySeasonal(outcomes, seasons, seasonalShift(seasonal, signal, req.workType), far);
      }
    }
  }
  return { seasons, outcomes, near, far };
}

export function summary(w: Weather, req: EstimateRequest, outlook: Outlook = {}): Summary {
  return summarise(play(w, req, outlook).outcomes);
}

export function estimate(w: Weather, req: EstimateRequest, outlook: Outlook = {}): Estimate {
  const { seasons, outcomes, near, far } = play(w, req, outlook);
  const meanAdded = far ? outcomes.reduce((t, o) => t + o.added!, 0) / outcomes.length : 0;
  /** Share of the seasonal forecast's change that falls on working days i up to j. */
  const farShare = (i: number, j: number) => (far ? Math.max(0, Math.min(j, far.end) - Math.max(i, far.begin)) / (far.end - far.begin) : 0);
  const start = toDay(req.start);
  const workDates: number[] = [];
  for (let k = 0; k < req.weeks * 7; k++) if (weekday(start + k) < req.rules.workWeek) workDates.push(start + k);
  const done = outcomes.map((s) => doneOn(s, req.workNeeded, far));
  const finishAt = (p: number) => {
    const n = quantile(done, p);
    return Number.isFinite(n) ? toIso(workDates[Math.ceil(n) - 1]!) : null;
  };
  // The nth working day of each season falls in the same week of the window, whatever weekday it starts on.
  const perWeek = req.rules.workWeek;
  const byWeek = Array.from({ length: req.weeks }, (_, week) => {
    let kept = 0;
    let known = 0;
    for (const s of outcomes)
      for (const code of s.days.slice(week * perWeek, (week + 1) * perWeek)) {
        if (code === "x") continue;
        known++;
        kept += 1 - lossOf(code);
      }
    const added = meanAdded * farShare(week * perWeek, (week + 1) * perWeek);
    return known ? Math.min(perWeek, Math.max(0, (kept / known) * perWeek + added)) : 0;
  });
  const mean = (r: Reason) => outcomes.reduce((t, s) => t + s.lostBy[r], 0) / outcomes.length;
  const middle = (column: number[][], k: number) => quantile(column.map((member) => member[k]!), 0.5);
  const forecastDays: ForecastDay[] = [];
  if (near)
    workDates.forEach((date, i) => {
      const k = date - start;
      if (k < near.span.from || k > near.span.to) return;
      const known = outcomes.filter((o) => o.days[i] !== "x");
      forecastDays.push({
        date: toIso(date),
        workable: known.reduce((t, o) => t + 1 - lossOf(o.days[i]!), 0) / Math.max(1, known.length),
        rain: middle(near.days.rain, k - near.span.shift),
        high: middle(near.days.high, k - near.span.shift),
      });
    });
  return {
    ...summarise(outcomes),
    start: req.start,
    end: toIso(start + req.weeks * 7 - 1),
    seasons,
    history: summarise(seasons),
    forecast: near && forecastDays.length ? { from: toIso(start + near.span.from), to: toIso(start + near.span.to), days: forecastDays } : null,
    seasonal: far && { ...far.signal, days: meanAdded },
    byWeek,
    lostBy: { rain: mean("rain"), cold: mean("cold"), heat: mean("heat") },
    finish: { typical: finishAt(0.5), cautious: finishAt(0.8) },
    actual: replay(w, start, Number(req.start.slice(0, 4)), req),
  };
}

/** Limits each number may take, shared by the sliders and the server's checks. */
export const LIMITS = {
  rain: [1, 30],
  dayAfter: [1, 60],
  cold: [-10, 15],
  frost: [-10, 10],
  snow: [1, 20],
  heat: [22, 40],
  lowSiteDays: [0, 5],
  /** A year at most, so every past season ends before the start date. */
  weeks: [1, 52],
  workNeeded: [1, 364],
} as const;

/** Checks an untrusted request body and returns it typed. */
export function checkRequest(body: unknown): EstimateRequest {
  const fail = (what: string): never => {
    throw new RequestError(`Invalid ${what}.`);
  };
  const obj = (v: unknown, what: string) => (v && typeof v === "object" ? (v as Record<string, unknown>) : fail(what));
  const num = (v: unknown, key: keyof typeof LIMITS) => {
    const [lo, hi] = LIMITS[key];
    return typeof v === "number" && v >= lo && v <= hi ? v : fail(key);
  };
  const bool = (v: unknown, what: string) => (typeof v === "boolean" ? v : fail(what));
  const pick = <T>(v: unknown, options: readonly T[], what: string): T => (options.includes(v as T) ? (v as T) : fail(what));

  const b = obj(body, "request");
  const r = obj(b.rules, "rules");
  const rule = (name: string) => obj(r[name], name);
  const [rain, after, cold, frost, snow, heat] = ["rain", "dayAfter", "cold", "frost", "snow", "heat"].map(rule) as [
    Record<string, unknown>, Record<string, unknown>, Record<string, unknown>,
    Record<string, unknown>, Record<string, unknown>, Record<string, unknown>,
  ];
  const weeks = num(b.weeks ?? DEFAULT_WEEKS, "weeks");
  if (!Number.isInteger(weeks)) return fail("weeks");
  if (!isIsoDate(b.start) || b.start > "2099-12-31") return fail("start date");
  return {
    area: typeof b.area === "string" ? b.area : fail("area"),
    workType: pick(b.workType, ["earthworks", "paving", "concrete"] as const, "work type"),
    start: b.start,
    weeks,
    workNeeded: num(b.workNeeded, "workNeeded"),
    useForecast: bool(b.useForecast ?? true, "useForecast"),
    useSeasonal: bool(b.useSeasonal ?? true, "useSeasonal"),
    rules: {
      rain: { on: bool(rain.on, "rain"), mm: num(rain.mm, "rain"), window: pick(rain.window, ["work", "day"] as const, "rain window") },
      dayAfter: { on: bool(after.on, "dayAfter"), mm: num(after.mm, "dayAfter"), stops: bool(after.stops, "dayAfter") },
      cold: { on: bool(cold.on, "cold"), high: num(cold.high, "cold"), below: bool(cold.below, "cold") },
      frost: { on: bool(frost.on, "frost"), low: num(frost.low, "frost") },
      snow: { on: bool(snow.on, "snow"), cm: num(snow.cm, "snow") },
      heat: { on: bool(heat.on, "heat"), high: num(heat.high, "heat") },
      site: pick(r.site, ["standard", "low"] as const, "site type"),
      lowSiteDays: num(r.lowSiteDays, "lowSiteDays"),
      workWeek: pick(r.workWeek, [5, 6, 7] as const, "work week"),
    },
  };
}
