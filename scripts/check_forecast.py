"""Compares Environment Canada's ensemble forecast (GEPS) with what stations measured, and fits the per-area corrections.

The forecast grid is about 55 km by 37 km, so it smears mountain rain over the valley. Each area gets one rain factor
and one offset each for highs and lows, fitted on the past month of runs, which is all Environment Canada keeps online.
Run it again each season: the offsets fitted in one season may not suit another.

  pip install numpy pandas eccodes
  python3 scripts/check_forecast.py <weather-history folder> <cache folder>

The first run downloads about 3 GB and takes about 10 minutes. Writes server/data/forecast-calibration.json.
"""
import csv, datetime as dt, json, os, subprocess, sys, tempfile, urllib.request, warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import eccodes, numpy as np, pandas as pd

warnings.filterwarnings("ignore", message="Mean of empty slice")
DATA = Path(__file__).resolve().parent.parent / "server" / "data"
LATS, LONS = [49.0, 49.5], [-123.5, -123.0, -122.5, -122.0, -121.5]
POINTS = [int((la + 90) * 2) * 720 + int((lo + 360) * 2) for la in LATS for lo in LONS]
LEADS = 15
FIT_LEADS = 7
SHRINK_MM = 240  # pulls areas with little measured rain towards the regional factor
STEP = {"APCP": lambda d: 24 * d + 6, "TMAX": lambda d: 24 * d + 24, "TMIN": lambda d: 24 * d + 18}
# One station with a current record per area. Burnaby has none, so it takes the average of its two neighbours.
STATIONS = {
    "Richmond": "1108395", "Vancouver": "1108446", "North Vancouver": "1105669", "West Vancouver": "1108824",
    "Coquitlam, Port Coquitlam & Port Moody": "1106CL2", "Delta": "1102415", "Surrey": "1101708", "White Rock": "1108910",
    "Langley": "1102912", "Maple Ridge & Pitt Meadows": "1106178", "Mission": "1105192", "Abbotsford": "1100031",
    "Chilliwack": "1101571", "Agassiz (Kent)": "1100119",
}
NEIGHBOURS = {"Burnaby & New Westminster": ["Vancouver", "Coquitlam, Port Coquitlam & Port Moody"], "North Vancouver": ["West Vancouver", "Vancouver"]}
CENTRE = {"Burnaby & New Westminster": (49.24, -122.95)}


def fetch(job):
    folder, run, var, step = job
    out = Path(folder) / f"{run}_{var}_{step:03d}.npy"
    if out.exists():
        return
    level = "SFC_0" if var == "APCP" else "TGL_2m"
    url = (f"https://dd.weather.gc.ca/{run}/WXO-DD/ensemble/geps/grib2/raw/00/{step:03d}/"
           f"CMC_geps-raw_{var}_{level}_latlon0p5x0p5_{run}00_P{step:03d}_allmbrs.grib2")
    with tempfile.NamedTemporaryFile(dir=folder) as tmp:
        if subprocess.run(["curl", "-sSf", "--retry", "3", "-m", "90", "-o", tmp.name, url]).returncode:
            return
        values = np.full((21, len(POINTS)), np.nan)
        with open(tmp.name, "rb") as f:
            while (h := eccodes.codes_grib_new_from_file(f)) is not None:
                values[eccodes.codes_get(h, "perturbationNumber")] = eccodes.codes_get_values(h)[POINTS]
                eccodes.codes_release(h)
    np.save(out, values)


def weights(lat, lon):
    up, across = (lat - 49) / 0.5, (lon + 123.5) / 0.5
    j = int(across)
    g = across - j
    w = np.zeros(10)
    w[j], w[j + 1], w[5 + j], w[6 + j] = (1 - up) * (1 - g), (1 - up) * g, up * (1 - g), up * g
    return w


