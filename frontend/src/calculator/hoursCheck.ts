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
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months} mo ago`;
  const years = Math.floor(days / 365.25);
  return `${years} yr${years === 1 ? "" : "s"} ago`;
}

export interface HoursCheckNote {
  text: string;
  /** Old enough (or never done) to be worth a second look. */
  stale: boolean;
  /** When it was checked, for a tooltip; null when it never was. */
  checkedOn: Date | null;
}

/**
 * The note to show beside a stop's hours: how long ago they were checked,
 * flagged as stale past HOURS_STALE_DAYS. Stops from Google with no check
 * date say so (Check for changes can fix that); typed-in stops with no
 * date get no note.
 */
export function hoursCheckNote(
  stop: Pick<RestStopForm, "hoursCheckedAt" | "googlePlaceId">,
  now: Date = new Date(),
): HoursCheckNote | null {
  const t = stop.hoursCheckedAt ? Date.parse(stop.hoursCheckedAt) : NaN;
  if (Number.isNaN(t))
    return stop.googlePlaceId
      ? { text: "Hours not checked", stale: true, checkedOn: null }
      : null;
  const days = Math.max(0, Math.floor((now.getTime() - t) / DAY_MS));
  return {
    text: `Hours checked ${ago(days)}`,
    stale: days > HOURS_STALE_DAYS,
    checkedOn: new Date(t),
  };
}

/**
 * Tooltip line for a stop whose hours are due a recheck, or null when they
 * are recent (or there is nothing to go on). Marks the Race Sheet's
 * open/closed badges so an old check shows without opening the split.
 */
export function staleHoursTip(
  stop: Pick<RestStopForm, "hoursCheckedAt" | "googlePlaceId">,
  now: Date = new Date(),
): string | null {
  const note = hoursCheckNote(stop, now);
  return note?.stale ? `${note.text}. Recheck on the Course tab.` : null;
}
