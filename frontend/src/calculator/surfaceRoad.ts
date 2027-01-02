/**
 * Surface and road-type analysis for RideWithGPS routes.
 *
 * RideWithGPS route track points carry two integer codes, `S` (surface) and
 * `R` (road type), drawn from OpenStreetMap tags. The tables below are the
 * published reference:
 * https://ridewithgps.com/api/v1/doc/reference/surface_and_road_types
 *
 * Track points from GPX files have neither, so every function here treats a
 * missing code as "no data" and the analysis returns null when a range has
 * no codes at all.
 */
import type { GpxTrackPoint } from "../types";

// ── Code tables ─────────────────────────────────────────────────────────────

export const SURFACE_NAMES: Readonly<Record<number, string>> = {
  0: "paved",
  1: "asphalt",
  2: "chipseal",
  3: "concrete",
  4: "concrete lanes",
  5: "concrete plates",
  6: "paving stones",
  7: "sett",
  8: "paved (type unknown)",
  49: "artificial turf",
  50: "clay",
  51: "unhewn cobblestone",
  52: "cobblestone",
  53: "metal",
  54: "wood",
  55: "stepping stones",
  56: "unpaved",
  57: "compacted",
  58: "fine gravel",
  59: "gravel",
  60: "rock",
  61: "pebblestone",
  62: "ground",
  63: "dirt",
  64: "earth",
  65: "grass",
  66: "grass paver",
  67: "mud",
  68: "sand",
  69: "woodchips",
  70: "unpaved (type unknown)",
  92: "carpet",
  93: "acrylic",
  94: "metal grid",
  95: "other",
  96: "snow",
  97: "ice",
  98: "salt",
  99: "unknown",
};

export const ROAD_NAMES: Readonly<Record<number, string>> = {
  0: "motorway",
  1: "trunk",
  2: "primary",
  3: "secondary",
  4: "tertiary",
  5: "unclassified",
  6: "residential",
  7: "motorway link",
  8: "trunk link",
  9: "primary link",
  10: "secondary link",
  11: "tertiary link",
  12: "living street",
  13: "service",
  14: "pedestrian",
  15: "track",
  16: "bus guideway",
  17: "escape",
  18: "raceway",
  19: "road",
  20: "busway",
  21: "footway",
  22: "bridleway",
  23: "steps",
  24: "corridor",
  25: "path",
  26: "sidewalk",
  27: "crossing",
  28: "cycleway",
  29: "cycle lane",
  30: "opposite",
  31: "opposite lane",
  32: "opposite track",
  33: "shared busway",
  34: "opposite shared busway",
  35: "shared lane",
  36: "other",
  37: "platform",
};

// ── Classification ──────────────────────────────────────────────────────────

/** Surface classes shown in the app. "gravel" is only what is tagged so. */
export type SurfaceClass = "paved" | "gravel" | "unpaved" | "unknown";

/** Road groups shown in the app, from busiest to car-free. */
export type RoadGroup = "highway" | "arterial" | "local" | "bike" | "unknown";

/** Hard decks (bridges, boardwalks, courts) ride like pavement. */
const PAVED_EXTRA = new Set([53, 54, 93, 94]);
const GRAVEL = new Set([57, 58, 59]);
const NO_SURFACE = new Set([95, 99]);

export function surfaceClass(code: number | undefined): SurfaceClass {
  if (code == null || NO_SURFACE.has(code) || !(code in SURFACE_NAMES)) {
    return "unknown";
  }
  if (code <= 8 || PAVED_EXTRA.has(code)) return "paved";
  if (GRAVEL.has(code)) return "gravel";
  return "unpaved";
}

const HIGHWAY = new Set([0, 1, 2, 7, 8, 9]);
const ARTERIAL = new Set([3, 4, 10, 11]);
const BIKE_PED = new Set([
  14, 21, 22, 23, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,
]);

export function roadGroup(code: number | undefined): RoadGroup {
  if (code == null || !(code in ROAD_NAMES)) return "unknown";
  if (HIGHWAY.has(code)) return "highway";
  if (ARTERIAL.has(code)) return "arterial";
  if (BIKE_PED.has(code)) return "bike";
  return "local";
}

/** Surfaces that slow a bike or need walking, whatever the class. */
const ROUGH_SURFACES = new Set([7, 51, 52, 55, 60, 65, 66, 67, 68, 69, 96, 97]);
/** Road types that are rough or need walking. */
const ROUGH_ROADS = new Set([15, 22, 23]);