def main(history, cache):
    os.makedirs(cache, exist_ok=True)
    today = dt.datetime.now(dt.timezone.utc).date()
    runs = [today - dt.timedelta(d) for d in range(29, -1, -1)]
    jobs = [(cache, f"{r:%Y%m%d}", "APCP", STEP["APCP"](d)) for r in runs for d in range(LEADS + 1)]
    jobs += [(cache, f"{r:%Y%m%d}", v, STEP[v](d)) for r in runs[::3] for v in ("TMAX", "TMIN") for d in range(LEADS)]
    with ProcessPoolExecutor(4) as pool:
        list(pool.map(fetch, jobs, chunksize=4))

    def grid(run, var, step):
        f = Path(cache) / f"{run:%Y%m%d}_{var}_{step:03d}.npy"
        return np.load(f) if f.exists() else np.full((21, 10), np.nan)

    rain_grid = {r: np.maximum(np.diff([grid(r, "APCP", STEP["APCP"](d)) for d in range(LEADS + 1)], axis=0), 0) for r in runs}
    place = {r["station"][4:]: (float(r["lat"]), float(r["lon"])) for r in read_stations(history)}
    pairs = []  # area, column, lead, date, measured, 21 members
    for area, station in STATIONS.items():
        url = (f"https://api.weather.gc.ca/collections/climate-daily/items?f=json&CLIMATE_IDENTIFIER={station}"
               f"&datetime={runs[0]}/{today}&limit=60")
        seen = {p["LOCAL_DATE"][:10]: p for p in (f["properties"] for f in json.load(urllib.request.urlopen(url, timeout=60))["features"])}
        w = weights(*place[station])
        for r in runs:
            for d in range(LEADS):
                day = r + dt.timedelta(d)
                got = seen.get(str(day))
                if not got:
                    continue
                for var, name in (("APCP", "TOTAL_PRECIPITATION"), ("TMAX", "MAX_TEMPERATURE"), ("TMIN", "MIN_TEMPERATURE")):
                    x = (rain_grid[r][d] if var == "APCP" else grid(r, var, STEP[var](d))) @ w
                    if got[name] is not None and not np.isnan(x).any():
                        pairs.append((area, var, d, day, got[name], x - 273.15 if var != "APCP" and x.mean() > 150 else x))

    def fit(rows):
        """Rain factor and temperature offsets by area."""
        near = [p for p in rows if p[2] < FIT_LEADS]
        total = lambda ps: (sum(p[4] for p in ps), sum(p[5].mean() for p in ps))
        wet = [p for p in near if p[1] == "APCP"]
        region = np.divide(*total(wet))
        out = {}
        for area in STATIONS:
            measured, forecast = total([p for p in wet if p[0] == area])
            offset = lambda var: np.mean([p[4] - p[5].mean() for p in near if p[0] == area and p[1] == var] or [np.nan])
            out[area] = {"rain": (measured + region * SHRINK_MM) / (forecast + SHRINK_MM), "high": offset("TMAX"), "low": offset("TMIN")}
        for area, near_by in NEIGHBOURS.items():
            mean = {k: np.mean([out[n][k] for n in near_by]) for k in ("rain", "high", "low")}
            out[area] = {k: mean[k] if np.isnan(out.get(area, {}).get(k, np.nan)) else out[area][k] for k in mean}
        return out

    # Score each half of the month with corrections fitted on the other half.
    middle = runs[15]
    early, late = [p for p in pairs if p[3] < middle], [p for p in pairs if p[3] >= middle]
    halves = [(early, fit(late)), (late, fit(early))]
    past = pd.read_csv(Path(history) / "all_cities_daily.csv", usecols=["date", "city", "precip_mm", "tmax_c", "tmin_c"], parse_dates=["date"])
    season = {(runs[0] + dt.timedelta(d)).strftime("%m-%d") for d in range(30)}
    past = past[(past.date.dt.year >= 1996) & (past.date.dt.date < runs[0]) & past.date.dt.strftime("%m-%d").isin(season)]
    column = {"APCP": "precip_mm", "TMAX": "tmax_c", "TMIN": "tmin_c"}
    key = {"APCP": "rain", "TMAX": "high", "TMIN": "low"}
    scores = []
    for var, limit in (("APCP", 18.5), ("APCP", 5), ("APCP", 2), ("TMAX", 7), ("TMIN", 0)):
        stops = (lambda x: x >= limit) if var == "APCP" else (lambda x: x < limit)
        base = {a: stops(g[column[var]].dropna()).mean() for a, g in past.groupby("city")}
        for rows, fitted in halves:
            for area, v, lead, _, measured, members in rows:
                if v == var:
                    c = fitted[area][key[var]]
                    chance = stops(members * c if var == "APCP" else members + c).mean()
                    scores.append((f"{var} {limit}", lead, (chance - stops(measured)) ** 2, (base[area] - stops(measured)) ** 2))
    t = pd.DataFrame(scores, columns=["limit", "lead", "forecast", "past_seasons"])
    t["days_ahead"] = pd.cut(t.lead, [-1, 2, 6, 9, 14], labels=["0-2", "3-6", "7-9", "10-14"])
    print("Mean squared error of the chance that a limit is passed; lower is better")
    print(t.groupby(["limit", "days_ahead"], observed=True)[["forecast", "past_seasons"]].mean().round(3).to_string())

    ids = {a["name"]: a["id"] for a in json.loads((DATA / "areas.json").read_text())["areas"]}
    final = fit(pairs)
    areas = {}
    for name, c in sorted(final.items()):
        lat, lon = CENTRE.get(name) or place[STATIONS[name]]
        areas[ids[name]] = {"lat": lat, "lon": lon, "rain": round(c["rain"], 2), "high": round(c["high"], 1), "low": round(c["low"], 1)}
    if set(areas) != set(ids.values()):
        raise SystemExit("Some areas have no corrections")
    (DATA / "forecast-calibration.json").write_text(json.dumps({"from": str(runs[0]), "to": str(today), "areas": areas}, indent=1) + "\n")


def read_stations(history):
    names = ["city", "station", "name", "elevation", "lat", "lon"]
    with open(Path(history) / "stations_used.csv", newline="") as f:
        for row in csv.reader(f):
            if row[1].startswith("CAN0"):
                yield dict(zip(names, row))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
