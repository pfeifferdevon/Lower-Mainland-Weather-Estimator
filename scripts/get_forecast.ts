// Saves Environment Canada's newest forecasts to server/data/, for the stand-alone page.
import { toDay } from "../shared/dates.ts";
import { updateForecast } from "../server/forecast.ts";
import { updateSeasonal } from "../server/seasonal.ts";

const forecast = await updateForecast();
// Fail on an old forecast, so that the daily job never replaces the live page with an older one.
const today = toDay(new Date().toISOString().slice(0, 10));
if (!forecast || toDay(forecast.from) < today - 1) throw new Error("No recent 10-day forecast is available");
console.log(`The 10-day forecast covers ${forecast.from} to ${forecast.to}`);

// The seasonal forecast changes once a month, so the saved issues are good enough when this download fails.
try {
  const seasonal = await updateSeasonal();
  console.log(`The newest seasonal forecast is ${Object.keys(seasonal.issues).sort().at(-1)}`);
} catch (e) {
  console.warn("The seasonal forecast was not updated:", e);
}
