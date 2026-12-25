import type { ReactNode } from "react";

interface Props {
  id: string;
  label: string;
  value: number;
  range: readonly [number, number];
  step?: number;
  unit: string;
  onChange: (v: number) => void;
  /** Leave out for a rule that can't be switched off. */
  on?: boolean;
  onToggle?: (on: boolean) => void;
  children?: ReactNode;
}

export function Slider({ id, label, value, range, step = 1, unit, onChange, on = true, onToggle, children }: Props) {
  const pct = ((value - range[0]) / (range[1] - range[0])) * 100;
  return (
    <div className={on ? "slider" : "slider off"}>
      <div className="slider-head">
        {onToggle ? (
          <label className="check">
            <input id={`${id}-on`} type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
            <span>{label}</span>
          </label>
        ) : (
          <label htmlFor={id}>{label}</label>
        )}
        <output htmlFor={id}>{on ? `${value}${unit}` : "Off"}</output>
      </div>
      {on && (
        <>
          <input
            id={id} type="range" min={range[0]} max={range[1]} step={step} value={value}
            aria-label={label} aria-valuetext={`${value}${unit}`}
            style={{ "--fill": `${pct}%` } as React.CSSProperties}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          {children}
        </>
      )}
    </div>
  );
}
