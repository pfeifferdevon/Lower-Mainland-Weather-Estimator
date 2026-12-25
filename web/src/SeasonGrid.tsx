import { useEffect, useMemo, useRef, useState } from "react";
import { sameDayIn, toDay, weekday } from "../../shared/dates.ts";
import type { Estimate, Season } from "../../shared/types.ts";
import { days, longDay, monthOf } from "./format.ts";

const LEFT = 44;
const RIGHT = 40;
const TOP = 22;
const ROW = 12;
const GAP = 24;

const MEANING: Record<string, string> = {
  w: "Workable", r: "Lost to rain", a: "Part lost, day after heavy rain", p: "Lost to rain the day before", s: "Site shut after heavy rain", c: "Too cold",
  f: "Overnight frost", n: "Snow on the ground", h: "Too hot", x: "No weather record",
};
const COLOUR: Record<string, string> = {
  w: "--ok", r: "--rain", a: "--rain", p: "--rain", s: "--rain", c: "--cold", f: "--cold", n: "--cold", h: "--heat", x: "--gap",
};

interface Row { season: Season; y: number }
interface Hover { x: number; y: number; season: Season; index: number }

export function SeasonGrid({ estimate: e, workWeek }: { estimate: Estimate; workWeek: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [theme, setTheme] = useState(0);
  const [byYear, setByYear] = useState(false);
  const [hover, setHover] = useState<Hover | null>(null);

  const { rows, marks, height } = useMemo(() => {
    const list = [...e.seasons].sort((a, b) => (byYear ? b.year - a.year : a.workable - b.workable || a.year - b.year));
    // Sorted from worst to best, the cautious and typical figures sit between two rows.
    const cuts = byYear
      ? []
      : [
          { after: Math.round((list.length + 1) * 0.2), text: `Conservative: ${days(e.history.cautious)} days. 8 in 10 seasons had this many or more` },
          { after: Math.round(list.length / 2), text: `Typical: ${days(e.history.typical)} days. Half did better, half worse` },
        ];
    let y = TOP;
    const placed: Row[] = [];
    const lines: { y: number; text: string }[] = [];
    list.forEach((season, i) => {
      placed.push({ season, y });
      y += ROW;
      const cut = cuts.find((c) => c.after === i + 1);
      if (cut) {
        lines.push({ y, text: cut.text });
        y += GAP;
      }
    });
    return { rows: placed, marks: lines, height: y + 2 };
  }, [e, byYear]);

  useEffect(() => {
    const el = canvas.current!;
    const size = new ResizeObserver(() => setWidth(el.clientWidth));
    size.observe(el);
    const repaint = () => setTheme((t) => t + 1);
    const root = new MutationObserver(repaint);
    root.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", repaint);
    document.fonts.ready.then(repaint);
    return () => {
      size.disconnect();
      root.disconnect();
      dark.removeEventListener("change", repaint);
    };
  }, []);

  const n = e.workingDays;
  const cell = (width - LEFT - RIGHT) / n;
  // Days too narrow to see are drawn a week at a time.
  const weekly = width > 0 && cell < 3.5;

  useEffect(() => {
    const el = canvas.current!;
    if (!width) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = Math.round(width * ratio);
    el.height = Math.round(height * ratio);
    const g = el.getContext("2d")!;
    g.scale(ratio, ratio);
    const probe = getComputedStyle(el);
    // Resolve light-dark() tokens to plain colours the canvas can paint.
    const paint = new Map<string, string>();
    const swatch = document.createElement("i");
    el.parentElement!.append(swatch);
    const colour = (token: string) => {
      let c = paint.get(token);
      if (!c) {
        swatch.style.color = `var(${token})`;
        paint.set(token, (c = getComputedStyle(swatch).color));
      }
      return c;
    };
    const font = probe.fontFamily;
    g.textBaseline = "middle";

    // Month names along the top, at the first working day of each month.
    g.font = `500 13px ${font}`;
    g.fillStyle = colour("--soft");
    const start = toDay(e.start);
    const months: { name: string; x: number }[] = [];
    let col = 0;
    for (let k = 0; k < e.byWeek.length * 7; k++) {
      if (weekday(start + k) >= workWeek) continue;
      const name = monthOf(start + k);
      if (name !== months.at(-1)?.name) months.push({ name, x: LEFT + col * cell });
      col++;
    }
    // A short first month gives way to the full one after it.
    if (months[1] && months[1].x - months[0]!.x < 34) months.shift();
    let lastX = -99;
    for (const { name, x } of months) {
      if (x - lastX < 34 || (months.length > 1 && x > width - RIGHT - 20)) continue;
      g.fillText(name, x, 9);
      lastX = x;
    }

    const gapX = cell > 5 ? 1 : 0.5;
    for (const { season, y } of rows) {
      g.font = `400 12px ${font}`;
      g.fillStyle = colour("--soft");
      g.textAlign = "left";
      g.fillText(String(season.year), 0, y + ROW / 2);
      g.textAlign = "right";
      g.fillStyle = colour("--ink");
      g.font = `600 12px ${font}`;
      g.fillText(days(season.workable), width, y + ROW / 2);
      g.textAlign = "left";
      if (weekly) {
        const wide = cell * workWeek;
        const tall = ROW - 1.5;
        for (let k = 0; k * workWeek < season.days.length; k++) {
          const week = season.days.slice(k * workWeek, (k + 1) * workWeek);
          const x = LEFT + k * wide;
          const known = [...week].filter((c) => c !== "x").length;
          g.fillStyle = colour(known ? "--ok" : "--gap");
          g.fillRect(x, y, wide - 1, tall);
          let base = y + tall;
          for (const token of ["--rain", "--cold", "--heat"]) {
            let lost = 0;
            for (const c of week) if (COLOUR[c] === token) lost += c === "a" ? 0.5 : 1;
            const h = known ? (lost / known) * tall : 0;
            base -= h;
            g.fillStyle = colour(token);
            g.fillRect(x, base, wide - 1, h);
          }
        }
        continue;
      }
      for (let i = 0; i < season.days.length; i++) {
        const code = season.days[i]!;
        const x = LEFT + i * cell;
        if (code === "a") {
          g.fillStyle = colour("--ok");
          g.fillRect(x, y, cell - gapX, ROW - 1.5);
          g.fillStyle = colour("--rain");
          g.fillRect(x, y + (ROW - 1.5) / 2, cell - gapX, (ROW - 1.5) / 2);
        } else {
          g.fillStyle = colour(COLOUR[code]!);
          g.fillRect(x, y, cell - gapX, ROW - 1.5);
        }
      }
    }
    for (const m of marks) {
      g.fillStyle = colour("--ink");
      g.fillRect(0, m.y + 1, width, 1.5);
      g.font = `600 13px ${font}`;
      g.fillText(m.text, 0, m.y + 13, width);
    }
    swatch.remove();
  }, [width, height, rows, marks, theme, e, cell, weekly, workWeek]);

  const find = (ev: React.PointerEvent) => {
    const box = canvas.current!.getBoundingClientRect();
    const x = ev.clientX - box.left;
    const y = ev.clientY - box.top;
    const row = rows.find((r) => y >= r.y && y < r.y + ROW);
    const index = Math.floor((x - LEFT) / cell);
    setHover(row && index >= 0 && index < n ? { x, y: row.y + ROW, season: row.season, index } : null);
  };

  return (
    <figure className="grid-figure">
      <figcaption>
        <div>
          <h2>The same dates in {e.seasons.length} past seasons</h2>
          <p>
            Each row is one season and each cell is one working {weekly ? "week, filled by the share of it that was lost" : "day"}. The number
            on the right is how many days were workable.
            {(e.forecast || e.seasonal) && " These are the seasons as they happened, so their figures differ a little from the result, which also uses the forecasts."}
          </p>
        </div>
        <div className="pair" role="radiogroup" aria-label="Order of seasons">
          {([[false, "Worst first"], [true, "By year"]] as const).map(([v, text]) => (
            <label key={text}>
              <input type="radio" name="order" id={`order-${v ? "year" : "worst"}`} checked={byYear === v} onChange={() => setByYear(v)} />
              <span>{text}</span>
            </label>
          ))}
        </div>
      </figcaption>
      <ul className="key">
        <li><i style={{ background: "var(--ok)" }} />Workable</li>
        <li><i style={{ background: "var(--rain)" }} />Rain or wet ground</li>
        {!weekly && <li><i style={{ background: "linear-gradient(var(--ok) 50%, var(--rain) 50%)" }} />Part lost, day after</li>}
        <li><i style={{ background: "var(--cold)" }} />Cold or snow</li>
        <li><i style={{ background: "var(--heat)" }} />Heat</li>
        <li><i style={{ background: "var(--gap)" }} />No record</li>
      </ul>
      <div className="canvas-box">
        <canvas
          ref={canvas} role="img" style={{ height }}
          aria-label={`Workable and lost days in ${e.seasons.length} past seasons. The table below holds the same counts.`}
          onPointerMove={find} onPointerDown={find} onPointerLeave={() => setHover(null)}
        />
        {hover && <Tip hover={hover} start={e.start} workWeek={workWeek} width={width} weekly={weekly} />}
      </div>
      <Weeks estimate={e} workWeek={workWeek} width={width - LEFT - RIGHT} />
    </figure>
  );
}

function Tip({ hover, start, workWeek, width, weekly }: { hover: Hover; start: string; workWeek: number; width: number; weekly: boolean }) {
  const { season } = hover;
  const index = weekly ? hover.index - (hover.index % workWeek) : hover.index;
  let day = sameDayIn(season.year, start) - 1;
  for (let left = index; left >= 0; ) if (weekday(++day) < workWeek) left--;
  const place = { left: Math.min(Math.max(hover.x - 90, 0), Math.max(0, width - 190)), top: hover.y + 4 };
  if (weekly) {
    const week = [...season.days.slice(index, index + workWeek)];
    const known = week.filter((c) => c !== "x").length;
    const kept = week.reduce((t, c) => t + (c === "w" ? 1 : c === "a" ? 0.5 : 0), 0);
    return (
      <div className="tip" style={place}>
        <strong>{known ? `${kept} of ${known} days workable` : MEANING.x}</strong>
        <span>From {longDay(day)}</span>
      </div>
    );
  }
  const rain = season.rain[index];
  const high = season.high[index];
  return (
    <div className="tip" style={place}>
      <strong>{MEANING[season.days[index]!]}</strong>
      <span>{longDay(day)}</span>
      <span>
        {rain == null ? "Rain not recorded" : `${rain} mm rain`}
        {high == null ? "" : `, high ${high} °C`}
      </span>
    </div>
  );
}

function Weeks({ estimate: e, workWeek, width }: { estimate: Estimate; workWeek: number; width: number }) {
  // Label only as many weeks as there is room for.
  const every = Math.max(1, Math.ceil((28 * e.byWeek.length) / Math.max(width, 1)));
  return (
    <div className="weeks">
      <h3>Average workable days in each week, out of {workWeek}</h3>
      <div className="week-bars" style={{ marginLeft: LEFT, marginRight: RIGHT, gridTemplateColumns: `repeat(${e.byWeek.length}, 1fr)` }}>
        {e.byWeek.map((v, i) => (
          <div key={i}>
            <div className="week-track"><i style={{ height: `${(v / workWeek) * 100}%` }} /></div>
            <span>{i % every === 0 ? v.toFixed(1) : ""}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
