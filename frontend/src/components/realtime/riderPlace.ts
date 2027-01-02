import { latLng } from "leaflet";
import { interpolateLatLon } from "../../calculator/gpxParser";
import { computeBearing } from "../../calculator/mapUtils";
import type { GpxTrackPoint, UnitSystem } from "../../types";
import { distanceText } from "./rideFormat";
import type { RideLeg, RidePin } from "./rideMapLeg";

/** One position from the phone. */
export interface Fix {
  lat: number;
  lon: number;
  /** The real place is probably within this distance, in metres. */
  accuracyM: number;
  /** ms since 1970. */
  at: number;
}

/** On the route within this distance, or the position's own accuracy. */
const ON_ROUTE_M = 75;
/** Nearer than this to a place counts as being there. */
const THERE_M = 50;
/** How far past the next checkpoint the rider is still looked for. */
const PAST_END_KM = 5;
/** A stop on the way counts until this far past it: it may have been missed. */
const FORGET_PAST_KM = 1.6;
/** A rest stop away from the checkpoint gets a line of its own when near. */
const NEAR_STOP_M = 1500;

interface Pass {
  km: number;
  offM: number;
}

/**
 * Each time the route comes by a place, within `startKm` to `endKm`: one pass
 * for every stretch nearly as close as the closest. An out-and-back road gives
 * two.
 */
export function passesBy(
  track: GpxTrackPoint[],
  { lat, lon }: { lat: number; lon: number },
  startKm: number,
  endKm: number,
  toleranceM: number,
): Pass[] {
  // Flat x/y in metres around the place.
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_574;
  const pieces: Pass[] = [];
  for (let i = 0; i + 1 < track.length; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (b.cumDist < startKm || a.cumDist > endKm) continue;
    const len = b.cumDist - a.cumDist;
    if (len <= 0) continue;
    const ax = (a.lon - lon) * kx;
    const ay = (a.lat - lat) * ky;
    const dx = (b.lon - a.lon) * kx;
    const dy = (b.lat - a.lat) * ky;
    const dd = dx * dx + dy * dy;
    const t = Math.min(
      Math.min(1, (endKm - a.cumDist) / len),
      Math.max(
        Math.max(0, (startKm - a.cumDist) / len),
        dd > 0 ? -(ax * dx + ay * dy) / dd : 0,
      ),
    );
    pieces.push({
      km: a.cumDist + t * len,
      offM: Math.hypot(ax + t * dx, ay + t * dy),
    });
  }
  const limit =
    pieces.reduce((m, p) => Math.min(m, p.offM), Infinity) + toleranceM;
  const passes: Pass[] = [];
  let run: Pass | null = null;
  for (const p of pieces) {
    if (p.offM > limit) run = null;
    else if (!run) passes.push((run = { ...p }));
    else if (p.offM < run.offM) Object.assign(run, p);
  }
  return passes;
}

/** How far a place is, and whether it was passed. */
export interface Target {
  pin: RidePin;
  /** Along the route, negative once past; null off the route or without it. */
  alongKm: number | null;
  straightM: number;
  /** Compass direction to it, in degrees. */
  bearing: number;
}

export interface RiderPlace {
  /** Distance along the route, or null when off it or without one. */
  km: number | null;
  /** Metres from the route, or null without one. */
  offRouteM: number | null;
  /** In riding order: the stop on the way, the checkpoint, its rest stop. */
  targets: Target[];
  /** The one to keep in view. */
  next: Target;
  /** The route from here to there, to keep in view with it. */
  ahead: [number, number][];
}

/** Where the rider is on the leg. `expectedKm` is the best guess of how far
 *  along they are, used only where the route passes the same spot twice. */
