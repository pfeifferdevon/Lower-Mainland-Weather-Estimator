import { useEffect, useRef, useState } from "react";
import { SITE_TYPES, WORK_TYPES } from "../../shared/defaults.ts";
import { isIsoDate, toDay, toIso } from "../../shared/dates.ts";
import { LIMITS } from "../../shared/estimate.ts";
import type { AreaIndex, AreaSummary, Estimate, ForecastSpan, SiteType, WorkType } from "../../shared/types.ts";
import accuracy from "./accuracy.json";
import { getAreas, getComparison, getEstimate } from "./api.ts";
import { dayName, days, fullDate, monthYear } from "./format.ts";
import { Limits } from "./Limits.tsx";
import { SeasonGrid } from "./SeasonGrid.tsx";
import { isDefault, load, save, toRequest, type Settings } from "./settings.ts";
import { Slider } from "./Slider.tsx";

const PRESETS = [
  [4, "4 weeks"],
  [13, "3 months"],
  [26, "6 months"],
  [52, "1 year"],
] as const;

/** Average miss of the typical figure in tests on past years at the default limits, read between the tested lengths. */
function testedMiss(type: WorkType, weeks: number): number {
  const miss = accuracy.missedDays[type];
  const i = accuracy.weeks.findIndex((w) => w >= weeks);
  const hi = accuracy.weeks[i]!;
  if (hi === weeks || i === 0) return miss[i]!;
  const lo = accuracy.weeks[i - 1]!;
  return miss[i - 1]! + ((miss[i]! - miss[i - 1]!) * (weeks - lo)) / (hi - lo);
}

