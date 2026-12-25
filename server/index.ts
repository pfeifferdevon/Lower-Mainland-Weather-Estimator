import { app } from "./app.ts";
import { keepForecastCurrent } from "./forecast.ts";
import { keepSeasonalCurrent } from "./seasonal.ts";

const port = Number(process.env.PORT ?? 3001);
app.listen(port, (err?: Error) => {
  if (err) throw err;
  console.log(`Workable days is running at http://localhost:${port}`);
});
keepForecastCurrent();
keepSeasonalCurrent();
