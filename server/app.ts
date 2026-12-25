import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { checkRequest, estimate, RequestError, summary } from "../shared/estimate.ts";
import type { AreaSummary } from "../shared/types.ts";
import { areaIndex, weather } from "./data.ts";
import { currentForecast } from "./forecast.ts";
import { currentSeasonal } from "./seasonal.ts";

export const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));

const outlook = () => ({ forecast: currentForecast(), seasonal: currentSeasonal() });

app.get("/api/areas", (_req, res) => {
  const forecast = currentForecast();
  res.json({ ...areaIndex, forecast: forecast && { from: forecast.from, to: forecast.to } });
});

/** The estimate for one area, with every past season behind it. */
app.post("/api/estimate", (req, res) => {
  const ask = checkRequest(req.body);
  const w = weather.get(ask.area);
  if (!w) throw new RequestError("Unknown area.");
  res.json(estimate(w, ask, outlook()));
});

/** The same rules and dates for every area. */
app.post("/api/compare", (req, res) => {
  const ask = checkRequest(req.body);
  const rows: AreaSummary[] = [...weather].map(([area, w]) => ({ area, ...summary(w, ask, outlook()) }));
  res.json(rows);
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "No such endpoint." });
});

const web = fileURLToPath(new URL("../dist", import.meta.url));
if (existsSync(web)) app.use(express.static(web));

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof RequestError ? 400 : (err.status ?? 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? "The server hit a problem." : err.message });
});
