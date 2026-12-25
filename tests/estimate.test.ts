import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { weather } from "../server/data.ts";
import { WORK_TYPES } from "../shared/defaults.ts";
import { checkRequest, estimate, quantile, RequestError } from "../shared/estimate.ts";
import type { EstimateRequest, Forecast, Rules, Seasonal, WorkType } from "../shared/types.ts";

const seasonal: Seasonal = JSON.parse(readFileSync(new URL("../server/data/cansips.json", import.meta.url), "utf8"));
const table = (name: string) => {
  const [head, ...rows] = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").trim().split("\n");
  const keys = head!.split(",");
  return rows.map((line) => Object.fromEntries(line.split(",").map((cell, i) => [keys[i]!, cell])));
};
const ask = (area: string, workType: WorkType, start: string, change: Partial<Rules> = {}): EstimateRequest => ({
  area, workType, start, weeks: 13, workNeeded: 40, useForecast: true, useSeasonal: true, rules: { ...WORK_TYPES[workType].rules, ...change },
});
const run = (r: EstimateRequest) => estimate(weather.get(r.area)!, r);
const tri = "coquitlam-port-coquitlam-port-moody";

const differs = (pairs: [number | undefined, string | undefined][]) => pairs.some(([a, b]) => !(Math.abs(Number(a) - Number(b)) < 0.001));

describe("default limits match the separate calculation in scripts/check_tables.py", () => {
  it("any start date and length, all areas and work types", () => {
    const rows = table("any_start_date.csv");
    const off = rows.filter((row) => {
      const e = run({ ...ask(row.area!, row.work_type as WorkType, `2027-${row.start_date}`), weeks: Number(row.weeks) });
      return differs([[e.typical, row.typical], [e.cautious, row.cautious], [e.veryCautious, row.very_cautious], [e.good, row.good]]);
    });
    expect(rows).toHaveLength(315 + 270);
    expect(off).toEqual([]);
  });
  it("2026 starts, predicted from earlier years and compared with what happened", () => {
    const rows = table("rolling_2026.csv");
    const off = rows.filter((row) => {
      const e = run(ask(row.area!, "earthworks", row.start!));
      return differs([[65 - e.typical, row.typical_lost], [65 - e.cautious, row.cautious_lost], [e.actual?.lost, row.actual_lost]]);
    });
    expect(rows.length).toBeGreaterThan(60);
    expect(off).toEqual([]);
  });
});

