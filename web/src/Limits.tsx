import { WORK_TYPES } from "../../shared/defaults.ts";
import { LIMITS } from "../../shared/estimate.ts";
import { fullDayMm } from "../../shared/rain.ts";
import type { Area, Rules } from "../../shared/types.ts";
import { isDefault, type Settings } from "./settings.ts";
import { Slider } from "./Slider.tsx";

interface Props {
  settings: Settings;
  area: Area | undefined;
  /** Average days lost to heat, once there is an estimate. */
  heatDaysLost: number | undefined;
  change: (s: Partial<Settings>) => void;
}

export function Limits({ settings, area, heatDaysLost, change }: Props) {
  const type = settings.workType;
  const r = settings.limits[type];
  const { note } = WORK_TYPES[type];
  const setRules = (rules: Rules) => change({ limits: { ...settings.limits, [type]: rules } });
  /** Props that connect one rule to its slider and its on/off box. */
  const rule = <K extends "rain" | "dayAfter" | "cold" | "frost" | "snow" | "heat">(key: K, field: keyof Rules[K]) => ({
    id: key,
    on: r[key].on,
    range: LIMITS[key],
    value: r[key][field] as number,
    onToggle: (on: boolean) => setRules({ ...r, [key]: { ...r[key], on } }),
    onChange: (v: number) => setRules({ ...r, [key]: { ...r[key], [field]: v } }),
  });

  return (
    <section className="limits" aria-labelledby="limits-title">
      <div className="limits-head">
        <h2 id="limits-title">Work stops when</h2>
        <button type="button" className="link" disabled={isDefault(settings)} onClick={() => setRules(WORK_TYPES[type].rules)}>
          Reset limits
        </button>
      </div>
      {note && <p className="note">{note}</p>}

      <div className="limit-grid">
        <Slider {...rule("rain", "mm")} label="Rain reaches" unit=" mm">
          <div className="pair" role="radiogroup" aria-label="Hours of rain to count">
            {([["work", "4 am to 8 pm"], ["day", "All 24 hours"]] as const).map(([w, text]) => (
              <label key={w}>
                <input
                  type="radio" name="rain-window" id={`rain-${w}`} checked={r.rain.window === w}
                  onChange={() => setRules({ ...r, rain: { ...r.rain, window: w } })}
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
          {r.rain.window === "work" && (
            <p className="hint">
              The 50-year record only has full-day totals, so this is counted as {fullDayMm(r.rain.mm, "work")} mm or more in 24 hours. The
              two happen equally often.
            </p>
          )}
        </Slider>

        <Slider {...rule("dayAfter", "mm")} label="Rain from prior day exceeds" unit=" mm">
          <p className="hint">
            {r.dayAfter.stops ? "Counts as a full day lost." : "Counts as half a day lost, since crews work about half of these days."}
          </p>
        </Slider>
        <Slider {...rule("cold", "high")} label={r.cold.below ? "Daytime high below" : "Daytime high at or below"} unit=" °C" />
        <Slider {...rule("frost", "low")} label="Overnight low below" unit=" °C" />
        <Slider {...rule("snow", "cm")} label="Snow on the ground, from" unit=" cm">
          {area && area.snowRecordPct < 50 && (
            <p className="hint">Snow depth was recorded on only {area.snowRecordPct}% of days here, so this misses most snow days.</p>
          )}
        </Slider>
        <Slider {...rule("heat", "high")} label="Daytime high reaches" unit=" °C">
          {heatDaysLost === 0 && (
            <p className="hint">No working day was lost to this much heat on these dates in any past season, so it changes nothing here.</p>
          )}
        </Slider>
        {settings.job.site === "low" && (
          <Slider
            id="low-days" label="Low-lying site: days shut after 25 mm in a day" unit="" range={LIMITS.lowSiteDays} value={settings.job.lowSiteDays}
            onChange={(lowSiteDays) => change({ job: { ...settings.job, lowSiteDays } })}
          />
        )}
      </div>
    </section>
  );
}
