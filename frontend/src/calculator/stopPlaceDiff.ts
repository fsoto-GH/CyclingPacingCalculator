/**
 * "Check for changes" on a saved stop: what Google says now about its place,
 * compared with what the rider saved. The saved stop stays the record; each
 * change is offered for the rider to accept.
 */
import type { DayHoursEntry, RestStopForm } from "../types";
import type { PlaceDetailsResult } from "../api";
import {
  formatHoursCompact,
  googlePlaceUrl,
  stopWeek,
} from "./stopResultFormat";
import type { WeekHours } from "./nearbyStops";
import type { UnitSystem } from "../types";
import { fmtDist } from "./mapUtils";

/** Moves smaller than this are map-data noise, not a change. */
export const MOVE_THRESHOLD_M = 50;

export interface StopChange {
  key: "name" | "address" | "location" | "hours";
  label: string;
  saved: string;
  now: string;
  patch: Partial<RestStopForm>;
}

export interface StopPlaceDiff {
  /** Google no longer knows this place. */
  gone: boolean;
  /** "Temporarily closed" / "Permanently closed", from Google. */
  closedNotice: string | null;
  changes: StopChange[];
  /** Fields to save alongside any change, e.g. Google's new place ID. */
  quiet: Partial<RestStopForm>;
  /** Google returned a full week of hours matching the saved ones. Without
   *  hours from Google the saved ones are unconfirmed; when they differ,
   *  they're confirmed only if the rider accepts the hours change. */
  hoursConfirmed: boolean;
}

function distanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function sameDay(a: DayHoursEntry, b: DayHoursEntry): boolean {
  if (a.mode !== b.mode) return false;
  return a.mode !== "hours" || (a.opens === b.opens && a.closes === b.closes);
}

const norm = (s: string | null | undefined) =>
  (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function diffStopWithPlace(
  stop: RestStopForm,
  place: PlaceDetailsResult,
  unitSystem: UnitSystem,
): StopPlaceDiff {
  if (place.status === "not_found") {
    return {
      gone: true,
      closedNotice: null,
      changes: [],
      quiet: {},
      hoursConfirmed: false,
    };
  }
  const changes: StopChange[] = [];
  let hoursConfirmed = false;

  if (place.name && norm(place.name) !== norm(stop.name)) {
    changes.push({
      key: "name",
      label: "Name",
      saved: stop.name,
      now: place.name,
      patch: { name: place.name },
    });
  }
  if (place.address && norm(place.address) !== norm(stop.address)) {
    changes.push({
      key: "address",
      label: "Address",
      saved: stop.address,
      now: place.address,
      patch: { address: place.address },
    });
  }
  if (
    place.lat != null &&
    place.lon != null &&
    stop.lat != null &&
    stop.lon != null
  ) {
    const moved = distanceM(stop.lat, stop.lon, place.lat, place.lon);
    if (moved > MOVE_THRESHOLD_M) {
      changes.push({
        key: "location",
        label: "Location",
        saved: "Saved map pin",
        now: `Moved ${fmtDist(moved, unitSystem)}`,
        patch: { lat: place.lat, lon: place.lon },
      });
    }
  }
  if (place.hours && place.hours.length === 7) {
    const now = place.hours as WeekHours;
    const saved = stopWeek(stop);
    hoursConfirmed = saved.every((d, i) => sameDay(d, now[i]));
    if (!hoursConfirmed) {
      changes.push({
        key: "hours",
        label: "Hours",
        saved: formatHoursCompact(saved),
        now: formatHoursCompact(now),
        patch: { sameHoursEveryDay: false, perDay: now },
      });
    }
  }

  // A new place ID is kept with whatever the rider accepts. The Alt URL
  // follows it only when it was the old place's Google link.
  const quiet: Partial<RestStopForm> = {};
  if (place.place_id && place.place_id !== stop.googlePlaceId) {
    quiet.googlePlaceId = place.place_id;
    if (stop.googlePlaceId && stop.alt === googlePlaceUrl(stop.googlePlaceId)) {
      quiet.alt = googlePlaceUrl(place.place_id);
    }
  }

  const closedNotice =
    place.business_status === "CLOSED_PERMANENTLY"
      ? "Google lists this place as permanently closed."
      : place.business_status === "CLOSED_TEMPORARILY"
        ? "Google lists this place as temporarily closed."
        : null;

  return { gone: false, closedNotice, changes, quiet, hoursConfirmed };
}
