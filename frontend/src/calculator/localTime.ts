/** Local clock times and calendar days in any time zone. */

export const MIN_MS = 60_000;
export const DAY_MS = 86_400_000;

export function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

interface ZoneCache {
  format: Intl.DateTimeFormat;
  /** Offset by UTC day, or null for a day the clocks change. */
  days: Map<number, number | null>;
}

const zones = new Map<string, ZoneCache>();

function zoneCache(tz: string): ZoneCache {
  let zone = zones.get(tz);
  if (!zone) {
    zone = {
      format: new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      }),
      days: new Map(),
    };
    zones.set(tz, zone);
  }
  return zone;
}

function readOffset(zone: ZoneCache, ms: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of zone.format.formatToParts(ms))
    p[type] = Number(value);
  const local = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour % 24,
    p.minute,
    p.second,
  );
  return local - Math.floor(ms / 1000) * 1000;
}

/** Local time minus UTC, in ms. Formatting is slow on a phone, so a day
 *  whose two ends agree is read once. */
function offsetAt(ms: number, tz: string): number {
  const zone = zoneCache(tz);
  const day = Math.floor(ms / DAY_MS);
  let offset = zone.days.get(day);
  if (offset === undefined) {
    const start = readOffset(zone, day * DAY_MS);
    offset = start === readOffset(zone, (day + 1) * DAY_MS) ? start : null;
    zone.days.set(day, offset);
  }
  return offset ?? readOffset(zone, ms);
}

/** Days since 1970-01-01 on the local calendar. */
export function localDay(ms: number, tz: string): number {
  return Math.floor((ms + offsetAt(ms, tz)) / DAY_MS);
}

/**
 * Instants when local clocks read `minutes` past midnight on `day`: usually
 * one, two (earliest first) when the hour repeats in autumn. A time skipped
 * in spring gives the instant that many minutes after the change, as phones do.
 */
export function localInstants(
  day: number,
  minutes: number,
  tz: string,
): number[] {
  const wall = day * DAY_MS + minutes * MIN_MS;
  const before = offsetAt(wall - DAY_MS, tz);
  const after = offsetAt(wall + DAY_MS, tz);
  if (before === after) return [wall - before];
  const valid = [before, after]
    .filter((offset) => offsetAt(wall - offset, tz) === offset)
    .map((offset) => wall - offset)
    .sort((a, b) => a - b);
  return valid.length > 0 ? valid : [wall - before];
}

/** "9:30" → 570; "24:00" → 1440. Null when it isn't a time. */
export function clockMinutes(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && minutes <= 1440 ? minutes : null;
}
