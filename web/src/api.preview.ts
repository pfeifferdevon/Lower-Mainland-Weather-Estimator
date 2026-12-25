// Stand-in for api.ts in the stand-alone preview page: the same estimate code, run in the browser.
import { estimate, parseWeather, summary, type Weather } from "../../shared/estimate.ts";
import type { AreaIndex, AreaSummary, Estimate, EstimateRequest, Forecast, Seasonal } from "../../shared/types.ts";

const file = async (name: string) => {
  const res = await fetch(`./data/${name}`);
  if (!res.ok) throw new Error("The weather history didn't load. Reload the page to try again.");
  return res.text();
};
let index: Promise<AreaIndex> | undefined;
const loaded = new Map<string, Promise<Weather>>();

// Forecasts saved when the page was built. Without them the estimates use the past seasons alone.
const forecast = file("forecast.json").then((t) => JSON.parse(t) as Forecast, () => null);
const seasonal = file("cansips.json").then((t) => JSON.parse(t) as Seasonal, () => null);
const outlook = async () => ({ forecast: await forecast, seasonal: await seasonal });

export const getAreas = () =>
  (index ??= Promise.all([file("areas.json"), forecast]).then(([t, f]) => ({ ...(JSON.parse(t) as AreaIndex), forecast: f && { from: f.from, to: f.to } })));

async function weatherFor(id: string): Promise<Weather> {
  const areas = await getAreas();
  const area = areas.areas.find((a) => a.id === id)!;
  let w = loaded.get(id);
  if (!w) {
    w = file(`${id}.csv`).then((t) => parseWeather(t, area, areas));
    w.catch(() => loaded.delete(id));
    loaded.set(id, w);
  }
  return w;
}
export async function getEstimate(req: EstimateRequest, signal: AbortSignal): Promise<Estimate> {
  const w = await weatherFor(req.area);
  signal.throwIfAborted();
  return estimate(w, req, await outlook());
}
export async function getComparison(req: EstimateRequest, signal: AbortSignal): Promise<AreaSummary[]> {
  const all = await Promise.all((await getAreas()).areas.map((a) => weatherFor(a.id)));
  const o = await outlook();
  signal.throwIfAborted();
  return all.map((w) => ({ area: w.area.id, ...summary(w, req, o) }));
}
