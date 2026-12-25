export type WorkType = "earthworks" | "paving" | "concrete";
export type SiteType = "standard" | "low";
/** "work" counts rain from 4 am to 8 pm; "day" counts the full 24 hours. */
export type RainWindow = "work" | "day";

export interface Rules {
  rain: { on: boolean; mm: number; window: RainWindow };
  /** When the prior day's full-day rain is above `mm`, the whole day is lost if it `stops` work, otherwise half. */
  dayAfter: { on: boolean; mm: number; stops: boolean };
  /** Lost when the day's high is at or below `high`, or strictly below it when `below` is set. */
  cold: { on: boolean; high: number; below: boolean };
  frost: { on: boolean; low: number };
  snow: { on: boolean; cm: number };
  heat: { on: boolean; high: number };
  site: SiteType;
  /** Days a low-lying site stays shut after a day of 25 mm or more. */
  lowSiteDays: number;
  /** 5 = Monday to Friday, 6 = Monday to Saturday, 7 = every day. */
  workWeek: 5 | 6 | 7;
}

export interface Area {
  id: string;
  name: string;
  /** Share of days since 1996 with a snow-depth reading. */
  snowRecordPct: number;
}

export interface AreaIndex {
  firstDay: string;
  completeThrough: string;
  areas: Area[];
  /** The days the saved weather forecast covers, when there is one. */
  forecast?: ForecastSpan | null;
}

export interface ForecastSpan {
  /** Date of the forecast run, which is also its first day. */
  from: string;
  to: string;
}

/** An ensemble forecast: several equally likely runs ("members") of the same days, corrected for each area. */
export interface Forecast extends ForecastSpan {
  areas: Record<string, ForecastDays>;
}

/** Environment Canada's seasonal forecast (CanSIPS), as monthly means over the Lower Mainland for four months from each issue. */
export interface Seasonal {
  /** Move of the estimate per unit of signal, fitted by scripts/check_cansips.py. */
  coefficients: Record<WorkType, { rain: number; temp: number }>;
  /** By issue month ("01" to "12"): the forecasts for 1991-2020, one row per year. */
  normals: Record<string, { rain: number[][]; temp: number[][] }>;
  /** By issue ("2026-12"): rain in mm a day and temperature in degrees C. */
  issues: Record<string, { rain: number[]; temp: number[] }>;
}

export interface SeasonalSignal extends ForecastSpan {
  /** The month the forecast was issued for, like "2026-12". */
  issue: string;
  /** Forecast rain as a percentage of normal. */
  rainPct: number;
  /** Degrees above normal. */
  warmer: number;
  rainZ: number;
  tempZ: number;
}

/** One list per member, with one value per day. */
export interface ForecastDays {
  rain: number[][];
  high: number[][];
  low: number[][];
}

export interface EstimateRequest {
  area: string;
  workType: WorkType;
  /** YYYY-MM-DD */
  start: string;
  /** How far ahead to look, from the start date. */
  weeks: number;
  rules: Rules;
  /** Days of work the job needs, for the finish date. */
  workNeeded: number;
  /** Use the weather forecast for the days it covers. */
  useForecast: boolean;
  /** Use the seasonal forecast for the days after that. */
  useSeasonal: boolean;
}

export type Reason = "rain" | "cold" | "heat";

/** One letter per working day: w workable, r rain, a day after heavy rain (part lost), p day after rain (all lost), s site shut after rain,
 *  c cold, f frost, n snow, h heat, x no record. */
export type DayCodes = string;

export interface Season {
  year: number;
  workable: number;
  lost: number;
  lostBy: Record<Reason, number>;
  days: DayCodes;
  rain: (number | null)[];
  high: (number | null)[];
}

export interface Summary {
  workingDays: number;
  typical: number;
  /** Reached in 8 of 10 past seasons (or outcomes, when the forecast is used). */
  cautious: number;
  /** Reached in 9 of 10. */
  veryCautious: number;
  /** Reached in only 1 of 10. */
  good: number;
}

export interface ForecastDay {
  date: string;
  /** Average share of the day that can be worked, 0 to 1. */
  workable: number;
  /** The middle forecast for the full day's rain, in mm. */
  rain: number;
  high: number;
}

export interface Estimate extends Summary {
  start: string;
  end: string;
  /** The past seasons as they happened, without any forecast. */
  seasons: Season[];
  /** The same figures from the past seasons alone. */
  history: Summary;
  /** The dates and working days taken from the forecast; null when it is off or covers none of them. */
  forecast: (ForecastSpan & { days: ForecastDay[] }) | null;
  /** Average workable days in each week. */
  byWeek: number[];
  /** The seasonal forecast, and the workable days it adds or takes away on average; null when unused. */
  seasonal: (SeasonalSignal & { days: number }) | null;
  lostBy: Record<Reason, number>;
  /** Dates the needed work is done; null when that takes longer than the chosen length. */
  finish: { typical: string | null; cautious: string | null };
  /** What really happened, when the chosen dates are already in the record. */
  actual: Season | null;
}

export interface AreaSummary extends Summary {
  area: string;
}