export function App() {
  const [settings, setSettings] = useState<Settings>(load);
  const [index, setIndex] = useState<AreaIndex | null>(null);
  const [result, setResult] = useState<Estimate | null>(null);
  const [compared, setCompared] = useState<AreaSummary[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const change = (part: Partial<Settings>) => setSettings((s) => ({ ...s, ...part }));

  useEffect(() => {
    getAreas().then(setIndex, (e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    save(settings);
    const stop = new AbortController();
    // A short wait keeps a slider drag from sending a request for every step.
    const timer = setTimeout(async () => {
      const req = toRequest(settings);
      try {
        setResult(await getEstimate(req, stop.signal));
        setError("");
        setCompared(await getComparison(req, stop.signal));
      } catch (e) {
        if (!stop.signal.aborted) setError((e as Error).message);
      }
    }, 60);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [settings]);

  const area = index?.areas.find((a) => a.id === settings.area);
  const { job } = settings;
  const setJob = (part: Partial<Settings["job"]>) => change({ job: { ...job, ...part } });

  return (
    <>
      <header>
        <h1>Workable days</h1>
        <p>How many days will the weather let a crew work, anywhere in the Lower Mainland?</p>
        <form className="picks" onSubmit={(e) => e.preventDefault()}>
          <label className="wide">
            Area
            <select id="area" value={settings.area} onChange={(e) => change({ area: e.target.value })}>
              {index?.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label>
            Type of work
            <select id="work-type" value={settings.workType} onChange={(e) => change({ workType: e.target.value as WorkType })}>
              {(Object.keys(WORK_TYPES) as WorkType[]).map((t) => <option key={t} value={t}>{WORK_TYPES[t].label}</option>)}
            </select>
          </label>
          <StartDate value={settings.start} onChange={(start) => change({ start })} />
          <label>
            Work week
            <select id="work-week" value={job.workWeek} onChange={(e) => setJob({ workWeek: Number(e.target.value) as 5 | 6 | 7 })}>
              <option value={5}>Monday to Friday</option>
              <option value={6}>Monday to Saturday</option>
              <option value={7}>Every day</option>
            </select>
          </label>
          <label>
            Type of site
            <select id="site" value={job.site} onChange={(e) => setJob({ site: e.target.value as SiteType })}>
              {(Object.keys(SITE_TYPES) as SiteType[]).map((t) => <option key={t} value={t}>{SITE_TYPES[t]}</option>)}
            </select>
          </label>
        </form>
        <Length settings={settings} onChange={(weeks) => change({ weeks })} />
        <ForecastChoice settings={settings} span={index?.forecast ?? null} onChange={(useForecast) => change({ useForecast })} />
        <SeasonalChoice on={settings.useSeasonal} result={result} onChange={(useSeasonal) => change({ useSeasonal })} />
      </header>

      <Limits settings={settings} area={area} heatDaysLost={result?.lostBy.heat} change={change} />

      <Results result={result} settings={settings} areaName={area?.name ?? ""} />
      {error && <p className="error" role="alert">{error}</p>}

      <main>
        <button type="button" className="show" aria-expanded={open} aria-controls="data" onClick={() => setOpen(!open)}>
          {open ? "Hide the Data" : "Show the Data"}
        </button>
        <div id="data" hidden={!open}>
          {open && result && (
            <div className="findings">
              <ForecastDays result={result} />
              <SeasonalNote result={result} paving={settings.workType === "paving"} />
              <SeasonGrid estimate={result} workWeek={job.workWeek} />
              <div className="two">
                <Reasons result={result} />
                <Finish result={result} needed={settings.workNeeded} onChange={(workNeeded) => change({ workNeeded })} />
              </div>
              <Areas rows={compared} index={index} chosen={settings.area} pick={(id) => change({ area: id })} />
              <SeasonTable result={result} />
              <About settings={settings} throughYear={index?.completeThrough.slice(0, 4) ?? ""} />
            </div>
          )}
          {open && !result && <p className="loading">Loading 50 years of daily weather…</p>}
        </div>
      </main>
    </>
  );
}

function Length({ settings: s, onChange }: { settings: Settings; onChange: (weeks: number) => void }) {
  const end = toIso(toDay(s.start) + s.weeks * 7 - 1);
  return (
    <section className="length" aria-labelledby="length-title">
      <div>
        <h2 id="length-title">How far ahead?</h2>
        <p>{fullDate(s.start)} to {fullDate(end)}</p>
      </div>
      <div className="pair" role="radiogroup" aria-label="Common lengths">
        {PRESETS.map(([weeks, text]) => (
          <label key={weeks}>
            <input type="radio" name="length" id={`length-${weeks}`} checked={s.weeks === weeks} onChange={() => onChange(weeks)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
      <Slider id="weeks" label="Or set the number of weeks" unit="" range={LIMITS.weeks} value={s.weeks} onChange={onChange} />
    </section>
  );
}

/** Says whether the forecast reaches the chosen dates, and lets the user leave it out. */
function ForecastChoice({ settings: s, span, onChange }: { settings: Settings; span: ForecastSpan | null; onChange: (on: boolean) => void }) {
  if (!span) return null;
  const end = toIso(toDay(s.start) + s.weeks * 7 - 1);
  const from = s.start > span.from ? s.start : span.from;
  const to = end < span.to ? end : span.to;
  if (from > to) {
    return <p className="forecast-choice">Your dates are outside Environment Canada's 10-day forecast ({fullDate(span.from)} to {fullDate(span.to)}).</p>;
  }
  return (
    <label className="forecast-choice">
      <input id="use-forecast" type="checkbox" checked={s.useForecast} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>Use Environment Canada's 10-day forecast</strong>
        {" "}for {fullDate(from)} to {fullDate(to)}.
      </span>
    </label>
  );
}

function SeasonalChoice({ on, result: r, onChange }: { on: boolean; result: Estimate | null; onChange: (on: boolean) => void }) {
  const reach = !on || !r ? "" : r.seasonal ? ` for ${fullDate(r.seasonal.from)} to ${fullDate(r.seasonal.to)}.` : ". It doesn't reach your dates yet.";
  return (
    <label className="forecast-choice">
      <input id="use-seasonal" type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>Use Environment Canada's seasonal forecast (CanSIPS)</strong>
        {reach} It adjusts what past seasons show.
      </span>
    </label>
  );
}

/** Says which forecasts the result uses, or nothing when it comes from past seasons alone. */
function sources(r: Estimate): string {
  const parts = [
    r.forecast && `10-day forecast to ${fullDate(r.forecast.to)}`,
    r.seasonal && `seasonal forecast (CanSIPS) ${r.forecast ? "from then" : `from ${fullDate(r.seasonal.from)}`} to ${fullDate(r.seasonal.to)}`,
  ].filter(Boolean);
  return parts.length ? `Past seasons, adjusted with Environment Canada's ${parts.join(" and its ")}.` : "";
}

function StartDate({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  // Keeps half-typed dates in the box without sending them on.
  const [text, setText] = useState(value);
  return (
    <label>
      Start date
      <input
        id="start" type="date" value={text} min="1996-01-01" max="2099-12-31"
        onChange={(e) => {
          setText(e.target.value);
          if (isIsoDate(e.target.value) && e.target.value >= "1996-01-01" && e.target.value <= "2099-12-31") onChange(e.target.value);
        }}
        onBlur={() => setText(value)}
      />
    </label>
  );
}

function Results({ result: r, settings, areaName }: { result: Estimate | null; settings: Settings; areaName: string }) {
  const box = useRef<HTMLElement>(null);
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([seen]) => setPassed(!seen!.isIntersecting && seen!.boundingClientRect.top < 0));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  if (!r) return <section className="result" ref={box} aria-label="Estimate" />;
  // Taken from the rounded figures, so the numbers on screen add up.
  const half = (n: number) => Math.round(n * 2) / 2;
  const typical = half(r.typical);
  const cautious = half(r.cautious);
  const share = (n: number) => `${(n / r.workingDays) * 100}%`;
  const dates = `${fullDate(r.start)} to ${fullDate(r.end)}`;
  const text = [
    `${WORK_TYPES[settings.workType].label}, ${areaName}, ${dates}`,
    `Typical: ${typical} of ${r.workingDays} working days are workable.`,
    `Conservative estimate: ${cautious} workable days or more (true in 8 of 10 ${r.forecast || r.seasonal ? "outcomes" : "past seasons"}).`,
    ...(sources(r) ? [sources(r)] : []),
    `Public holidays are not taken out.`,
  ].join("\n");
  return (
    <>
      <section className="result" ref={box} aria-label="Estimate" aria-live="polite">
        <div className="result-main">
          <b>{typical}</b>
          <p>
            <strong>workable days out of {r.workingDays}</strong>
            <span>in a typical season, {dates}</span>
          </p>
        </div>
        <div className="result-side">
          <p><b>{cautious}</b><span><strong>Conservative estimate</strong>The low-end number of workable days to expect. {r.forecast || r.seasonal ? "8 in 10 outcomes have" : "8 in 10 past seasons had"} this many or more.</span></p>
          <p><b>{r.workingDays - typical}</b><span><strong>Days lost to weather</strong>In a typical season. The conservative estimate allows for {r.workingDays - cautious}.</span></p>
        </div>
        <div className="gauge" aria-hidden="true">
          <i style={{ width: share(typical) }} />
          <u style={{ left: share(cautious) }} />
        </div>
        <div className="result-foot">
          <p>
            {r.actual && <strong>These dates have passed: {days(r.actual.workable)} days were workable. The estimate uses only the years before them. </strong>}
            {sources(r) && <strong>{sources(r)} Past seasons alone give {half(r.history.typical)} typical and {half(r.history.cautious)} conservative. </strong>}
            The bar shows the typical share of days, and the line on it marks the conservative estimate. Public holidays are not taken out.
          </p>
          <Copy text={text} />
        </div>
      </section>
      {passed && (
        <div className="bar">
          <p><b>{typical}</b><span>typical workable days, of {r.workingDays}</span></p>
          <p><b>{cautious}</b><span>conservative estimate of workable days</span></p>
          <p className="when">{dates}</p>
        </div>
      )}
    </>
  );
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy");
    }
    setTimeout(() => setCopied(""), 2000);
  };
  return <button type="button" onClick={copy}>{copied || "Copy result"}</button>;
}

function ForecastDays({ result: r }: { result: Estimate }) {
  if (!r.forecast) return null;
  return (
    <section>
      <h2>Days covered by the forecast</h2>
      <p>The chance that your limits allow work on each working day, from Environment Canada's 21 forecast runs. A day that can only be half worked counts as half. The filled top of each bar is the chance of losing the day.</p>
      <ul className="forecast-days">
        {r.forecast.days.map((d) => (
          <li key={d.date}>
            <span>{dayName(d.date)}</span>
            <b>{Math.round(d.workable * 100)}%</b>
            <span className="tube" aria-hidden="true"><i style={{ height: `${d.workable * 100}%` }} /></span>
            <small>{Math.round(d.rain)} mm rain<br />High {Math.round(d.high)} °C</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SeasonalNote({ result: r, paving }: { result: Estimate; paving: boolean }) {
  if (!r.seasonal) return null;
  const { issue, from, to, rainPct, warmer, days: moved } = r.seasonal;
  const n = Math.abs(moved).toFixed(1);
  const degrees = Math.abs(warmer).toFixed(1);
  return (
    <section>
      <h2>What the seasonal forecast changes</h2>
      <p>
        <strong>It {n === "0.0" ? "leaves the count as it is" : `${moved > 0 ? "adds" : "takes away"} ${n} workable ${n === "1.0" ? "day" : "days"}`}.</strong> The{" "}
        {monthYear(issue)} CanSIPS forecast expects {Math.round(rainPct)}% of normal rain from {fullDate(from)} to {fullDate(to)}
        {degrees === "0.0" ? ", with normal temperatures" : `, and ${degrees} °C ${warmer > 0 ? "warmer" : "colder"} than normal`}. Normal is the average of its forecasts for 1991 to 2020.
        {!paving && " Temperature only changes the count for paving."}
      </p>
    </section>
  );
}

function Reasons({ result: r }: { result: Estimate }) {
  const rows = [
    ["Rain or wet ground", r.lostBy.rain, "--rain"],
    ["Cold or snow", r.lostBy.cold, "--cold"],
    ["Heat", r.lostBy.heat, "--heat"],
  ] as const;
  const top = Math.max(...rows.map((x) => x[1]), 1);
  return (
    <section>
      <h2>What stops work</h2>
      <p>Average days lost over these dates.</p>
      <ul className="bars">
        {rows.map(([name, v, colour]) => (
          <li key={name}>
            <span>{name}</span>
            <b>{v.toFixed(1)}</b>
            {v > 0 && <i style={{ width: `${(v / top) * 100}%`, background: `var(${colour})` }} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Finish({ result: r, needed, onChange }: { result: Estimate; needed: number; onChange: (n: number) => void }) {
  const show = (d: string | null) => (d ? fullDate(d) : `After ${fullDate(r.end)}`);
  return (
    <section>
      <h2>When would a job finish?</h2>
      <Slider id="needed" label="Days of work it needs" unit="" range={[LIMITS.workNeeded[0], r.workingDays]} value={Math.min(needed, r.workingDays)} onChange={onChange} />
      <dl>
        <div><dt>Typical finish</dt><dd>{show(r.finish.typical)}</dd></div>
        <div><dt>Conservative finish, met in 8 of 10 {r.forecast || r.seasonal ? "outcomes" : "past seasons"}</dt><dd>{show(r.finish.cautious)}</dd></div>
      </dl>
    </section>
  );
}

function Areas({ rows, index, chosen, pick }: { rows: AreaSummary[]; index: AreaIndex | null; chosen: string; pick: (id: string) => void }) {
  if (!rows.length || !index) return null;
  const name = new Map(index.areas.map((a) => [a.id, a.name]));
  const sorted = [...rows].sort((a, b) => b.typical - a.typical);
  return (
    <section>
      <h2>Every area at these limits</h2>
      <p>The bar is the typical number of workable days and the line on it is the conservative estimate. Choose an area to open it.</p>
      <ol className="areas">
        {sorted.map((a) => (
          <li key={a.area}>
            <button type="button" aria-pressed={a.area === chosen} onClick={() => pick(a.area)}>
              <span>{name.get(a.area)}</span>
              <span className="track">
                <i style={{ width: `${(a.typical / a.workingDays) * 100}%` }} />
                <u style={{ left: `${(a.cautious / a.workingDays) * 100}%` }} />
              </span>
              <b>{days(a.typical)} <small>/ {days(a.cautious)}</small></b>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SeasonTable({ result: r }: { result: Estimate }) {
  return (
    <details>
      <summary>Season counts as a table</summary>
      <table>
        <thead><tr><th>Start year</th><th>Workable</th><th>Lost to rain</th><th>Lost to cold</th><th>Lost to heat</th></tr></thead>
        <tbody>
          {[...r.seasons].reverse().map((s) => (
            <tr key={s.year}>
              <td>{s.year}</td><td>{days(s.workable)}</td><td>{days(s.lostBy.rain)}</td><td>{days(s.lostBy.cold)}</td><td>{days(s.lostBy.heat)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function About({ settings, throughYear }: { settings: Settings; throughYear: string }) {
  return (
    <section className="about">
      <h2>How far to trust this</h2>
      <p>
        The tool takes the same dates in the last 30 years with good records, applies your limits to each day, and counts. It predicts how
        many days will be lost, not which ones.
      </p>
      <p>
        The next 10 days use Environment Canada's global ensemble forecast, 21 runs corrected for each area. Checked against stations from
        November 26 to December 25, 2026, it beat past seasons for 10 days and did not after that, so it stops there. One wet month is a short test, and the corrections may need refitting for summer.
      </p>
      <p>
        After that, Environment Canada's seasonal forecast (CanSIPS) moves the count up or down for up to four months. Rain moves every type of
        work, and temperature moves paving too. For three-month estimates in 2026 it cut the average miss from 2.0 to 1.9 days for pipe and
        earthworks, 2.9 to 2.5 for concrete and 6.2 to 3.9 for paving. Over 1990 to 2020 the gain was much smaller, at 0.2 days for paving and
        less than 0.1 for the others.
      </p>
      <p>
        In tests on past years, the typical figure for {WORK_TYPES[settings.workType].label.toLowerCase()} missed by about{" "}
        {days(testedMiss(settings.workType, settings.weeks))} days on average over {settings.weeks} {settings.weeks === 1 ? "week" : "weeks"}, at the default limits.{!isDefault(settings) && " You have changed the limits, so take that as a guide only."}
      </p>
      <p>Public holidays are not taken out. Weather records are from Environment and Climate Change Canada, 1976 to {throughYear}.</p>
    </section>
  );
}
