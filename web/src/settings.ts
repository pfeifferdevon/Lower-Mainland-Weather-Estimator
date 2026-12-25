import { SITE_TYPES, WORK_TYPES } from "../../shared/defaults.ts";
import { checkRequest, DEFAULT_WEEKS } from "../../shared/estimate.ts";
import type { EstimateRequest, Rules, WorkType } from "../../shared/types.ts";
import { today } from "./format.ts";

type JobRules = Pick<Rules, "site" | "lowSiteDays" | "workWeek">;
export interface Settings {
  area: string;
  workType: WorkType;
  start: string;
  weeks: number;
  workNeeded: number;
  useForecast: boolean;
  useSeasonal: boolean;
  /** Limits are kept per work type, so switching back and forth loses nothing. */
  limits: Record<WorkType, Rules>;
  /** Facts about the job, shared by all work types. */
  job: JobRules;
}

const KEY = "workable-days-5";
/** Where earlier versions kept their settings, newest first. */
const OLD_KEYS = ["workable-days-4", "workable-days-3", "workable-days-2", "workable-days"];
const types = Object.keys(WORK_TYPES) as WorkType[];

const fresh = (): Settings => ({
  area: "coquitlam-port-coquitlam-port-moody",
  workType: "earthworks",
  start: today(),
  weeks: DEFAULT_WEEKS,
  workNeeded: 40,
  useForecast: true,
  useSeasonal: true,
  limits: { earthworks: WORK_TYPES.earthworks.rules, paving: WORK_TYPES.paving.rules, concrete: WORK_TYPES.concrete.rules },
  job: { site: "standard", lowSiteDays: 1, workWeek: 5 },
});

export const toRequest = (s: Settings, type = s.workType): EstimateRequest => ({
  area: s.area,
  workType: type,
  start: s.start,
  weeks: s.weeks,
  workNeeded: Math.min(s.workNeeded, s.weeks * s.job.workWeek),
  useForecast: s.useForecast,
  useSeasonal: s.useSeasonal,
  rules: { ...s.limits[type], ...s.job },
});

/** Brings settings from earlier versions up to date with rules that were since removed or given new defaults. */
function update(s: Settings) {
  for (const t of types) {
    const r = s.limits[t] as Rules & { wind?: unknown; dayAfter: { lossPct?: number } };
    const now = WORK_TYPES[t].rules;
    if (r.wind) {
      // Only the first version had wind; it also started with the freezing-high rule on and snow at 1 cm.
      delete r.wind;
      if (!r.cold.below && r.cold.high === 0) r.cold.on = false;
      if (r.snow.cm === 1) r.snow.cm = now.snow.cm;
    }
    delete r.dayAfter.lossPct;
    // Snow used to start ticked for paving and concrete.
    r.snow.on = now.snow.on;
    r.dayAfter.stops = now.dayAfter.stops;
    r.lowSiteDays = now.lowSiteDays;
  }
  const { paving } = s.limits;
  const now = WORK_TYPES.paving.rules;
  if (paving.rain.mm === 1) paving.rain.mm = now.rain.mm;
  if (!paving.dayAfter.on) paving.dayAfter = { ...now.dayAfter };
  if (paving.snow.cm === 3) paving.snow.cm = now.snow.cm;
  // Two days was the old default.
  if (s.job.lowSiteDays === 2) s.job.lowSiteDays = 1;
}

export function load(): Settings {
  const start = fresh();
  try {
    const current = localStorage.getItem(KEY);
    const saved = current ?? OLD_KEYS.map((k) => localStorage.getItem(k)).find((v) => v) ?? "";
    const { savedOn, ...s } = JSON.parse(saved) as Settings & { savedOn: string };
    if (!current) update(s);
    // Steep slope was once a site type.
    if (!(s.job.site in SITE_TYPES)) s.job.site = "standard";
    // Dates chosen on an earlier day are out of date, so a new day opens on the next three months.
    if (savedOn !== today()) s.start = start.start;
    if (savedOn !== today() || !s.weeks) s.weeks = start.weeks;
    // The forecast choices were added later.
    s.useForecast ??= true;
    s.useSeasonal ??= true;
    for (const t of types) checkRequest(toRequest(s, t));
    return s;
  } catch {
    return start;
  }
}
export function save(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, savedOn: today() }));
  } catch {
    // Private windows can refuse storage; the app works without it.
  }
}
export const isDefault = (s: Settings) => JSON.stringify(s.limits[s.workType]) === JSON.stringify(WORK_TYPES[s.workType].rules);
