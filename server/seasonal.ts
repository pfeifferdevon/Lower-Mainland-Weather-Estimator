import { readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import type { Seasonal } from "../shared/types.ts";
import { retry } from "./retry.ts";

/**
 * Environment Canada's seasonal forecast (CanSIPS): 40 members, one issue a month, out on the last day of the month
 * before. The map service cuts out the Lower Mainland, so there is no need to download and unpack global files.
 */
const SOURCE = "https://geo.weather.gc.ca/geomet?service=WCS&version=2.0.1&request=GetCoverage&format=image/tiff";
/** Grid cells centred on 48.5 to 50.5 N and 124.5 to 121.5 W. The service places its cells half a degree too far west. */
const BOX = "subset=lat(48,51)&subset=long(-125.5,-121.5)";
const CELLS = 12;
const MEMBERS = 40;
const LEADS = 4;
const AT_ONCE = 4;
const SAVED = new URL("./data/cansips.json", import.meta.url);
const HOUR = 3_600_000;

let current: Seasonal = JSON.parse(readFileSync(SAVED, "utf8"));
export const currentSeasonal = () => current;

/** Mean of a small uncompressed 32-bit float TIFF. */
function tiffMean(bytes: ArrayBuffer): number {
  const v = new DataView(bytes);
  const little = v.getUint16(0) === 0x4949;
  const u16 = (at: number) => v.getUint16(at, little);
  const u32 = (at: number) => v.getUint32(at, little);
  const tags = new Map<number, number>();
  const directory = u32(4);
  for (let i = 0; i < u16(directory); i++) {
    const at = directory + 2 + i * 12;
    tags.set(u16(at), u16(at + 2) === 3 ? u16(at + 8) : u32(at + 8));
  }
  const [bits, compression, format, rows, strip] = [258, 259, 339, 257, 273].map((t) => tags.get(t));
  if (bits !== 32 || (compression ?? 1) !== 1 || format !== 3 || (tags.get(256) ?? 0) * (rows ?? 0) !== CELLS || (tags.get(278) ?? rows)! < rows!)
    throw new Error("Unexpected seasonal forecast cut-out");
  let total = 0;
  for (let i = 0; i < CELLS; i++) total += v.getFloat32(strip! + i * 4, little);
  if (!Number.isFinite(total)) throw new Error("Incomplete seasonal forecast cut-out");
  return total / CELLS;
}

const addMonths = (issue: string, n: number) => {
  const [y, m] = issue.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

/** One member's month over the area, or null when that issue is not out. */
const member = (issue: string, layer: string, lead: number) => retry(() => readMember(issue, layer, lead));

async function readMember(issue: string, layer: string, lead: number): Promise<number | null> {
  const time = (month: string) => `${month}-01T00:00:00Z`;
  const url = `${SOURCE}&coverageid=${layer}&${BOX}&time=${time(addMonths(issue, lead))}&dim_reference_time=${time(issue)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (res.ok && res.headers.get("content-type")?.startsWith("image/tiff")) return tiffMean(await res.arrayBuffer());
  // The service answers with an XML message when it does not have the date asked for.
  if (res.status < 500 && (await res.text()).includes("Exception")) return null;
  throw new Error(`Seasonal forecast download failed with status ${res.status}`);
}

export async function downloadIssue(issue: string): Promise<{ rain: number[]; temp: number[] } | null> {
  const name = (m: number) => `Mem${String(m).padStart(2, "0")}`;
  const layers = { rain: (m: number) => `CanSIPS_100km_PrecipRate_${name(m)}`, temp: (m: number) => `CanSIPS_100km_AirTemp_2m_${name(m)}` };
  if ((await member(issue, layers.temp(1), LEADS - 1)) === null) return null;
  const read = async (layer: (m: number) => string, lead: number) => {
    let total = 0;
    for (let m = 1; m <= MEMBERS; m += AT_ONCE) {
      const got = await Promise.all(Array.from({ length: AT_ONCE }, (_, k) => member(issue, layer(m + k), lead)));
      for (const v of got) {
        if (v === null) throw new Error(`The seasonal forecast for ${issue} is incomplete`);
        total += v;
      }
    }
    return total / MEMBERS;
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  const rain: number[] = [];
  const temp: number[] = [];
  for (let lead = 0; lead < LEADS; lead++) {
    rain.push(round((await read(layers.rain, lead)) * 86_400)); // kg/m2/s to mm a day
    temp.push(round(await read(layers.temp, lead)));
  }
  return { rain, temp };
}

/** Adds any issue newer than the saved ones. */
export async function updateSeasonal(): Promise<Seasonal> {
  const next = addMonths(new Date().toISOString().slice(0, 7), 1);
  for (let issue = addMonths(Object.keys(current.issues).sort().at(-1)!, 1); issue <= next; issue = addMonths(issue, 1)) {
    const got = await downloadIssue(issue);
    if (!got) continue;
    current = { ...current, issues: { ...current.issues, [issue]: got } };
    const part = new URL("./data/cansips.json.part", import.meta.url);
    await writeFile(part, `${JSON.stringify(current)}\n`);
    await rename(part, SAVED);
  }
  return current;
}

/** Checks twice a day. A failed check leaves the saved issues in use. */
export function keepSeasonalCurrent() {
  const check = () => updateSeasonal().catch((e: Error) => console.error("The seasonal forecast was not updated:", e.message));
  void check();
  setInterval(check, 12 * HOUR).unref();
}
