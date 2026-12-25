import type { Rules, SiteType, WorkType } from "./types.ts";

const base: Rules = {
  rain: { on: true, mm: 10, window: "work" },
  dayAfter: { on: false, mm: 20, stops: false },
  cold: { on: false, high: 0, below: false },
  frost: { on: false, low: 0 },
  snow: { on: false, cm: 3 },
  heat: { on: false, high: 32 },
  site: "standard",
  lowSiteDays: 1,
  workWeek: 5,
};

export const WORK_TYPES: Record<WorkType, { label: string; note?: string; rules: Rules }> = {
  earthworks: {
    label: "Pipe and earthworks",
    rules: { ...base, dayAfter: { on: true, mm: 20, stops: false } },
  },
  paving: {
    label: "Asphalt paving",
    rules: {
      ...base,
      rain: { on: true, mm: 2, window: "day" },
      dayAfter: { on: true, mm: 5, stops: true },
      cold: { on: true, high: 7, below: true },
      frost: { on: true, low: 0 },
      snow: { on: false, cm: 1 },
    },
  },
  concrete: {
    label: "Concrete",
    note: "The rain and heat limits for concrete are estimates, not taken from a spec.",
    rules: {
      ...base,
      rain: { on: true, mm: 5, window: "day" },
      heat: { on: true, high: 32 },
    },
  },
};

export const SITE_TYPES: Record<SiteType, string> = {
  standard: "Standard",
  low: "Low-lying or near water",
};