export function riderPlace(
  fix: Fix,
  leg: RideLeg,
  track: GpxTrackPoint[] | null,
  expectedKm: number | null,
): RiderPlace {
  const near = Math.max(ON_ROUTE_M, fix.accuracyM);
  const { line } = leg;
  let here: Pass | null = null;
  if (line && track) {
    const pick = (from: number, to: number) =>
      passesBy(track, fix, from, to, near / 2).reduce<Pass | null>(
        (best, p) =>
          !best ||
          (expectedKm !== null &&
            Math.abs(p.km - expectedKm) < Math.abs(best.km - expectedKm))
            ? p
            : best,
        null,
      );
    here = pick(line.startKm, line.endKm);
    // Past the checkpoint only if the leg itself doesn't come by here: after
    // a turnaround, the way out is the same road.
    if (!here || here.offM > near) {
      const past = pick(line.endKm, line.endKm + PAST_END_KM);
      if (past && past.offM <= near) here = past;
    }
  }
  const km = here && here.offM <= near ? here.km : null;

  const target = (pin: RidePin, atKm: number | null): Target => ({
    pin,
    alongKm: km !== null && atKm !== null ? atKm - km : null,
    straightM: latLng(pin.at).distanceTo([fix.lat, fix.lon]),
    bearing: computeBearing(fix.lat, fix.lon, ...pin.at),
  });
  const pin = (role: RidePin["role"]) => leg.pins.find((p) => p.role === role);

  const end = target(pin("to")!, line?.endKm ?? null);
  const targets = [end];
  let next = end;
  const way = pin("way");
  if (way) {
    // Off the route, the nearest part of it still tells what is behind.
    const behind =
      here !== null &&
      leg.wayKm !== null &&
      here.km > leg.wayKm + FORGET_PAST_KM;
    if (!behind) {
      const t = target(way, leg.wayKm);
      targets.unshift(t);
      if (leg.wayKm !== null) next = t;
    }
  }
  const stop = pin("stop");
  if (stop) {
    const t = target(stop, null);
    if (t.straightM <= NEAR_STOP_M) {
      targets.push(t);
      if (next === end) next = t;
    }
  }

  const ahead: [number, number][] = [];
  const toKm = next.pin.role === "way" ? leg.wayKm : line?.endKm;
  if (track && km !== null && toKm != null)
    for (let i = 0; i <= 20; i++) {
      const p = interpolateLatLon(track, km + ((toKm - km) * i) / 20);
      if (p) ahead.push([p.lat, p.lon]);
    }
  return { km, offRouteM: here?.offM ?? null, targets, next, ahead };
}

// ── Words ──

/** "350 ft", "0.4 mi": short distances in steps no finer than GPS can tell. */
export function shortDistance(m: number, unit: UnitSystem): string {
  if (unit === "imperial") {
    const ft = m * 3.28084;
    return ft < 1000
      ? `${Math.round(ft / 50) * 50} ft`
      : distanceText(m / 1609.34, unit);
  }
  return m < 1000
    ? `${Math.round(m / 10) * 10} m`
    : distanceText(m / 1000, unit);
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const compassPoint = (deg: number) => POINTS[Math.round(deg / 45) % 8];

/** "0.4 mi to Oconto Bar", "0.2 mi past Green Bay", "Shell: 350 ft NE". */
export function targetText(t: Target, unit: UnitSystem): string {
  const { name } = t.pin;
  if (t.straightM < THERE_M) return `You're at ${name}`;
  if (t.alongKm === null)
    return `${name}: ${shortDistance(t.straightM, unit)} ${compassPoint(t.bearing)}`;
  const m = t.alongKm * 1000;
  return `${shortDistance(Math.max(Math.abs(m), THERE_M), unit)} ${m < 0 ? "past" : "to"} ${name}`;
}

/** Google Maps directions, by bike, from wherever the rider is. */
export function directionsUrl({ at, stop }: RidePin): string {
  const place = stop?.googlePlaceId
    ? `&destination_place_id=${stop.googlePlaceId}`
    : "";
  return `https://www.google.com/maps/dir/?api=1&destination=${at.join(",")}${place}&travelmode=bicycling`;
}
