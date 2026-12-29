"""Fits how much Environment Canada's seasonal forecast (CanSIPS) should move the estimate, and checks it on past years.

CanSIPS gives monthly rain and temperature on a 1 degree grid, 40 members, issued just before each month. The signal is
how far the ensemble mean for the chosen dates sits from the 1991-2020 forecasts issued in the same month, in standard
deviations. The estimate moves by that signal, times a fitted coefficient, times the usual spread of workable days.

  pip install numpy pandas eccodes
  python3 scripts/check_cansips.py <cache folder>

The first run downloads about 3,300 files and takes about 15 minutes. Writes server/data/cansips.json and tests/fixtures/cansips_2026.csv.
"""
import datetime as dt, json, os, sys, urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import eccodes, numpy as np, pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "server" / "data"
LEADS = 4
SEASONS = 30
WEEKS = 13
SOURCE = "https://dd.weather.gc.ca/today/model_cansips/100km"
VARIABLES = {"rain": "PrecipRate_Sfc", "temp": "AirTemp_AGL-2m"}
TYPES = ("earthworks", "paving", "concrete")
FIT_YEARS = range(1990, 2026)  # 2026 is kept out as the test year


def fetch(job):
    """Ensemble mean over 48.5-50.5 N, 124.5-121.5 W for one issue, variable and lead month."""
    cache, issue, name, lead = job
    out = Path(cache) / f"{issue}_{name}_{lead}.txt"
    if out.exists():
        return
    old = issue <= "202012"
    url = (f"{SOURCE}/{'hindcast' if old else 'forecast'}/{issue[:4]}/{issue[4:]}/"
           f"{issue}_MSC_{'CanSIPS-Hindcast' if old else 'CanSIPS'}_{VARIABLES[name]}_LatLon1.0_P{lead:02d}M.grib2")
    data = urllib.request.urlopen(url, timeout=90).read()
    means, at = [], 0
    while at < len(data):
        size = int.from_bytes(data[at + 8:at + 16], "big")
        h = eccodes.codes_new_from_message(data[at:at + size])
        at += size
        means.append(eccodes.codes_get_values(h).reshape(180, 360)[138:141, 235:239].mean())
        eccodes.codes_release(h)
    out.write_text(f"{np.mean(means):.6g}")


def load(cache):
    os.makedirs(cache, exist_ok=True)
    now = dt.date.today()
    # The current system (version 3) has run since July 2024; its hindcast covers 1990 to 2020.
    issues = [f"{y}{m:02d}" for y in [*range(1990, 2021), *range(2024, now.year + 1)] for m in range(1, 13)]
    issues = [i for i in issues if i <= "202012" or "202407" <= i <= f"{now:%Y%m}"]
    jobs = [(cache, i, v, k) for i in issues for v in VARIABLES for k in range(LEADS)]
    with ProcessPoolExecutor(6) as pool:
        list(pool.map(fetch, jobs, chunksize=4))
    unit = {"rain": lambda x: x * 86400, "temp": lambda x: x - 273.15}  # mm a day, degrees C
    return {v: pd.DataFrame({k: {i: unit[v](float((Path(cache) / f"{i}_{v}_{k}.txt").read_text())) for i in issues} for k in range(LEADS)}) for v in VARIABLES}


def signal(means, month, start_day=1, weeks=WEEKS):
    """Standardised signal by year for dates starting on one day of a month."""
    days = pd.date_range(dt.date(2001, month, start_day), periods=weeks * 7)
    lead = pd.Series((days.year - 2001) * 12 + days.month - month)
    share = lead[lead < LEADS].value_counts(normalize=True)
    m = means[means.index.str[4:] == f"{month:02d}"][share.index] @ share
    m.index = m.index.str[:4].astype(int)
    normal = m.loc[1991:2020]
    return (m - normal.mean()) / normal.std()


