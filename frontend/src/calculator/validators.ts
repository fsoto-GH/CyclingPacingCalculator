import type { DayHoursEntry } from "../types";

/**
 * True when `s` is a plain decimal number: "15", "-0.5", ".5", "2.", "1e3".
 * Surrounding whitespace is ignored. Rejects "", "15 min", "1,5", "Infinity"
 * and anything else `parseFloat` would only partly read.
 */
export function isNumeric(s: string): boolean {
  return /^-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(s.trim());
}

/** `s` as a number when {@link isNumeric}, otherwise NaN. */
export function toNumber(s: string | null | undefined): number {
  return s != null && isNumeric(s) ? Number(s.trim()) : NaN;
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

// "9:00", "09:00" and "09:00:00" all occur: the time input gives HH:MM, the
// default entry holds "0:00" / "24:00", and OSM hours can close at "24:00".
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const CLOSES_RE = /^(([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?|24:00(:00)?)$/;

/** True when one day's opening hours are complete. "24h" and "closed" need no times. */
export function isValidDayHoursEntry(
  entry: DayHoursEntry | undefined,
): boolean {
  if (!entry) return false;
  if (entry.mode === "24h" || entry.mode === "closed") return true;
  if (entry.mode !== "hours") return false;
  return (
    typeof entry.opens === "string" &&
    typeof entry.closes === "string" &&
    TIME_RE.test(entry.opens) &&
    CLOSES_RE.test(entry.closes)
  );
}

/** Hours for a rest stop or intermediate stop: one entry or all seven days. */
export function isValidStopHours(stop: {
  sameHoursEveryDay: boolean;
  allDays: DayHoursEntry;
  perDay: readonly DayHoursEntry[];
}): boolean {
  return stop.sameHoursEveryDay
    ? isValidDayHoursEntry(stop.allDays)
    : Array.isArray(stop.perDay) &&
        stop.perDay.length === 7 &&
        stop.perDay.every((day) => isValidDayHoursEntry(day));
}

const tzCache = new Map<string, boolean>();

/** True when `tz` is an IANA timezone this browser knows. */
export function isValidTimeZone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  const cached = tzCache.get(tz);
  if (cached !== undefined) return cached;
  let ok: boolean;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    ok = true;
  } catch {
    ok = false;
  }
  tzCache.set(tz, ok);
  return ok;
}

/** True for a datetime-local value ("YYYY-MM-DDTHH:MM[:SS]") naming a real date. */
export function isValidLocalDateTime(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(:\d{2}(\.\d+)?)?$/.exec(
    s.trim(),
  );
  if (!m) return false;
  const [, y, mo, d, h, mi] = m.map(Number);
  if (h > 23 || mi > 59) return false;
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}
