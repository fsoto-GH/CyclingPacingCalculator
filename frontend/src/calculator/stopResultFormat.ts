/**
 * Formatting and stop-form helpers shared by the maps that list nearby-stop
 * search results (split map and transit map).
 */
import { divIcon } from "leaflet";
import type { RestStopForm } from "../types";
import {
  AMENITY_COLORS,
  AMENITY_FA_ICONS,
  stopTypeHasHours,
  type NearbyAmenity,
  type WeekHours,
} from "./nearbyStops";
import { reverseGeocode } from "./geocode";

export const DAY_ABBR = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "08:00" → "8a", "21:30" → "9:30p". */
export function fmtTimeCompact(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  const suffix = h < 12 ? "a" : "p";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return m === 0
    ? `${h12}${suffix}`
    : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

/** "8a–9p" for an open day, else "24h" / "Closed". */
export function fmtDayHours(e: WeekHours[0]): string {
  if (e.mode === "24h") return "24h";
  if (e.mode === "closed") return "Closed";
  return `${fmtTimeCompact(e.opens)}–${fmtTimeCompact(e.closes)}`;
}

/** A saved stop's hours as a full week. */
export function stopWeek(
  stop: Pick<RestStopForm, "sameHoursEveryDay" | "allDays" | "perDay">,
): WeekHours {
  return (
    stop.sameHoursEveryDay ? Array(7).fill(stop.allDays) : stop.perDay
  ) as WeekHours;
}

function dayEntryKey(e: WeekHours[0]): string {
  return `${e.mode}|${e.opens}|${e.closes}`;
}

/**
 * Runs of days with the same hours, in week order, e.g. Mon–Thu then Fri–Sat
 * then Sun. Each carries the label for the run and the hours they share.
 */
export function groupWeekHours(
  hours: WeekHours,
): { label: string; entry: WeekHours[0] }[] {
  const groups: { label: string; entry: WeekHours[0] }[] = [];
  let start = 0;
  for (let i = 1; i <= 7; i++) {
    if (i === 7 || dayEntryKey(hours[i]) !== dayEntryKey(hours[start])) {
      const label =
        start === i - 1
          ? DAY_ABBR[start]
          : `${DAY_ABBR[start]}–${DAY_ABBR[i - 1]}`;
      groups.push({ label, entry: hours[start] });
      start = i;
    }
  }
  return groups;
}

/** Compact week summary, e.g. "24/7" or "Mon–Fri: 8a–9p · Sat–Sun: 9a–6p". */
export function formatHoursCompact(hours: WeekHours | null): string {
  if (!hours) return "";
  if (hours.every((h) => h.mode === "24h")) return "24/7";
  if (hours.every((h) => h.mode === "closed")) return "Closed all week";
  return groupWeekHours(hours)
    .map((g) => `${g.label}: ${fmtDayHours(g.entry)}`)
    .join(" · ");
}

export function googleMapsSearchUrl(
  name: string,
  lat: number,
  lon: number,
  placeId?: string | null,
): string {
  if (placeId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${placeId}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lon}`)}`;
}

/** The Google Maps page for a Places result. */
export function googlePlaceUrl(placeId: string): string {
  return `https://www.google.com/maps/search/?api=1&query=bp&query_place_id=${placeId}`;
}

/**
 * Cuts a stop's link to its Google place, for when it may no longer be the
 * same place. The Alt URL goes only when it is a Google link the app filled
 * in (even one left from an earlier place); one the rider entered stays.
 */
export function unlinkGooglePlace(
  stop: Pick<RestStopForm, "googlePlaceId" | "alt">,
): Partial<Pick<RestStopForm, "googlePlaceId" | "alt">> {
  return {
    ...(stop.googlePlaceId ? { googlePlaceId: undefined } : {}),
    ...(stop.alt?.startsWith(googlePlaceUrl("")) ? { alt: "" } : {}),
  };
}

/** Google Maps search near a point, for the list's Scout link. */
export function scoutMapsUrl(
  textQuery: string | null,
  types: Iterable<string>,
  lat: number,
  lon: number,
): string {
  const all = Array.from(types);
  const query = textQuery?.trim()
    ? encodeURIComponent(textQuery.trim())
    : all.length > 0
      ? all.map((t) => t.replace(/_/g, "+")).join("+")
      : "restaurants+gas+stations+supermarkets";
  return `https://www.google.com/maps/search/${query}/@${lat},${lon},14z`;
}

/** Map pin for a result: stop-type colour and icon, green half when 24/7. */
export function makeAmenityIcon(
  amenity: string,
  hasHours: boolean,
  is24h = false,
  outsideRadius = false,
) {
  const faIcon = AMENITY_FA_ICONS[amenity] ?? "fa-location-dot";
  const color = AMENITY_COLORS[amenity] ?? "#94a3b8";
  const base = is24h
    ? "split-amenity-pin split-amenity-pin--24h"
    : `split-amenity-pin${hasHours ? "" : " split-amenity-pin--no-hours"}`;
  const cls = outsideRadius ? `${base} split-amenity-pin--outside` : base;
  const style = is24h
    ? `background:linear-gradient(135deg,${color} 50%,#4ade80 50%);color:#fff;border-color:rgba(255,255,255,0.3)`
    : `color:${color}`;
  return divIcon({
    html: `<div class="${cls}" style="${style}"><i class="fa-solid ${faIcon}"></i></div>`,
    className: "",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -13],
  });
}