describe("rules", () => {
  const typical = (change: Partial<Rules>) => run(ask(tri, "earthworks", "2027-01-01", change)).typical;
  const { rain, dayAfter } = WORK_TYPES.earthworks.rules;
  it("a higher rain limit never costs days", () => {
    let last = 0;
    for (let mm = 1; mm <= 30; mm++) {
      const now = typical({ rain: { ...rain, mm } });
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });
  it("site types and day-after losses only remove days", () => {
    expect(typical({ site: "low" })).toBeLessThan(typical({}));
    expect(typical({})).toBeLessThan(typical({ dayAfter: { ...dayAfter, on: false } }));
    expect(typical({ site: "low", lowSiteDays: 2 })).toBeLessThan(typical({ site: "low" }));
  });
  it("ticking a rule that never applies changes nothing, in every area", () => {
    for (const id of weather.keys()) {
      const off = run(ask(id, "earthworks", "2026-12-25"));
      expect(run(ask(id, "earthworks", "2026-12-25", { heat: { on: true, high: 32 } }))).toEqual(off);
      expect(run(ask(id, "earthworks", "2027-07-01", { frost: { on: true, low: -10 } })).typical).toBe(run(ask(id, "earthworks", "2027-07-01")).typical);
    }
  });
  it("a lower heat limit takes days away in summer", () => {
    const summer = (high: number) => run(ask(tri, "earthworks", "2027-06-15", { heat: { on: true, high } })).typical;
    expect(summer(26)).toBeLessThan(summer(32));
  });
  it("counts 65, 78 and 91 working days for 5, 6 and 7 day weeks from any weekday", () => {
    for (const start of ["2027-01-01", "2027-01-03", "2028-02-29"])
      expect(([5, 6, 7] as const).map((workWeek) => run(ask(tri, "earthworks", start, { workWeek })).workingDays)).toEqual([65, 78, 91]);
  });
  it("covers the chosen number of weeks, and a year never reaches past the start date", () => {
    for (const weeks of [1, 4, 26, 52]) {
      const e = run({ ...ask(tri, "earthworks", "2026-12-25"), weeks });
      expect([e.workingDays, e.byWeek.length]).toEqual([weeks * 5, weeks]);
      expect(e.seasons.every((s) => s.year < 2026)).toBe(true);
    }
    expect(run({ ...ask(tri, "earthworks", "2026-12-25"), weeks: 52 }).end).toBe("2027-12-23");
  });
  it("season losses, week averages and reasons agree", () => {
    const e = run(ask("delta", "concrete", "2027-03-01"));
    for (const s of e.seasons) expect(s.workable + s.lostBy.rain + s.lostBy.cold + s.lostBy.heat).toBeCloseTo(65);
    const mean = e.seasons.reduce((t, s) => t + s.workable, 0) / e.seasons.length;
    expect(e.byWeek.reduce((a, b) => a + b, 0)).toBeCloseTo(mean, 0);
  });
});

describe("forecast", () => {
  const start = "2026-12-25"; // a Friday
  /** Ten days from the start date in every member: rain by day, and mild unless told otherwise. */
  const made = (rain: number[][], high = 9, from = start, to = "2027-01-03"): Forecast => ({
    from, to, areas: { [tri]: { rain, high: rain.map((m) => m.map(() => high)), low: rain.map((m) => m.map(() => 4)) } },
  });
  const all = (mm: number) => Array.from({ length: 21 }, () => Array<number>(10).fill(mm));
  const w = weather.get(tri)!;
  const base = ask(tri, "earthworks", start);

  it("a certain forecast decides its own days", () => {
    const twoWeeks = { ...base, weeks: 2 };
    const wet = estimate(w, twoWeeks, { forecast: made(all(50)) });
    const dry = estimate(w, twoWeeks, { forecast: made(all(0)) });
    // Six of the ten forecast days are weekdays (Dec 25, 28 to 31 and Jan 1), out of ten in two weeks.
    expect(wet.forecast!.days.map((d) => d.workable)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(wet.forecast!.days.map((d) => d.date)).toEqual(["2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(wet.good).toBeLessThanOrEqual(4);
    // The day before the forecast starts still comes from each past season.
    expect(dry.forecast!.days.slice(1).every((d) => d.workable === 1)).toBe(true);
    expect(dry.veryCautious).toBeGreaterThanOrEqual(5);
    expect(dry.history).toEqual(wet.history);
  });
  it("rain on the last forecast day carries over to the next working day", () => {
    const rain = all(0).map((m) => m.map((mm, d) => (d === 9 ? 50 : mm))); // Sunday Jan 3
    const next = (f: Forecast) => estimate(w, { ...base, weeks: 2, rules: { ...base.rules, rain: { ...base.rules.rain, on: false }, dayAfter: { on: true, mm: 20, stops: true } } }, { forecast: f }).byWeek[1]!;
    expect(next(made(all(0))) - next(made(rain))).toBeGreaterThan(0.5);
  });
  it("cold comes from the forecast too", () => {
    const paving = { ...ask(tri, "paving", start), weeks: 1 };
    expect(estimate(w, paving, { forecast: made(all(0), 3) }).typical).toBe(0);
    expect(estimate(w, paving, { forecast: made(all(0), 9) }).typical).toBeGreaterThanOrEqual(4);
  });
  it("a forecast that is off, for other dates or for another area changes nothing", () => {
    const plain = estimate(w, base);
    expect(estimate(w, { ...base, useForecast: false }, { forecast: made(all(50)) })).toEqual(plain);
    expect(estimate(w, base, { forecast: made(all(50), 9, "2026-12-01", "2026-12-10") })).toEqual(plain);
    expect(estimate(w, base, { forecast: { ...made(all(50)), areas: {} } })).toEqual(plain);
    expect(plain.forecast).toBeNull();
  });
  it("replacing the forecast days with a past season's own weather gives that season's count", () => {
    // 2020-12-25 was a Friday too, so weekdays line up.
    const from = (Date.UTC(2020, 11, 25) - Date.UTC(1976, 0, 1)) / 86_400_000;
    const cut = (c: Float64Array) => [Array.from(c.slice(from, from + 10))];
    const f: Forecast = { from: start, to: "2027-01-03", areas: { [tri]: { rain: cut(w.rain), high: cut(w.high), low: cut(w.low) } } };
    const ten = (e: ReturnType<typeof estimate>) => e.forecast!.days.slice(1).map((d) => (d.workable === 1 ? "w" : d.workable === 0.5 ? "a" : "r")).join("");
    const e = estimate(w, base, { forecast: f });
    expect(ten(e)).toBe(e.seasons.find((s) => s.year === 2020)!.days.slice(1, 6));
  });
  it("starts part way through or before the forecast", () => {
    expect(estimate(w, { ...base, start: "2026-12-31" }, { forecast: made(all(50)) }).forecast!.days.map((d) => d.date)).toEqual(["2026-12-31", "2027-01-01"]);
    const early = estimate(w, { ...base, start: "2026-12-14" }, { forecast: made(all(50)) });
    expect(early.forecast!.days).toHaveLength(6);
    expect([early.workingDays, early.byWeek[0]! > 1, early.byWeek[2]]).toEqual([65, true, 0]);
  });
});

describe("seasonal forecast", () => {
  const w = weather.get(tri)!;
  /** The real file with one made-up issue: rain and temperature this many standard deviations from normal in every month. */
  const made = (issue: string, rainZ: number, tempZ: number): Seasonal => {
    const at = (rows: number[][], z: number) =>
      rows[0]!.map((_, k) => {
        const v = rows.map((r) => r[k]!);
        const mean = v.reduce((a, b) => a + b) / v.length;
        return mean + z * Math.sqrt(v.reduce((t, x) => t + (x - mean) ** 2, 0) / (v.length - 1));
      });
    const n = seasonal.normals[issue.slice(5)]!;
    return { ...seasonal, issues: { [issue]: { rain: at(n.rain, rainZ), temp: at(n.temp, tempZ) } } };
  };

  it("2026 month starts match the separate calculation in scripts/check_cansips.py", () => {
    const rows = table("cansips_2026.csv");
    const off = rows.filter((row) => {
      const e = estimate(weather.get(row.area!)!, ask(row.area!, row.work_type as WorkType, row.start!), { seasonal });
      return Math.abs(e.typical - Number(row.typical)) > 0.03 || Math.abs(e.cautious - Number(row.cautious)) > 0.03;
    });
    expect(rows.length).toBeGreaterThan(300);
    expect(off).toEqual([]);
  });
  it("wet outlooks take days away and dry ones add them, for every type of work", () => {
    for (const type of ["earthworks", "paving", "concrete"] as const) {
      const r = ask(tri, type, "2027-03-01");
      const [wet, normal, dry] = [2, 0, -2].map((z) => estimate(w, r, { seasonal: made("2027-03", z, 0) }));
      expect(wet!.typical).toBeLessThan(normal!.typical);
      expect(dry!.typical).toBeGreaterThan(normal!.typical);
      expect(normal!.typical).toBeCloseTo(normal!.history.typical);
      expect(wet!.seasonal!.days).toBeLessThan(0);
    }
    const paving = ask(tri, "paving", "2027-03-01");
    expect(estimate(w, paving, { seasonal: made("2027-03", 0, 2) }).typical).toBeGreaterThan(estimate(w, paving).typical);
  });
  it("rain counts for half once the month is 10 days old", () => {
    const moved = (start: string) => estimate(w, { ...ask(tri, "earthworks", start), weeks: 4 }, { seasonal: made("2027-03", -1, 0) }).seasonal!;
    expect(moved("2027-03-01").from).toBe("2027-03-01");
    const share = (start: string) => {
      const e = moved(start);
      const past = run({ ...ask(tri, "earthworks", start), weeks: 4 }).seasons.map((s) => s.workable);
      const mean = past.reduce((a, b) => a + b) / past.length;
      return e.days / Math.sqrt(past.reduce((t, x) => t + (x - mean) ** 2, 0) / (past.length - 1)) / -e.rainZ;
    };
    expect(share("2027-03-20") / share("2027-03-01")).toBeCloseTo(0.5, 1);
  });
  it("starts where the 10-day forecast ends, and losses, weeks and totals still agree", () => {
    const rain = Array.from({ length: 21 }, () => Array<number>(10).fill(0));
    const forecast: Forecast = { from: "2026-12-25", to: "2027-01-03", areas: { [tri]: { rain, high: rain, low: rain } } };
    for (const [z, weeks] of [[-3, 13], [3, 13], [3, 52]] as const) {
      const r = { ...ask(tri, "earthworks", "2026-12-25"), weeks };
      const e = estimate(w, r, { forecast, seasonal: made("2026-12", z, 0) });
      const plain = estimate(w, r, { forecast });
      expect([e.seasonal!.from, e.seasonal!.to]).toEqual(["2027-01-04", weeks === 13 ? "2027-03-25" : "2027-03-31"]);
      expect(e.forecast).toEqual(plain.forecast);
      const total = (x: typeof e) => x.byWeek.reduce((a, b) => a + b, 0);
      expect(total(e) - total(plain)).toBeCloseTo(e.seasonal!.days);
      const lost = (x: typeof e) => x.lostBy.rain + x.lostBy.cold + x.lostBy.heat;
      expect(lost(plain) - lost(e)).toBeCloseTo(e.seasonal!.days);
      expect(z < 0 ? e.finish.typical! <= plain.finish.typical! : e.finish.typical! >= plain.finish.typical!).toBe(true);
    }
  });
  it("changes nothing when it is off or does not reach the dates", () => {
    const r = ask(tri, "paving", "2026-12-25");
    expect(estimate(w, { ...r, useSeasonal: false }, { seasonal })).toEqual(estimate(w, r));
    for (const start of ["2027-04-01", "2024-06-30", "2020-01-01"]) {
      const far = ask(tri, "paving", start);
      expect(estimate(w, far, { seasonal: { ...seasonal, issues: Object.fromEntries(Object.entries(seasonal.issues).filter(([k]) => k <= "2026-12")) } })).toEqual(estimate(w, far));
    }
  });
  it("never counts more days than there are", () => {
    const dry = estimate(w, ask(tri, "earthworks", "2027-07-01"), { seasonal: made("2027-07", -40, 0) });
    expect([dry.typical, dry.good]).toEqual([65, 65]);
    expect(estimate(w, ask(tri, "earthworks", "2027-07-01"), { seasonal: made("2027-07", 60, 0) }).good).toBeGreaterThanOrEqual(0);
  });
});

describe("finish date", () => {
  it("falls on a working day, later when cautious, and is null past three months", () => {
    const e = run(ask(tri, "earthworks", "2027-01-01"));
    expect(new Date(`${e.finish.typical}T00:00Z`).getUTCDay() % 6).not.toBe(0);
    expect(e.finish.cautious! >= e.finish.typical!).toBe(true);
    expect(run({ ...ask(tri, "earthworks", "2027-01-01"), workNeeded: 65 }).finish.cautious).toBeNull();
  });
});

describe("requests", () => {
  const good = ask(tri, "earthworks", "2027-01-01");
  it("passes a good one and rejects bad ones", () => {
    expect(checkRequest(JSON.parse(JSON.stringify(good)))).toEqual(good);
    for (const bad of [null, {}, { ...good, start: "2027-02-30" }, { ...good, workType: "roofing" }, { ...good, weeks: 0 }, { ...good, weeks: 2.5 }, { ...good, weeks: 53 }, { ...good, rules: { ...good.rules, rain: { on: true, mm: 999, window: "work" } } }])
      expect(() => checkRequest(bad)).toThrow(RequestError);
    expect(() => run({ ...good, start: "1980-01-01" })).toThrow(RequestError);
  });
  it("quantile matches numpy's weibull method", () => {
    expect(quantile([1, 2, 3, 4], 0.2)).toBe(1);
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5);
  });
});
