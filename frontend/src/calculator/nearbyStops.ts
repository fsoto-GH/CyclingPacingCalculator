/**
 * Overpass API (OpenStreetMap) query for nearby amenities.
 * No API key required. Uses the public overpass-api.de endpoint.
 *
 * When paid APIs are enabled (paidApisEnabled=true) the query is routed through
 * the backend /v1/cycling/nearby_stops proxy instead of hitting Overpass
 * directly.  The proxy may use Google Places for higher-quality results when
 * the server has a GOOGLE_API_KEY configured.
 */

import type { DayHoursEntry } from "../types";
import { getNearbyStops, type NearbyAmenityResult } from "../api";
import { AuthUser } from "../AppSettingsContext";
import {
  STOP_CATEGORIES,
  UNNAMED_LABELS,
  buildOverpassQuery,
  labelOsmElement,
  osmResultId,
  resolveStopCategories,
  stopTypeHasHours,
  type StopCategory,
} from "./stopCategories";

// Define the fixed-length tuple type
export type WeekHours = [
  DayHoursEntry, // Mon
  DayHoursEntry, // Tue
  DayHoursEntry, // Wed
  DayHoursEntry, // Thu
  DayHoursEntry, // Fri
  DayHoursEntry, // Sat
  DayHoursEntry, // Sun
];

export interface NearbyAmenity {
  id: number;
  name: string;
  amenity: string; // stop type key, e.g. "fuel", "drinking_water"; "" if unknown
  distanceM: number;
  lat: number;
  lon: number;
  address: string;
  /** "123 Main St" when addr:housenumber + addr:street are present, otherwise "". */
  streetLine: string;
  /** True when at least addr:city is present in OSM tags. */
  hasLocality: boolean;
  /** Parsed open hours per day (Mon=0 … Sun=6). null if not in OSM. */
  hours: WeekHours | null;
  /** Raw OSM opening_hours string, for display/debugging */
  rawHours: string | null;
  /** Google Places place ID, when the result came from the Google backend. */
  placeId: string | null;
  /** Where the result came from, for attribution. */
  source: "google" | "osm" | null;
  /**
   * Along-route results only: course distance (km) of the closest point on
   * the split. Their distanceM is then the distance from the route.
   */
  routeKm?: number;
  /**
   * When the place is on or near the course (within NEAR_COURSE_M): the
   * course distance (km) of its nearest point, how far that is past (+) or
   * before (−) the split end, and how far the place is from it (m).
   * distanceM stays the distance from the anchor.
   */
  onCourse?: { km: number; fromEndKm: number; offRouteM?: number };
}

export interface NearbySearchResult {
  results: NearbyAmenity[];
  /** Stop types whose source couldn't be reached; the rest still came back. */
  unavailable: string[];
}

export { stopTypeHasHours };

/** Every stop type key, in table order (see stopCategories.ts). */
export const AMENITY_LIST: readonly string[] = STOP_CATEGORIES.map(
  (c) => c.key,
);

function byKey<T>(pick: (c: StopCategory) => T): Record<string, T> {
  return Object.fromEntries(STOP_CATEGORIES.map((c) => [c.key, pick(c)]));
}

export const AMENITY_ICONS: Record<string, string> = byKey((c) => c.emoji);

/** Font Awesome solid icon names for each stop type */
export const AMENITY_FA_ICONS: Record<string, string> = byKey((c) => c.faIcon);

export const AMENITY_LABELS: Record<string, string> = byKey((c) => c.label);

export const AMENITY_COLORS: Record<string, string> = byKey((c) => c.color);

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

/** Haversine distance in metres between two lat/lon pairs */
function distanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ── OSM opening_hours → DayHoursEntry ───────────────────────────────────────

/** Day names as they appear in OSM opening_hours strings */
const OSM_DAY_ABBR = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
type OsmDay = (typeof OSM_DAY_ABBR)[number];
const DAY_INDEX: Record<OsmDay, number> = {
  Mo: 0,
  Tu: 1,
  We: 2,
  Th: 3,
  Fr: 4,
  Sa: 5,
  Su: 6,
};

/**
 * Very lightweight OSM opening_hours parser.
 * Handles the most common patterns seen in US/EU stores:
 *   "24/7"
 *   "Mo-Fr 08:00-20:00; Sa-Su 09:00-18:00"
 *   "Mo-Su 07:00-22:00"
 *   "off" (closed)
 *
 * Falls back to all-default entries for formats it cannot parse.
 * We intentionally avoid the full opening_hours.js lib here because it
 * requires a DOM environment + nominatim object and adds 130KB gzipped.
 * For the vast majority of stores this simple parser is sufficient.
 */