const isUnpaved = (c: SurfaceClass) => c === "gravel" || c === "unpaved";

// ── RideWithGPS track points ────────────────────────────────────────────────

/** A route track point as RideWithGPS sends it. */
export interface RwgpsTrackPointRaw {
  x: number;
  y: number;
  e: number;
  d: number;
  S?: number;
  R?: number;
}

/** Convert RideWithGPS track points, keeping their surface and road codes. */
export function rwgpsTrackToGpx(points: RwgpsTrackPointRaw[]): GpxTrackPoint[] {
  return points.map((p) => {
    const pt: GpxTrackPoint = {
      lat: p.y,
      lon: p.x,
      ele: p.e,
      cumDist: p.d / 1000,
    };
    if (typeof p.S === "number") pt.surface = p.S;
    if (typeof p.R === "number") pt.road = p.R;
    return pt;
  });
}

/** True when any point carries a surface or road code. */
export function trackHasSurfaceData(track: GpxTrackPoint[]): boolean {
  return track.some((p) => p.surface != null || p.road != null);
}

// ── Analysis ────────────────────────────────────────────────────────────────

/** A stretch of course, in km from the track start. */
export interface KmRange {
  startKm: number;
  endKm: number;
}

export interface UnpavedStretch extends KmRange {
  /** Km of the stretch tagged gravel; the rest is other unpaved or a short break. */
  gravelKm: number;
}

export interface SurfaceRun extends KmRange {
  cls: SurfaceClass;
}

export interface RoadRun extends KmRange {
  group: RoadGroup;
}

export interface SurfaceRoadStats {
  /** Distance analysed, km. */
  totalKm: number;
  surfaceKm: Record<SurfaceClass, number>;
  roadKm: Record<RoadGroup, number>;
  /** Gravel plus other unpaved, km. */
  unpavedKm: number;
  /** Share of totalKm that is unpaved, 0–100, rounded. */
  unpavedPct: number;
  /** Share of totalKm tagged gravel, 0–100, rounded. */
  gravelPct: number;
  /** The longest unpaved stretch, or null when there is none. */
  longestUnpaved: KmRange | null;
  /** Every unpaved stretch, in course order, with how much is tagged gravel. */
  unpavedStretches: UnpavedStretch[];
  /** Highway stretches, in course order. */
  highwayStretches: KmRange[];
  /** Rough surfaces and road types, by name, longest first. */
  rough: { name: string; km: number }[];
  /** Consecutive same-class pieces, for drawing a strip. */
  surfaceRuns: SurfaceRun[];
  roadRuns: RoadRun[];
}

/**
 * Breaks shorter than this (a paved bridge on a gravel road, a crossing)
 * don't split a stretch.
 */
export const STRETCH_GAP_KM = 0.2;
/** Rough surfaces shorter than this are left out as noise. */
const MIN_ROUGH_KM = 0.1;

/** Join ranges separated by less than STRETCH_GAP_KM. */
function joinRanges(ranges: KmRange[]): KmRange[] {
  const out: KmRange[] = [];
  for (const r of ranges) {
    const last = out[out.length - 1];
    if (last && r.startKm - last.endKm < STRETCH_GAP_KM) {
      last.endKm = r.endKm;
    } else {
      out.push({ startKm: r.startKm, endKm: r.endKm });
    }
  }
  return out;
}

function pushRun<T extends KmRange>(
  runs: T[],
  same: (r: T) => boolean,
  make: () => T,
  startKm: number,
  endKm: number,
) {
  const last = runs[runs.length - 1];
  if (last && same(last) && Math.abs(last.endKm - startKm) < 1e-9) {
    last.endKm = endKm;
  } else {
    runs.push({ ...make(), startKm, endKm });
  }
}

/** First index with cumDist >= km. */
function lowerBound(track: GpxTrackPoint[], km: number): number {
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist < km) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Surface and road statistics for the course between startKm and endKm.
 * Each piece of track between two points takes the codes of its first point.
 * Returns null when no point in the range has a code (a plain GPX file).
 */
