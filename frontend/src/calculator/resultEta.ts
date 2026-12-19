/**
 * When a rider would reach a search result, and whether it is open then.
 *
 * A result on or near the course is reached at its course position, timed
 * at the split's average pace (start to arrival at the end). One elsewhere
 * is a detour from the split end, so it uses the arrival at the end.
 */
import {
  buildDetailedNearDetail,
  checkArrivalVsHoursDetailed,
  dayIndexInTimezone,
  formatArrivalTimeWithTz,
  hoursLabelForEntry,
} from "../timeMath";
import tzlookup from "tz-lookup";
import type { NearbyAmenity } from "./nearbyStops";

export type ResultEtaStatus = "open" | "near-open" | "near-close" | "closed";

/** The split's timing, from the calculated plan. */
export interface ResultEtaContext {
  /** Split start time (ISO). */
  startIso: string;
  /** Arrival at the split end, before any rest (ISO). */
  endIso: string;
  /** The split's course range (km). */
  startKm: number;
  endKm: number;
  /** Fallback time zone, for a result whose own can't be found from its
   *  coordinates (e.g. at sea). Usually the split end's. */
  tz: string;
  marginOpen: number;
  marginClose: number;
}

export interface ResultEta {
  iso: string;
  /** e.g. "1:31 PM CDT". */
  time: string;
  /** Null when the place's hours aren't known. */
  status: ResultEtaStatus | null;
  /** e.g. "Open", "Closed", "Near close". */
  statusWord: string | null;
  /** That day's hours, e.g. "6:00 AM – 10:00 PM". */
  hoursLabel: string | null;
  /** e.g. "12 min before closing". */
  nearDetail: string | null;
}

const STATUS_WORDS: Record<ResultEtaStatus, string> = {
  open: "Open",
  "near-open": "Near open",
  "near-close": "Near close",
  closed: "Closed",
};

/** The place's own time zone: its hours are local to it, and a split can
 *  cross a zone boundary, so the split end's zone can be wrong for it. */
function resultTz(
  a: Partial<Pick<NearbyAmenity, "lat" | "lon">>,
  fallback: string,
): string {
  if (a.lat == null || a.lon == null) return fallback;
  try {
    return tzlookup(a.lat, a.lon);
  } catch {
    return fallback;
  }
}

export function resultEta(
  a: Pick<NearbyAmenity, "hours" | "onCourse" | "routeKm"> &
    Partial<Pick<NearbyAmenity, "lat" | "lon">>,
  ctx: ResultEtaContext,
): ResultEta | null {
  const startMs = Date.parse(ctx.startIso);
  const endMs = Date.parse(ctx.endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs)
    return null;

  let ms = endMs;
  const km = a.onCourse?.km ?? a.routeKm ?? null;
  const span = ctx.endKm - ctx.startKm;
  if (km != null && span > 0) {
    const msPerKm = (endMs - startMs) / span;
    ms = startMs + Math.max(0, km - ctx.startKm) * msPerKm;
  }
  const iso = new Date(ms).toISOString();
  const tz = resultTz(a, ctx.tz);
  const time = formatArrivalTimeWithTz(iso, tz);

  if (!a.hours)
    return { iso, time, status: null, statusWord: null, hoursLabel: null, nearDetail: null };
  const entry = a.hours[dayIndexInTimezone(iso, tz)];
  const status = checkArrivalVsHoursDetailed(
    iso,
    entry,
    tz,
    ctx.marginOpen,
    ctx.marginClose,
  );
  return {
    iso,
    time,
    status,
    statusWord: status ? STATUS_WORDS[status] : null,
    hoursLabel: hoursLabelForEntry(entry),
    nearDetail:
      status === "near-open" || status === "near-close"
        ? buildDetailedNearDetail(status, iso, entry, tz)
        : null,
  };
}