export function parseOsmHours(raw: string): WeekHours | null {
  if (!raw) return null;

  // Days not mentioned in the hours string are implicitly closed
  const makeClosed = (): DayHoursEntry => ({
    mode: "closed",
    opens: "00:00",
    closes: "00:00",
  });

  const result: WeekHours = [
    makeClosed(),
    makeClosed(),
    makeClosed(),
    makeClosed(),
    makeClosed(),
    makeClosed(),
    makeClosed(),
  ];

  const trimmed = raw.trim();

  // 24/7
  if (trimmed === "24/7") {
    return result.map(() => ({
      mode: "24h" as const,
      opens: "00:00",
      closes: "00:00",
    })) as WeekHours;
  }

  // Split on ";", parse each rule
  const rules = trimmed
    .split(";")
    .map((r) => r.trim())
    .filter(Boolean);
  let anyParsed = false;

  for (const rule of rules) {
    // Match: [DaySpec] HH:MM-HH:MM  or  [DaySpec] off
    const match = rule.match(
      /^([A-Za-z,\-\s]+?)?\s*(off|\d{1,2}:\d{2}-\d{1,2}:\d{2})$/i,
    );
    if (!match) continue;

    const daySpec = match[1]?.trim() ?? "";
    const timeSpec = match[2].toLowerCase();

    // Resolve which day indices this rule applies to
    let dayIndices: number[] = [];

    if (!daySpec) {
      // No day spec → applies to all days
      dayIndices = [0, 1, 2, 3, 4, 5, 6];
    } else {
      // Parse comma-separated groups like "Mo-Fr,Sa" or "Mo-Su"
      for (const group of daySpec.split(",")) {
        const g = group.trim();
        const rangeMatch = g.match(/^([A-Z][a-z])-([A-Z][a-z])$/);
        if (rangeMatch) {
          const from = DAY_INDEX[rangeMatch[1] as OsmDay] ?? -1;
          const to = DAY_INDEX[rangeMatch[2] as OsmDay] ?? -1;
          if (from >= 0 && to >= 0) {
            for (let d = from; d <= to; d++) dayIndices.push(d);
          }
        } else {
          const single = DAY_INDEX[g as OsmDay];
          if (single !== undefined) dayIndices.push(single);
        }
      }
    }

    // Parse the time spec
    let entry: DayHoursEntry;
    if (timeSpec === "off") {
      entry = { mode: "closed", opens: "00:00", closes: "00:00" };
    } else {
      const [opens, closes] = timeSpec.split("-").map((t) => {
        const [h, m] = t.split(":").map(Number);
        return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      });
      entry = { mode: "hours", opens, closes };
    }

    for (const d of dayIndices) {
      result[d] = entry;
      anyParsed = true;
    }
  }

  return anyParsed ? result : null;
}

// ── Overpass query ───────────────────────────────────────────────────────────

export interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements: OverpassElement[];
  remark?: string;
}

/**
 * Query for nearby stops.
 *
 * Signed in with server functions and Google Places on, the request goes
 * through the backend (/v1/cycling/nearby_stops), which searches each stop
 * type in its preferred source (Google or OpenStreetMap) and merges them.
 * Otherwise Overpass (OpenStreetMap) is queried directly, with mirror fallback.
 *
 * @param lat           - Latitude of the search point
 * @param lon           - Longitude of the search point
 * @param radiusM       - Search radius in metres (default 1000)
 * @param signal        - AbortSignal for cancellation
 * @param amenityFilter - Stop type keys to search (stopCategories.ts)
 * @param enableServerFunctions - Route through the backend
 * @param enableGooglePlaces    - Let the backend use Google Places
 */
