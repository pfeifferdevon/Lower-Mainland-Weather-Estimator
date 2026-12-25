"""Turns the project's daily weather history into the files the server reads.

Usage: python3 scripts/prepare_data.py <folder holding all_cities_daily.csv>

Writes server/data/areas.json and one server/data/<area>.csv per area. Each CSV has one row per day
from 1976-01-01, in order and with no gaps, so the row number is the date.

Missing temperatures are filled from the most similar other area, shifted by the usual difference between
the two in that month. Missing rain and snow stay blank.
"""
import json, pathlib, re, sys
import pandas as pd

src = pathlib.Path(sys.argv[1])
out = pathlib.Path(__file__).resolve().parent.parent / "server" / "data"
COLS = {"precip_mm": "rain_mm", "tmax_c": "high_c", "tmin_c": "low_c", "snow_on_ground_cm": "snow_cm"}

daily = pd.read_csv(src / "all_cities_daily.csv", usecols=["date", "city", *COLS], parse_dates=["date"])
days = pd.date_range("1976-01-01", daily.date.max())
# Snow depth is only trustworthy as a stop rule where it was regularly measured in the last 30 years.
recent = daily[daily.date >= "1996-01-01"]
snow_share = recent.groupby("city").snow_on_ground_cm.apply(lambda s: s.notna().mean())


def fill_from_similar(col):
    """Days x areas table of one temperature, with gaps filled from the other areas."""
    table = daily.pivot(index="date", columns="city", values=col).reindex(days)
    filled = table.copy()
    month = table.index.month
    for city in table:
        others = table.drop(columns=city)
        spread = others.sub(table[city], axis=0).std()
        for other in spread.sort_values().index:
            shift = (table[city] - table[other]).groupby(month).transform("mean")
            filled[city] = filled[city].fillna(table[other] + shift)
    return filled


temps = {col: fill_from_similar(col) for col in ("tmax_c", "tmin_c")}

areas = []
for city, rows in daily.groupby("city"):
    slug = re.sub(r"[^a-z]+", "-", city.lower()).strip("-")
    table = rows.set_index("date").reindex(days)[list(COLS)]
    for col, filled in temps.items():
        table[col] = filled[city]
    table = table.rename(columns=COLS).round(1)
    table.to_csv(out / f"{slug}.csv", index=False, float_format="%g")
    areas.append({"id": slug, "name": city, "snowRecordPct": round(100 * float(snow_share[city]))})
rain = daily[daily.precip_mm.notna()].groupby("date").size()
# Last day on which most areas have rain recorded; later three-month windows are not finished yet.
through = rain[rain >= 13].index.max()
(out / "areas.json").write_text(json.dumps({"firstDay": "1976-01-01", "completeThrough": str(through.date()), "areas": areas}, indent=1) + "\n")
print(through, *areas, sep="\n")
