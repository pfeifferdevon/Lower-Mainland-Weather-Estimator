import { existsSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { toDay, toIso } from "../shared/dates.ts";
import type { Forecast, ForecastDays } from "../shared/types.ts";
import { gridIndex, readMembers } from "./geps.ts";
import { retry } from "./retry.ts";

/**
 * Environment Canada's global ensemble (GEPS): 21 runs of the next 16 days, midnight UTC run, open data.
 * Only the first 10 days are used. In scripts/check_forecast.py they beat the past seasons and later days did not.
 */
const DAYS = 10;
const MEMBERS = 21;
const SOURCE = "https://dd.weather.gc.ca";
const SAVED = new URL("./data/forecast.json", import.meta.url);
const HOUR = 3_600_000;

interface Calibration {
  /** `rain` multiplies the forecast rain; `high` and `low` are added to its temperatures. */
  areas: Record<string, { lat: number; lon: number; rain: number; high: number; low: number }>;
}
const calibration: Calibration = JSON.parse(readFileSync(new URL("./data/forecast-calibration.json", import.meta.url), "utf8"));

const LATS = [49, 49.5];
const LONS = [-123.5, -123, -122.5, -122, -121.5];
const POINTS = LATS.flatMap((lat) => LONS.map((lon) => gridIndex(lat, lon)));

/** Reads the forecast at a place from the four grid points around it. */
function between(values: number[], lat: number, lon: number): number {
  const up = (lat - LATS[0]!) * 2;
  const across = (lon - LONS[0]!) * 2;
  const j = Math.min(LONS.length - 2, Math.floor(across));
  const g = across - j;
  const row = (r: number) => values[r * LONS.length + j]! * (1 - g) + values[r * LONS.length + j + 1]! * g;
  return row(0) * (1 - up) + row(1) * up;
}

type Variable = "APCP_SFC_0" | "TMAX_TGL_2m" | "TMIN_TGL_2m";

/** All members at the ten grid points, or null when that run is not out yet. */
const step = (run: string, variable: Variable, hour: number) => retry(() => readStep(run, variable, hour));

async function readStep(run: string, variable: Variable, hour: number): Promise<number[][] | null> {
  const day = run.replaceAll("-", "");
  const h = String(hour).padStart(3, "0");
  const url = `${SOURCE}/${day}/WXO-DD/ensemble/geps/grib2/raw/00/${h}/CMC_geps-raw_${variable}_latlon0p5x0p5_${day}00_P${h}_allmbrs.grib2`;
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Forecast download failed with status ${res.status}`);
  const members = await readMembers(new Uint8Array(await res.arrayBuffer()), POINTS);
  if (members.length !== MEMBERS || !members.every((m) => m.every(Number.isFinite))) throw new Error("Incomplete forecast file");
  return members;
}

/** Downloads one run (about 120 MB) and works out each area's days; null when the run is not complete yet. */
export async function download(run: string): Promise<Forecast | null> {
  // Rain is a running total. Its days end at 06 UTC, 10 pm in winter, close to the stations' own day.
  const rain: number[][][] = [];
  const high: number[][][] = [];
  const low: number[][][] = [];
  const last = await step(run, "APCP_SFC_0", 24 * DAYS + 6);
  if (!last) return null;
  rain[DAYS] = last;
  for (let d = 0; d < DAYS; d++) {
    const files = await Promise.all([
      step(run, "APCP_SFC_0", 24 * d + 6),
      step(run, "TMAX_TGL_2m", 24 * d + 24), // 10 am to 4 pm
      step(run, "TMIN_TGL_2m", 24 * d + 18), // 4 am to 10 am
    ]);
    if (files.includes(null)) return null;
    [rain[d], high[d], low[d]] = files as [number[][], number[][], number[][]];
  }
  const areas: Record<string, ForecastDays> = {};
  for (const [id, c] of Object.entries(calibration.areas)) {
    const table = (value: (member: number, day: number) => number) =>
      Array.from({ length: MEMBERS }, (_, m) => Array.from({ length: DAYS }, (_, d) => Math.round(value(m, d) * 10) / 10));
    const read = (files: number[][][], m: number, d: number) => between(files[d]![m]!, c.lat, c.lon);
    areas[id] = {
      rain: table((m, d) => Math.max(0, read(rain, m, d + 1) - read(rain, m, d)) * c.rain),
      high: table((m, d) => read(high, m, d) - 273.15 + c.high),
      low: table((m, d) => read(low, m, d) - 273.15 + c.low),
    };
  }
  return { from: run, to: toIso(toDay(run) + DAYS - 1), areas };
}

let current: Forecast | null = existsSync(SAVED) ? (JSON.parse(readFileSync(SAVED, "utf8")) as Forecast) : null;
export const currentForecast = () => current;

/** Fetches the newest run if it is newer than the saved one, and saves it. */
export async function updateForecast(): Promise<Forecast | null> {
  const today = new Date().toISOString().slice(0, 10);
  for (const run of [today, toIso(toDay(today) - 1)]) {
    if (current && current.from >= run) break;
    const next = await download(run);
    if (!next) continue;
    const part = new URL("./data/forecast.json.part", import.meta.url);
    await writeFile(part, JSON.stringify(next));
    await rename(part, SAVED);
    current = next;
    break;
  }
  return current;
}

/** Checks every hour. A failed check leaves the saved forecast in use; estimates never wait for it. */
export function keepForecastCurrent() {
  const check = () => updateForecast().catch((e: Error) => console.error("The forecast was not updated:", e.message));
  void check();
  setInterval(check, HOUR).unref();
}