export async function queryNearbyAmenities(
  lat: number,
  lon: number,
  radiusM = 1000,
  enableServerFunctions: boolean,
  enableGooglePlaces: boolean,
  user?: AuthUser | null,
  signal?: AbortSignal,
  amenityFilter?: string[],
): Promise<NearbySearchResult> {
  // Ping backend proxy if user is signed in and server functions are enabled
  // Technical note: `enableGooglePlaces` we could eliminate `enableGooglePlaces`, as the backend will check for permissions, but
  // keeping it allows us to (1) reduce OSM queries and (2) avoid proxiying when a the backend will ping OSM anyway due to missing flag.
  if (!!user && enableServerFunctions && enableGooglePlaces) {
    const { results: raw, unavailable } = await getNearbyStops(
      lat,
      lon,
      radiusM,
      amenityFilter,
      signal,
    );
    const results = raw.map(fromApiResult);
    return { results, unavailable };
  }

  const categories = resolveStopCategories(amenityFilter);
  const query = buildOverpassQuery(lat, lon, radiusM, categories);
  const body = `data=${encodeURIComponent(query)}`;

  let lastError: unknown;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal,
      });
      if (!resp.ok) throw new Error(`Overpass error: ${resp.status}`);
      const data: OverpassResponse = await resp.json();
      if (data.remark?.includes("runtime error"))
        throw new Error(`OVERPASS_OOM:${data.remark}`);

      const results = data.elements
        .map((el) => osmElementToAmenity(el, lat, lon, categories))
        .filter((a): a is NearbyAmenity => a !== null);

      // Sort by distance ascending
      results.sort((a, b) => a.distanceM - b.distanceM);

      return { results, unavailable: [] };
    } catch (err: unknown) {
      if ((err as { name?: string }).name === "AbortError") throw err;
      lastError = err;
      // Try next mirror
    }
  }

  throw lastError ?? new Error("All Overpass endpoints failed");
}

/**
 * A note for stop types a search couldn't load, or null when all loaded.
 * The other stop types' results are still shown.
 */
export function unavailableNotice(keys: readonly string[]): string | null {
  if (keys.length === 0) return null;
  const names = keys.map((k) => AMENITY_LABELS[k] ?? k);
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${list} couldn't be loaded right now (the map data service is busy). The other results are shown.`;
}

/**
 * Results with known hours first, then the rest, each nearest first. Stop
 * types that rarely post hours (water, toilets) count as known.
 */
export function sortByHoursThenDistance(
  results: NearbyAmenity[],
): NearbyAmenity[] {
  const byDistThenName = (a: NearbyAmenity, b: NearbyAmenity) =>
    a.distanceM - b.distanceM || a.name.localeCompare(b.name);
  const known = (r: NearbyAmenity) =>
    r.hours != null || !stopTypeHasHours(r.amenity);
  return [
    ...results.filter(known).sort(byDistThenName),
    ...results.filter((r) => !known(r)).sort(byDistThenName),
  ];
}

/** A backend result in the app's shape. */
export function fromApiResult(r: NearbyAmenityResult): NearbyAmenity {
  const rawHours = r.raw_hours ?? null;
  return {
    id: r.id,
    name: r.name,
    amenity: r.amenity,
    distanceM: Math.round(r.distance_m),
    lat: r.lat,
    lon: r.lon,
    address: r.address,
    streetLine: r.street_line,
    hasLocality: r.has_locality,
    // The backend parses Google hours; OSM hours arrive raw.
    hours: r.hours
      ? (r.hours as WeekHours)
      : rawHours && r.source === "osm"
        ? parseOsmHours(rawHours)
        : null,
    rawHours,
    placeId: r.place_id ?? null,
    source: r.source ?? null,
  };
}

/** One Overpass element as a result, or null when it isn't a usable stop. */
export function osmElementToAmenity(
  el: OverpassElement,
  lat: number,
  lon: number,
  categories: readonly StopCategory[],
): NearbyAmenity | null {
  const tags = el.tags ?? {};
  const amenity = labelOsmElement(tags, categories);
  if (!amenity) return null;
  const name = tags.name || UNNAMED_LABELS[amenity] || "";
  if (!name) return null;
  const elLat = el.lat ?? el.center?.lat;
  const elLon = el.lon ?? el.center?.lon;
  if (elLat == null || elLon == null) return null;
  const rawHours = tags["opening_hours"] ?? null;
  const hours = rawHours ? parseOsmHours(rawHours) : null;

  // Build a best-effort address from OSM addr:* tags
  const hasHouseAndStreet = !!(tags["addr:housenumber"] && tags["addr:street"]);
  const streetLine = hasHouseAndStreet
    ? `${tags["addr:housenumber"]} ${tags["addr:street"]}`
    : "";
  const hasLocality = !!(tags["addr:city"] || tags["addr:state"]);

  const addrParts: string[] = [];
  if (streetLine) addrParts.push(streetLine);
  else if (tags["addr:street"]) addrParts.push(tags["addr:street"]);
  if (tags["addr:city"]) addrParts.push(tags["addr:city"]);
  if (tags["addr:state"]) addrParts.push(tags["addr:state"]);

  return {
    id: osmResultId(el.type, el.id),
    name,
    amenity,
    distanceM: Math.round(distanceM(lat, lon, elLat, elLon)),
    lat: elLat,
    lon: elLon,
    address: addrParts.join(", "),
    streetLine,
    hasLocality,
    hours,
    rawHours,
    placeId: null,
    source: "osm",
  };
}
