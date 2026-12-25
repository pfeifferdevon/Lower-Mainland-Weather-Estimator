import { toDay } from "../../shared/dates.ts";

const fmt = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", ...o });
  return (day: number) => f.format(new Date(day * 86_400_000));
};
const full = fmt({ day: "numeric", month: "short", year: "numeric" });
const long = fmt({ weekday: "short", day: "numeric", month: "short", year: "numeric" });
export const monthOf = fmt({ month: "short" });
export const shortDate = fmt({ day: "numeric", month: "short" });
export const fullDate = (iso: string) => full(toDay(iso));
const named = fmt({ weekday: "short", day: "numeric", month: "short" });
export const dayName = (iso: string) => named(toDay(iso));
const monthNamed = fmt({ month: "long", year: "numeric" });
/** "2026-12" as "December 2026". */
export const monthYear = (month: string) => monthNamed(toDay(`${month}-01`));
export const longDay = long;
/** Counts show whole or half days. */
export const days = (n: number) => String(Math.round(n * 2) / 2);
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