/** Pin for a result as shown on the map. */
export function amenityPin(a: NearbyAmenity, outsideRadius = false) {
  return makeAmenityIcon(
    a.amenity,
    a.hours != null || !stopTypeHasHours(a.amenity),
    a.hours?.every((d) => d.mode === "24h") ?? false,
    outsideRadius,
  );
}

/** A stop already on the plan (rest or intermediate), as far as replacing it goes. */
export interface CurrentStop {
  enabled: boolean;
  name: string;
  address?: string;
  googlePlaceId?: string | null;
  lat?: number;
  lon?: number;
}

/**
 * The name of the stop that choosing `a` would replace, or null when no
 * stop is set (enabled with a name or a position) or `a` is that place.
 */
export function replacedStopName(
  current: CurrentStop | null | undefined,
  a: NearbyAmenity,
): string | null {
  if (!current?.enabled) return null;
  const name = current.name.trim();
  const placed = current.lat != null && current.lon != null;
  if (!name && !placed) return null;
  if (a.placeId && current.googlePlaceId === a.placeId) return null;
  if (
    placed &&
    Math.abs(current.lat! - a.lat) < 1e-5 &&
    Math.abs(current.lon! - a.lon) < 1e-5
  )
    return null;
  return name || current.address?.trim() || "the current stop";
}

/** True when choosing this result should first warn that its hours are unknown. */
export function needsHoursConfirm(a: NearbyAmenity): boolean {
  return a.hours == null && stopTypeHasHours(a.amenity);
}

/**
 * The stop-form fields for a chosen result, passed to `apply`: right away
 * when the address is complete, after a reverse geocode when only the street
 * is known. `current` is the stop it replaces, so a result that isn't from
 * Google doesn't keep that stop's Google link.
 */
export function applyAmenityAsStop(
  a: NearbyAmenity,
  current: Pick<RestStopForm, "googlePlaceId" | "alt"> | null | undefined,
  apply: (patch: Partial<RestStopForm>) => void,
): void {
  const patch: Partial<RestStopForm> = {
    enabled: true,
    name: a.name,
    lat: a.lat,
    lon: a.lon,
    googlePlaceId: a.placeId ?? undefined,
    ...(a.placeId
      ? { alt: googlePlaceUrl(a.placeId) }
      : current
        ? unlinkGooglePlace(current)
        : {}),
    hoursCheckedAt: new Date().toISOString(),
  };
  if (a.hours) {
    patch.sameHoursEveryDay = false;
    patch.perDay = a.hours;
  } else {
    // No hours data: water, toilets and lodging are taken as open all
    // day; anything else defaults to "same daily hours" and "closed".
    patch.sameHoursEveryDay = true;
    patch.allDays = stopTypeHasHours(a.amenity)
      ? { mode: "closed", opens: "06:00", closes: "22:00" }
      : { mode: "24h", opens: "00:00", closes: "00:00" };
  }
  if (a.streetLine && (a.hasLocality || a.placeId)) {
    apply({ ...patch, address: a.address });
    return;
  }
  if (a.streetLine) {
    reverseGeocode(a.lat, a.lon).then((cityState) => {
      apply({
        ...patch,
        address: cityState ? `${a.streetLine}, ${cityState}` : a.streetLine,
      });
    });
    return;
  }
  apply({
    ...patch,
    address: a.address || `${a.lat.toFixed(6)}, ${a.lon.toFixed(6)}`,
  });
}
