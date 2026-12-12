import SunCalc from "suncalc";
import type { SunriseSunsetEntry } from "./weather";

/** Where the rider is at one moment along the course. */
export interface CoursePosition {
  /** UTC milliseconds. */
  ms: number;
  lat: number;
  lon: number;
}

const DAY_MS = 86_400_000;
/** Two events of one type closer than this are the same event. */
const SAME_EVENT_MS = 6 * 3_600_000;
/**
 * A gap also keeps events up to this long before it starts. The next position
 * can put a sunset a little earlier than the last one did, which would drop it
 * between the two gaps; the overlap catches it and the duplicate is removed.
 */
const OVERLAP_MS = 30 * 60_000;

/**
 * Sunrise and sunset as the rider meets them along the course.
 *
 * `positions` is the rider's position over time, sorted by time (the course's
 * 15-minute points). Each gap between two positions takes the sun times at its
 * first position, and keeps an event that falls inside the gap. Rest stops
 * are covered too: the rider stays at the gap's first position.
 *
 * Every time here is a UTC instant and every sun time is worked out from a
 * latitude and longitude, never from a time zone. A course that crosses time
 * zones therefore needs no special handling: an event's instant is right
 * wherever it is, and whoever shows it picks the time zone to show it in.
 *
 * Calendar days come from the instants, a day either side, so an event just
 * before or after UTC midnight is still found. Polar day or night (no sunrise
 * or sunset) adds no event.
 */
export function courseSunEvents(
  positions: CoursePosition[],
): SunriseSunsetEntry[] {
  const events: SunriseSunsetEntry[] = [];
  for (let i = 0; i + 1 < positions.length; i++) {
    const { ms: from, lat, lon } = positions[i];
    const to = positions[i + 1].ms;
    if (!(to > from)) continue;
    for (let day = from - DAY_MS; day <= to + DAY_MS; day += DAY_MS) {
      const t = SunCalc.getTimes(new Date(day), lat, lon);
      for (const [type, date] of [
        ["sunrise", t.sunrise],
        ["sunset", t.sunset],
      ] as const) {
        const ms = date.getTime();
        if (
          Number.isFinite(ms) &&
          ms >= from - (i > 0 ? OVERLAP_MS : 0) &&
          ms < to
        ) {
          events.push({ type, ms });
        }
      }
    }
  }

  // Positions a few minutes apart can each catch the same sunset at the
  // boundary between them; keep the first.
  events.sort((a, b) => a.ms - b.ms);
  return events.filter(
    (e, i) =>
      !events
        .slice(0, i)
        .some((p) => p.type === e.type && e.ms - p.ms < SAME_EVENT_MS),
  );
}

/** How light it is: the sun up, in civil twilight, or below that. */
export type Light = "day" | "dawn" | "dusk" | "dark";

/** Sun altitude at sunrise and sunset (refraction and the sun's radius). */
const HORIZON_DEG = -0.833;
/** Civil twilight ends here; riders need lights below it. */
const CIVIL_DEG = -6;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * How light it is at a place and moment. Works from the sun's altitude, so it
 * needs no time zone and also handles polar day and night.
 */
export function lightAt(ms: number, lat: number, lon: number): Light {
  const alt = (t: number) =>
    SunCalc.getPosition(new Date(t), lat, lon).altitude * RAD_TO_DEG;
  const a = alt(ms);
  if (a >= HORIZON_DEG) return "day";
  if (a < CIVIL_DEG) return "dark";
  return alt(ms + 10 * 60_000) > a ? "dawn" : "dusk";
}
