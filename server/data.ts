import { readFileSync } from "node:fs";
import { parseWeather, type Weather } from "../shared/estimate.ts";
import type { AreaIndex } from "../shared/types.ts";

const read = (name: string) => readFileSync(new URL(`./data/${name}`, import.meta.url), "utf8");

export const areaIndex: AreaIndex = JSON.parse(read("areas.json"));
export const weather = new Map<string, Weather>(
  areaIndex.areas.map((a) => [a.id, parseWeather(read(`${a.id}.csv`), a, areaIndex)]),
);
