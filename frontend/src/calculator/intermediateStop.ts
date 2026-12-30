/**
 * Where a stop partway along a split sits, when a rider would reach it, and
 * its time zone. Used by the Race Sheet and by Realtime snapshots.
 *
 * A stop is placed from its coordinates (snapped to the route) when there
 * are any, otherwise from the distance typed in the plan.
 */
import tzlookup from "tz-lookup";
import type {
  GpxTrackPoint,
  IntermediateRestStopForm,
  Mode,
  SplitDetail,
  SplitGpxProfile,
  UnitSystem,
} from "../types";
import { findNearestTrackPoint, interpolateLatLon } from "./gpxParser";

const KM_PER_MI = 1.60934;

/** Kilometres in one unit of the plan's distance. */
export function kmPerUnit(unitSystem: UnitSystem): number {
  return unitSystem === "imperial" ? KM_PER_MI : 1;
}

export interface IntermediateStopInput {
  stop: IntermediateRestStopForm | null | undefined;
  split: Pick<SplitDetail, "start_time" | "adjustment_start" | "distance">;
  /** The split's range on the route; null when no route is loaded. */
  profile: Pick<SplitGpxProfile, "startKm" | "endKm"> | null;
  gpxTrack: GpxTrackPoint[] | null;
  mode: Mode;
  unitSystem: UnitSystem;
  /** Used when the stop's own zone can't be found. */
  fallbackTimezone: string;
}

export interface IntermediateStopLocation {
  /** Km from the route start. In "distance" mode with no profile, it is from
   *  the split start instead. */
  km: number | null;
  /** Km from the split start. */
  kmFromSplitStart: number | null;
  /** Distance from the split start used for the ETA, in plan units and kept
   *  within the split. Null when there is no ETA. */
  distanceIntoSplit: number | null;
  /** Arrival at the split's average pace, stops excluded (UTC ISO). */
  etaIso: string | null;
  timezone: string;
}

export function locateIntermediateStop({
  stop,
  split,
  profile,
  gpxTrack,
  mode,
  unitSystem,
  fallbackTimezone,
}: IntermediateStopInput): IntermediateStopLocation {
  if (!stop?.enabled)
    return {
      km: null,
      kmFromSplitStart: null,
      distanceIntoSplit: null,
      etaIso: null,
      timezone: fallbackTimezone,
    };

  const unitKm = kmPerUnit(unitSystem);
  const coords =
    stop.lat != null &&
    stop.lon != null &&
    Number.isFinite(stop.lat) &&
    Number.isFinite(stop.lon)
      ? { lat: stop.lat, lon: stop.lon }
      : null;
  const track = gpxTrack && gpxTrack.length > 0 ? gpxTrack : null;
  const canSnap =
    coords != null &&
    track != null &&
    profile != null &&
    Number.isFinite(profile.startKm) &&
    Number.isFinite(profile.endKm);
  const snapped = canSnap
    ? findNearestTrackPoint(
        track,
        coords.lat,
        coords.lon,
        profile.startKm,
        profile.endKm,
      )
    : null;

  // ── Position ──
  let km: number | null = null;
  if (snapped) {
    km = snapped.cumDist;
  } else if (stop.distance.trim()) {
    const d = parseFloat(stop.distance);
    if (!isNaN(d))
      km =
        mode === "target_distance"
          ? d * unitKm
          : (profile?.startKm ?? 0) + d * unitKm;
  }

  let kmFromSplitStart: number | null = null;
  if (canSnap) {
    // Coordinates with no track point in the split's range give no distance.
    if (snapped) kmFromSplitStart = snapped.cumDist - profile.startKm;
  } else if (km != null) {
    kmFromSplitStart = km - (profile?.startKm ?? 0);
  }

  // ── Arrival ──
  const { etaIso, distanceIntoSplit } = arrival();

  function arrival(): Pick<
    IntermediateStopLocation,
    "etaIso" | "distanceIntoSplit"
  > {
    const none = { etaIso: null, distanceIntoSplit: null };
    const startMs = Date.parse(split.start_time);
    const endMs = Date.parse(split.adjustment_start);
    if (
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs < startMs
    )
      return none;

    let dist: number | null = null;
    if (km != null && profile) {
      const rel = (km - profile.startKm) / unitKm;
      if (Number.isFinite(rel)) dist = rel;
    }
    if (dist == null) {
      const typed = parseFloat(stop!.distance);
      if (Number.isFinite(typed))
        dist =
          mode === "target_distance" && profile
            ? typed - profile.startKm / unitKm
            : typed;
    }
    if (
      dist == null ||
      !Number.isFinite(dist) ||
      !Number.isFinite(split.distance) ||
      split.distance <= 0
    )
      return none;

    const clamped = Math.max(0, Math.min(split.distance, dist));
    // Elapsed pace: the split's down time is spread evenly along it.
    const msPerUnit = (endMs - startMs) / split.distance;
    if (!Number.isFinite(msPerUnit) || msPerUnit <= 0) return none;
    return {
      etaIso: new Date(startMs + clamped * msPerUnit).toISOString(),
      distanceIntoSplit: clamped,
    };
  }

  // ── Time zone ──
  let at: { lat: number; lon: number } | null = null;
  if (coords) at = snapped ?? coords;
  else if (km != null && track) at = interpolateLatLon(track, km);

  let timezone = fallbackTimezone;
  if (at) {
    try {
      timezone = tzlookup(at.lat, at.lon);
    } catch {
      // Keep the fallback.
    }
  }

  return { km, kmFromSplitStart, distanceIntoSplit, etaIso, timezone };
}
