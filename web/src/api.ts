import type { AreaIndex, AreaSummary, Estimate, EstimateRequest } from "../../shared/types.ts";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? "The server didn't answer. Try again in a moment.");
  return body as T;
}
const post = <T>(path: string, req: EstimateRequest, signal: AbortSignal) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req), signal });

export const getAreas = () => call<AreaIndex>("areas");
export const getEstimate = (req: EstimateRequest, signal: AbortSignal) => post<Estimate>("estimate", req, signal);
export const getComparison = (req: EstimateRequest, signal: AbortSignal) => post<AreaSummary[]>("compare", req, signal);
