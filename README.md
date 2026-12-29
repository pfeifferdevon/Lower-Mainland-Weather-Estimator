# Lower Mainland Weather Estimator

This project analyzes weather forecasts and determines the upcoming number of days that will be unworkable in a given period for civil construction crews in the BC Lower Mainland.

Live page: https://pfeifferdevon.github.io/Lower-Mainland-Weather-Estimator/

The web app estimates how many days the weather will let an outdoor civil crew work from any start date (three months by default, or 1 to 52 weeks), for 15 areas of the BC Lower Mainland. React and TypeScript front end, Node.js and TypeScript back end.

## Run it
Needs Node 22.18 or newer.

    npm install
    npm run build
    npm start          # http://localhost:3001 (set PORT to change)

- `npm run dev`: front end with live reload on http://localhost:5173, back end on 3001.
- `npm test`: checks the back end against a separate pandas calculation (`python3 scripts/check_tables.py` rebuilds it after the data or default limits change).
- `npm run build:preview`: a stand-alone page in `dist-preview/` that runs the same estimate code in the browser, for trying the app without the server. The live page is this build.

## Hosting
GitHub Pages serves the stand-alone build, so the live page runs without the Node server. `.github/workflows/pages.yml` tests, builds and publishes it on every push to `main`, and once a day with Environment Canada's newest forecasts. When a new seasonal forecast comes out, the same job commits `server/data/cansips.json` to `main`, so that later runs don't download it again. A download that fails is tried up to five more times over about two minutes. If the 10-day forecast still can't be downloaded, the job fails and the last published page stays up.

Pages must be set to **GitHub Actions** under Settings > Pages > Source. To run the Node server instead, use `npm run build` and `npm start` on any Node host.

## Link preview
LinkedIn and other sites read the `og:` tags in `web/index.html` and show `web/public/share.png`, a fixed picture of the result panel. After a design change, redraw it with `npm run build:preview` and `node scripts/share_image.cjs` (needs Playwright). LinkedIn keeps an old preview for a while; its [Post Inspector](https://www.linkedin.com/post-inspector/) fetches the new one.

## How it works
- `server/`: Express API. `GET /api/areas`, `POST /api/estimate` (one area, all its past seasons), `POST /api/compare` (every area). It loads `server/data/*.csv` at start-up and needs no database.
- `shared/`: the model. `estimate.ts` replays the same dates in the last 30 seasons with good records and counts workable days. `defaults.ts` holds the starting limits per work type. `rain.ts` converts 5 am to 5 pm rain into full-day totals.
- `web/`: the React app.

## 10-day forecast
- The first days come from Environment Canada's global ensemble forecast ([GEPS](https://eccc-msc.github.io/open-data/msc-data/nwp_geps/readme_geps-datamart_en)): 21 runs on a 0.5 degree grid, open data, no key. Past seasons supply every later day, adjusted by the seasonal forecast below. Each forecast run is joined to each past season, and typical and conservative are read from all of those outcomes.
- `server/forecast.ts` checks for a new run every hour (one a day, about 120 MB to download) and keeps the result in `server/data/forecast.json`. If a download fails, the last saved forecast stays in use. Behind a proxy, set `NODE_USE_ENV_PROXY=1`. `server/geps.ts` reads the GRIB2 files.
- `npm run forecast` saves the newest forecasts (this one and the seasonal one) without starting the server. Run it before `npm run build:preview`, because the preview page only has the forecasts it was built with.
- Only 10 of the 16 days are used. `scripts/check_forecast.py` compared 30 daily runs (November 26 to December 25, 2026) with 14 stations: days 1 to 10 beat the past seasons on every default rain and temperature limit, and days 11 to 15 did not. The earthworks rain limit was scored again at its present 18.5 mm (November 30 to December 29, 2026, days 1 to 10), with the same result.
- The same script fits a rain factor and temperature offsets for each area (`server/data/forecast-calibration.json`), because the grid spreads mountain rain and cold over the valley. They come from one wet month, so rerun it each season. Burnaby has no current station and uses the average of its neighbours.
- Snow depth is not in the forecast, so the snow rule always uses past seasons.
- Both forecasts always apply where they cover the chosen dates. The result panel says which ones were used.
- The sea behind the result (`web/src/Ocean.tsx`) rises with the typical share of days lost and is full at 60%. It holds still for people who ask their device for less motion, and stops while off screen.

## Seasonal forecast (CanSIPS)
- [CanSIPS](https://dd.weather.gc.ca/today/model_cansips/100km/) gives monthly rain and temperature, 40 members, issued on the last day of the month before. The app uses four months from each issue.
- `shared/seasonal.ts` compares the forecast for the chosen dates with the forecasts issued in the same month in 1991 to 2020, in standard deviations. Every outcome then moves by that signal, times a fitted coefficient, times the usual spread between seasons at the user's own limits. The move applies only after the 10-day forecast ends.
- Rain moves all three types of work. Temperature moves paving only, the one type with cold limits by default. Rain counts for half once the dates start 10 or more days into the month, because it was worth about half in tests on such dates.
- `scripts/check_cansips.py` downloads the hindcasts, fits the coefficients on 1990 to 2025 (2026 is kept out), and writes `server/data/cansips.json` and a test fixture. Average miss over 13 weeks, without and with CanSIPS: in 2026, earthworks 1.8 and 1.7, concrete 2.9 and 2.5, paving 6.2 and 3.9; over 1990 to 2020, 2.39 and 2.37, 3.68 and 3.65, 4.62 and 4.40.
- `server/seasonal.ts` checks for a new issue twice a day and adds it to `server/data/cansips.json`. It reads small cut-outs from Environment Canada's map service, about 320 requests a month.
- A start date in the past uses the issue of that month, from July 2024. Earlier dates use past seasons only.

## Rules worth knowing
- Typical is the median season. The conservative estimate (`cautious` in the code) is reached in 8 of 10 seasons.
- A start date in the past is estimated only from the years before it, and the real count is shown beside it.
- Rain from 5 am to 5 pm is not in the 50-year record. Each slider value is counted as the full-day total that happens equally often, measured on four hourly stations, 2014 to 2025 (10 mm becomes 18.5 mm).
- The concrete rain and heat limits are estimates, not taken from a spec. A low-lying site stays shut for 1 day after 25 mm of rain in a day.
- A day after more than 20 mm of rain counts as half a day lost. For paving, a day after more than 5 mm is lost completely.
- Snow records have gaps, and public holidays are not taken out.
- Missing temperatures are filled from the most similar other area. Only rain decides which days and seasons count, so switching a rule on never moves the count by itself.

## Updating the weather
    python3 scripts/prepare_data.py <weather-history folder>
    python3 scripts/check_tables.py