export function computeSurfaceRoadStats(
  track: GpxTrackPoint[],
  startKm: number,
  endKm: number,
): SurfaceRoadStats | null {
  if (track.length < 2 || !(endKm > startKm)) return null;

  const surfaceKm: Record<SurfaceClass, number> = {
    paved: 0,
    gravel: 0,
    unpaved: 0,
    unknown: 0,
  };
  const roadKm: Record<RoadGroup, number> = {
    highway: 0,
    arterial: 0,
    local: 0,
    bike: 0,
    unknown: 0,
  };
  const roughKm = new Map<string, number>();
  const surfaceRuns: SurfaceRun[] = [];
  const roadRuns: RoadRun[] = [];
  let hasCodes = false;
  let totalKm = 0;

  // Start at the piece that contains startKm.
  const first = Math.max(0, lowerBound(track, startKm) - 1);
  for (let i = first; i < track.length - 1; i++) {
    const p = track[i];
    const a = Math.max(p.cumDist, startKm);
    const b = Math.min(track[i + 1].cumDist, endKm);
    if (p.cumDist >= endKm) break;
    const len = b - a;
    if (!(len > 0)) continue;

    if (p.surface != null || p.road != null) hasCodes = true;
    const cls = surfaceClass(p.surface);
    const group = roadGroup(p.road);
    totalKm += len;
    surfaceKm[cls] += len;
    roadKm[group] += len;

    if (p.surface != null && ROUGH_SURFACES.has(p.surface)) {
      const name = SURFACE_NAMES[p.surface];
      roughKm.set(name, (roughKm.get(name) ?? 0) + len);
    } else if (p.road != null && ROUGH_ROADS.has(p.road)) {
      const name = ROAD_NAMES[p.road];
      roughKm.set(name, (roughKm.get(name) ?? 0) + len);
    }

    pushRun(
      surfaceRuns,
      (r) => r.cls === cls,
      () => ({ cls }) as SurfaceRun,
      a,
      b,
    );
    pushRun(
      roadRuns,
      (r) => r.group === group,
      () => ({ group }) as RoadRun,
      a,
      b,
    );
  }

  if (!hasCodes || totalKm <= 0) return null;

  const unpavedStretches = joinRanges(
    surfaceRuns.filter((r) => isUnpaved(r.cls)),
  );
  let longestUnpaved: KmRange | null = null;
  for (const r of unpavedStretches) {
    if (
      !longestUnpaved ||
      r.endKm - r.startKm > longestUnpaved.endKm - longestUnpaved.startKm
    ) {
      longestUnpaved = r;
    }
  }

  const withGravel: UnpavedStretch[] = unpavedStretches.map((r) => ({
    ...r,
    gravelKm: surfaceRuns
      .filter((g) => g.cls === "gravel")
      .reduce(
        (km, g) =>
          km +
          Math.max(
            0,
            Math.min(g.endKm, r.endKm) - Math.max(g.startKm, r.startKm),
          ),
        0,
      ),
  }));

  const unpavedKm = surfaceKm.gravel + surfaceKm.unpaved;
  return {
    totalKm,
    surfaceKm,
    roadKm,
    unpavedKm,
    unpavedPct: Math.round((unpavedKm / totalKm) * 100),
    gravelPct: Math.round((surfaceKm.gravel / totalKm) * 100),
    longestUnpaved,
    unpavedStretches: withGravel,
    highwayStretches: joinRanges(roadRuns.filter((r) => r.group === "highway")),
    rough: [...roughKm.entries()]
      .filter(([, km]) => km >= MIN_ROUGH_KM)
      .sort((x, y) => y[1] - x[1])
      .map(([name, km]) => ({ name, km })),
    surfaceRuns,
    roadRuns,
  };
}

// ── Display ─────────────────────────────────────────────────────────────────

export const SURFACE_COLORS: Readonly<Record<SurfaceClass, string>> = {
  paved: "#7d8796",
  gravel: "#e8892a",
  unpaved: "#f3c98b",
  unknown: "#3a414b",
};

export const ROAD_COLORS: Readonly<Record<RoadGroup, string>> = {
  highway: "#ff6b7a",
  arterial: "#8f9bb0",
  local: "#4d5562",
  bike: "#3fbf9a",
  unknown: "#2a3038",
};

export const SURFACE_LABELS: Readonly<Record<SurfaceClass, string>> = {
  paved: "Paved",
  gravel: "Gravel",
  unpaved: "Unpaved, type not tagged",
  unknown: "No data",
};

export const ROAD_LABELS: Readonly<Record<RoadGroup, string>> = {
  highway: "Highway",
  arterial: "Arterial",
  local: "Local",
  bike: "Bike/Ped",
  unknown: "No data",
};

/** Chip tone for an unpaved share: low, mixed or mostly unpaved. */
export function unpavedTone(pct: number): "low" | "mixed" | "high" {
  if (pct > 60) return "high";
  if (pct >= 30) return "mixed";
  return "low";
}