def workable_days():
    """Workable days at the default limits by work type, area, month and year, for windows starting on the 1st."""
    index = json.loads((DATA / "areas.json").read_text())
    out = {}
    for area in (a["id"] for a in index["areas"]):
        d = pd.read_csv(DATA / f"{area}.csv")
        d.index = pd.date_range(index["firstDay"], periods=len(d))
        d = d[:index["completeThrough"]]
        rain, before = d.rain_mm, d.rain_mm.shift(1)
        known = rain.notna() & before.notna() & (d.index.dayofweek < 5)
        lost = {
            "earthworks": (rain >= 18.5) * 1.0 + ((rain < 18.5) & (before > 20)) * 0.5,
            "paving": ((rain >= 2) | (before > 5) | (d.high_c < 7) | (d.low_c < 0)) * 1.0,
            "concrete": ((rain >= 5) | (d.high_c >= 32)) * 1.0,
        }
        for month in range(1, 13):
            for year in range(1976, 2027):
                s = pd.Timestamp(year, month, 1)
                e = s + pd.Timedelta(days=WEEKS * 7 - 1)
                if e > d.index[-1] or known[s:e].sum() < 0.8 * WEEKS * 5:
                    continue
                for t in TYPES:
                    out[t, area, month, year] = WEEKS * 5 * (1 - lost[t][s:e][known[s:e]].mean())
    return pd.Series(out).rename_axis(["type", "area", "month", "year"])


def main(cache):
    means = load(cache)
    z = pd.DataFrame({v: pd.concat({m: signal(means[v], m) for m in range(1, 13)}) for v in VARIABLES}).rename_axis(["month", "year"])
    days = workable_days().rename("days").reset_index()
    days = days[days.year >= 1990]
    group = days.groupby(["type", "area", "month"]).days
    days["anomaly"] = (days.days - group.transform("mean")) / group.transform("std").clip(lower=0.5)
    days = days.join(z, on=["month", "year"])

    def fit(work, skip=None):
        f = days[(days.type == work) & days.rain.notna() & days.year.isin(FIT_YEARS) & (days.year != skip)]
        # Temperature only helped paving, the one type of work with cold limits.
        columns = ["rain", "temp"] if work == "paving" else ["rain"]
        b = np.linalg.lstsq(f[columns].to_numpy(), f.anomaly.to_numpy(), rcond=None)[0]
        return dict(zip(("rain", "temp"), [*b, 0.0][:2]))

    rows, fixture = [], []
    fits = {(t, y): fit(t, y) for t in TYPES for y in [*range(1990, 2021), 2026]}
    for (work, area, month), g in days.groupby(["type", "area", "month"]):
        g = g.set_index("year")
        for year in [y for y in [*range(1990, 2021), 2026] if y in g.index]:
            past = g.days[g.index < 2026].tail(SEASONS) if year == 2026 else g.days[(g.index <= 2020) & (g.index != year)]
            if len(past) < 15:
                continue
            b = fits[work, year]
            shift = (b["rain"] * g.rain[year] + b["temp"] * g.temp[year]) * past.std()
            moved = np.clip(past + shift, 0, WEEKS * 5)
            rows.append((work, "2026" if year == 2026 else "1990-2020", abs(g.days[year] - past.median()), abs(g.days[year] - moved.median())))
            if year == 2026 and len(past) == SEASONS:
                fixture.append((area, work, f"2026-{month:02d}-01", moved.median(), np.quantile(moved, 0.2, method="weibull")))
    score = pd.DataFrame(rows, columns=["type", "years", "past_seasons", "with_cansips"])
    print("Average miss of the typical figure, in workable days over 13 weeks. Each year is left out of its own fit.")
    print(score.groupby(["years", "type"]).mean().round(2).to_string())

    def table(m, digits):
        return [[round(float(x), digits) for x in row] for row in m.to_numpy()]
    digits = {"rain": 2, "temp": 2}
    hind = {f"{m:02d}": {v: table(means[v].loc[[f"{y}{m:02d}" for y in range(1991, 2021)]], digits[v]) for v in VARIABLES} for m in range(1, 13)}
    live = [i for i in means["rain"].index if i >= "202407"]
    issues = {f"{i[:4]}-{i[4:]}": {v: table(means[v].loc[[i]], digits[v])[0] for v in VARIABLES} for i in live}
    coefficients = {t: {k: round(float(v), 3) for k, v in fit(t).items()} for t in TYPES}
    print(coefficients)
    (DATA / "cansips.json").write_text(json.dumps({"coefficients": coefficients, "normals": hind, "issues": issues}) + "\n")
    pd.DataFrame(fixture, columns=["area", "work_type", "start", "typical", "cautious"]).round(4).to_csv(ROOT / "tests" / "fixtures" / "cansips_2026.csv", index=False)


if __name__ == "__main__":
    main(sys.argv[1])
