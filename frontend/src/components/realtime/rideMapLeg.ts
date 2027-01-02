import { latLng } from "leaflet";
import {
  interpolateLatLon,
  sliceTrackPoints,
} from "../../calculator/gpxParser";
import { kmPerUnit } from "../../calculator/intermediateStop";
import { decimateTrack } from "../../calculator/mapUtils";
import type {
  RideCheckpoint,
  RideSnapshot,
  RideStatus,
  RideStop,
} from "../../realtime/types";
import type { GpxTrackPoint } from "../../types";

/** How far a checkpoint may be from its place on the loaded route, in metres,
 *  for the route still to count as the ride's own. */
const SAME_ROUTE_M = 100;

export interface RidePin {
  role: "from" | "to" | "stop" | "way";
  name: string;
  at: [number, number];
  stop?: RideStop;
}

export interface RideLeg {
  /** Checkpoint indexes: the last one logged, and the next. */
  from: number;
  to: number;
  pins: RidePin[];
  transit: boolean;
  /** How far along the route the stop on the way is, in km, if known. */
  wayKm: number | null;
  /** The way between them, or null without the ride's own route. */
  line: {
    points: [number, number][];
    startKm: number;
    endKm: number;
  } | null;
}

const placeOn = ({ lat, lon }: { lat?: number; lon?: number }) =>
  lat != null && lon != null ? ([lat, lon] as [number, number]) : null;

/** The way from the last checkpoint logged to the next, for the small map.
 *  Null once there is no next one, or if the plan had no route. */
export function rideLeg(
  snapshot: RideSnapshot,
  { latestIdx, nextIdx }: Pick<RideStatus, "latestIdx" | "nextIdx">,
  track: GpxTrackPoint[] | null,
): RideLeg | null {
  if (nextIdx === null) return null;
  const from = latestIdx ?? 0;
  // Not started yet: the first leg.
  const to = Math.max(nextIdx, 1);
  const start = snapshot.checkpoints[from];
  const end = snapshot.checkpoints[to];
  const startAt = start && placeOn(start);
  const endAt = end && placeOn(end);
  if (!startAt || !endAt) return null;

  const unitKm = kmPerUnit(snapshot.unitSystem);
  /** Metres from a checkpoint to where the loaded route has it. */
  const offRoute = (cp: RideCheckpoint, at: [number, number]) => {
    const there = track && interpolateLatLon(track, cp.courseDistance * unitKm);
    return there && latLng(at).distanceTo([there.lat, there.lon]);
  };
  const offStart = offRoute(start, startAt);
  const offEnd = offRoute(end, endAt);
  // Another plan's route, or this one's after it was swapped, would mislead.
  const ours =
    offStart !== null &&
    offEnd !== null &&
    offStart <= SAME_ROUTE_M &&
    offEnd <= SAME_ROUTE_M;
  const startKm = start.courseDistance * unitKm;
  const endKm = end.courseDistance * unitKm;
  const line =
    ours && track
      ? {
          points: [
            startAt,
            ...decimateTrack(sliceTrackPoints(track, startKm, endKm)),
            endAt,
          ],
          startKm,
          endKm,
        }
      : null;

  const pins: RidePin[] = [
    { role: "from", name: start.name, at: startAt },
    { role: "to", name: end.name, at: endAt },
  ];
  const { stop, intermediateStop: way } = end;
  const stopAt = stop && placeOn(stop);
  if (stopAt) pins.push({ role: "stop", name: stop.name, at: stopAt, stop });
  // One that was typed in has no place of its own, only a distance.
  const wayKm =
    line && way && way.courseDistance !== null
      ? way.courseDistance * unitKm
      : null;
  const wayOnRoute =
    track && wayKm !== null ? interpolateLatLon(track, wayKm) : null;
  const wayAt = way && (placeOn(way) ?? (wayOnRoute && placeOn(wayOnRoute)));
  if (wayAt) pins.push({ role: "way", name: way.name, at: wayAt, stop: way });

  return { from, to, pins, transit: end.kind === "transit", wayKm, line };
}
