"""Recalculates the app's default estimates separately, in pandas, for the tests to compare against.

Usage: python3 scripts/check_tables.py
Writes tests/fixtures/any_start_date.csv and rolling_2026.csv, plus web/src/accuracy.json: how far the typical
figure missed for start dates a week apart from 1996 on, when predicted from earlier years only.
"""
import json, pathlib
import numpy as np
import pandas as pd

root = pathlib.Path(__file__).resolve().parent.parent
index = json.loads((root / "server/data/areas.json").read_text())
STARTS = ["01-01", "02-28", "04-15", "06-20", "08-25", "10-01", "12-22"]
LONGER_STARTS = ["03-15", "12-22"]
WEEKS = [1, 2, 4, 8, 13, 20, 26, 39, 52]
STARTS_2026 = ["2026-01-01", "2026-04-10", "2026-06-15", "2026-08-28", "2026-09-12"]

read = {a["id"]: pd.read_csv(root / f"server/data/{a['id']}.csv") for a in index["areas"]}
dates = pd.date_range(index["firstDay"], periods=len(next(iter(read.values()))))
col = lambda name: pd.DataFrame({k: v[name].to_numpy() for k, v in read.items()}, index=dates)
rain, high, low = (col(c) for c in ("rain_mm", "high_c", "low_c"))
before = rain.shift(1)

def lost(stop, after=False):
    share = stop.astype(float).mask(~stop & (before > 20), 0.5) if after else stop.astype(float)
    return share.where(rain.notna() & before.notna())

RULES = {
    "earthworks": lost(rain >= 18.5, after=True),
    "paving": lost((rain >= 2) | (before > 5) | (high < 7) | (low < 0)),
    "concrete": lost((rain >= 5) | (high >= 32)),
}

def windows(share, weeks):
    """Weekdays lost in the weeks from each date, scaled to all weekdays; blank if under 80% have a record."""
    v = share[share.index.dayofweek < 5].reindex(dates)
    ahead = lambda t: t[::-1].rolling(weeks * 7, min_periods=1).sum()[::-1]
    count = ahead(v.notna().astype(float)).round()
    out = (ahead(v.fillna(0)) / count * weeks * 5).where(count >= 0.8 * weeks * 5)
    out[out.index + pd.Timedelta(days=weeks * 7 - 1) > pd.Timestamp(index["completeThrough"])] = np.nan
    return out

q = lambda h, p: np.quantile(h, p, method="weibull")
table, rolling, missed = [], [], {work: [] for work in RULES}
for work, share in RULES.items():
    for weeks in WEEKS:
        W = windows(share, weeks)
        starts = STARTS if weeks == 13 else LONGER_STARTS if weeks in (4, 26, 52) else []
        miss, held = [], []
        for n, (md, group) in enumerate(W[W.index.strftime("%m-%d") != "02-29"].groupby(lambda d: d.strftime("%m-%d"))):
            check_2026 = work == "earthworks" and weeks == 13 and f"2026-{md}" in STARTS_2026
            if n % 7 and md not in starts and not check_2026:
                continue
            years = group.index.year.to_numpy()
            for area in W:
                x = group[area].to_numpy()
                if md in starts:
                    h = x[~np.isnan(x)][-30:]
                    table.append((work, area, md, weeks, *(weeks * 5 - q(h, p) for p in (0.5, 0.8, 0.9, 0.1))))
                for i in np.where((years >= 1996) & ~np.isnan(x))[0]:
                    if n % 7 and not (check_2026 and years[i] == 2026):
                        continue
                    h = x[:i][~np.isnan(x[:i])][-30:]
                    if len(h) < 15:
                        continue
                    if n % 7 == 0:
                        miss.append(abs(x[i] - np.median(h)))
                        held.append(x[i] <= q(h, 0.8) + 1e-9)
                    if check_2026 and years[i] == 2026:
                        rolling.append((area, f"2026-{md}", np.median(h), q(h, 0.8), x[i]))
        missed[work].append(round(float(np.mean(miss)), 2))
        print(f"{work}, {weeks} weeks: typical missed by {np.mean(miss):.2f} days, cautious met {np.mean(held):.0%}", flush=True)

(root / "web/src/accuracy.json").write_text(json.dumps({"weeks": WEEKS, "missedDays": missed}, indent=1) + "\n")
out = root / "tests/fixtures"
pd.DataFrame(table, columns="work_type area start_date weeks typical cautious very_cautious good".split()).to_csv(out / "any_start_date.csv", index=False, float_format="%.4f")
pd.DataFrame(rolling, columns="area start typical_lost cautious_lost actual_lost".split()).to_csv(out / "rolling_2026.csv", index=False, float_format="%.4f")
