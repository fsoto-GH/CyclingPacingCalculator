/**
 * How long ago a stop's hours were confirmed, for the Race Sheet's
 * "Hours checked 4 mo ago" note. Hours change with the seasons, so an old
 * check is worth a second look before the race.
 */
import type { RestStopForm } from "../types";

/** Checks older than this get a note on the Race Sheet. */
export const HOURS_STALE_DAYS = 90;

const DAY_MS = 86_400_000;

function ago(days: number): string {
  if (days < 60) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months} mo ago`;
  const years = Math.floor(days / 365.25);
  return `${years} yr${years === 1 ? "" : "s"} ago`;
}

/**
 * The note to show beside a stop's hours, or null when its check is recent.
 * Stops from Google with no check date say so (Check for changes can fix
 * that); typed-in stops with no date get no note.
 */
export function hoursCheckNote(
  stop: Pick<RestStopForm, "hoursCheckedAt" | "googlePlaceId">,
  now: Date = new Date(),
): string | null {
  const t = stop.hoursCheckedAt ? Date.parse(stop.hoursCheckedAt) : NaN;
  if (Number.isNaN(t)) return stop.googlePlaceId ? "Hours not checked" : null;
  const days = Math.floor((now.getTime() - t) / DAY_MS);
  return days > HOURS_STALE_DAYS ? `Hours checked ${ago(days)}` : null;
}
