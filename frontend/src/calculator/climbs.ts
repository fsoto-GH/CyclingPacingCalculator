import type { GpxTrackPoint } from "../types";
import { surfaceClass } from "./surfaceRoad";

/** Category from easiest to hardest; null is a climb below Cat 4. */
export type ClimbCat = "4" | "3" | "2" | "1" | "HC";

export interface Climb {
  startKm: number;
  endKm: number;
  /** Height gained from the bottom to the top, m. */
  gainM: number;
  /** Average grade, %. */
  avgPct: number;
  /** Steepest 100 m, %. */
  maxPct: number;
  /** Length (m) × average grade (%). */
  score: number;
  /** Category, or null below Cat 4. */
  cat: ClimbCat | null;
  /** Share of the climb's tagged distance that's unpaved, 0–100; null without surface codes. */
  unpavedPct: number | null;
}

/** Score needed for each category, hardest first (length m × grade %). */
export const CLIMB_CAT_SCORES: readonly [ClimbCat, number][] = [
  ["HC", 80_000],
  ["1", 64_000],
  ["2", 32_000],
  ["3", 16_000],
  ["4", 8_000],
];

/** A climb averages at least this grade… */
export const CLIMB_MIN_AVG_PCT = 3;
/** …over at least this distance. */
export const CLIMB_MIN_LENGTH_KM = 0.5;

/** Elevation is resampled at this spacing, m. */
const STEP_M = 20;
/** Smoothing: average of this many samples either side (140 m window). */
const SMOOTH_HALF = 3;
/** A dip ends a climb once it drops this far below the top, m… */
const END_DROP_M = 10;
/** …or this share of the height gained so far, whichever is more. */
const END_DROP_SHARE = 0.25;
/** A climb also ends after this long without a new high, m. */
const END_FLAT_M = 800;
/** Max grade is measured over this many samples (100 m). */
const MAX_GRADE_SAMPLES = 5;

/** The category for a score, or null below Cat 4. */
export function climbCategory(score: number): ClimbCat | null {
  for (const [cat, min] of CLIMB_CAT_SCORES) if (score >= min) return cat;
  return null;
}

/** Elevation every STEP_M metres along the whole track, smoothed. */
function resample(track: GpxTrackPoint[]): number[] {
  const totalM = track[track.length - 1].cumDist * 1000;
  const n = Math.floor(totalM / STEP_M) + 1;
  const raw = new Array<number>(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const km = (i * STEP_M) / 1000;
    while (j < track.length - 2 && track[j + 1].cumDist < km) j++;
    const a = track[j];
    const b = track[j + 1];
    const span = b.cumDist - a.cumDist;
    const t = span > 0 ? Math.min(1, Math.max(0, (km - a.cumDist) / span)) : 0;
    raw[i] = a.ele + t * (b.ele - a.ele);
  }
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let cnt = 0;
    for (let k = i - SMOOTH_HALF; k <= i + SMOOTH_HALF; k++) {
      if (k >= 0 && k < n && Number.isFinite(raw[k])) {
        sum += raw[k];
        cnt++;
      }
    }
    out[i] = cnt ? sum / cnt : 0;
  }
  return out;
}

/** Share of [startKm, endKm] tagged unpaved, of the part with a known surface. */
function unpavedShare(
  track: GpxTrackPoint[],
  startKm: number,
  endKm: number,
): number | null {
  let known = 0;
  let unpaved = 0;
  for (let i = 0; i < track.length - 1; i++) {
    const p = track[i];
    if (track[i + 1].cumDist <= startKm) continue;
    if (p.cumDist >= endKm) break;
    const len =
      Math.min(track[i + 1].cumDist, endKm) - Math.max(p.cumDist, startKm);
    const cls = surfaceClass(p.surface);
    if (!(len > 0) || cls === "unknown") continue;
    known += len;
    if (cls === "gravel" || cls === "unpaved") unpaved += len;
  }
  return known > 0 ? Math.round((unpaved / known) * 100) : null;
}

/**
 * Every climb on the track. A climb runs from a low point to the highest
 * point before the road drops more than 10 m (or a quarter of the height
 * gained), or goes 800 m without a new high; it counts when it averages at
 * least 3% over at least 0.5 km. Elevation is resampled every 20 m and
 * smoothed over 140 m first, so GPS noise doesn't make or break climbs.
 */
export function detectClimbs(track: GpxTrackPoint[]): Climb[] {
  if (track.length < 2 || !(track[track.length - 1].cumDist > 0)) return [];
  const ele = resample(track);
  const n = ele.length;
  const climbs: Climb[] = [];

  let i = 0;
  while (i < n - 1) {
    let lo = i;
    let hi = i;
    let k = i;
    while (k < n - 1) {
      k++;
      if (ele[k] > ele[hi]) hi = k;
      if (hi === lo && ele[k] <= ele[lo]) {
        // Still going down: move the bottom along.
        lo = k;
        hi = k;
        continue;
      }
      const gain = ele[hi] - ele[lo];
      const drop = ele[hi] - ele[k];
      if (
        drop > Math.max(END_DROP_M, END_DROP_SHARE * gain) ||
        (k - hi) * STEP_M > END_FLAT_M
      ) {
        break;
      }
    }

    const lengthM = (hi - lo) * STEP_M;
    const gainM = ele[hi] - ele[lo];
    const avgPct = lengthM > 0 ? (gainM / lengthM) * 100 : 0;
    if (lengthM >= CLIMB_MIN_LENGTH_KM * 1000 && avgPct >= CLIMB_MIN_AVG_PCT) {
      let maxPct = avgPct;
      for (let q = lo; q + MAX_GRADE_SAMPLES <= hi; q++) {
        const g =
          ((ele[q + MAX_GRADE_SAMPLES] - ele[q]) /
            (MAX_GRADE_SAMPLES * STEP_M)) *
          100;
        if (g > maxPct) maxPct = g;
      }
      const startKm = (lo * STEP_M) / 1000;
      const endKm = (hi * STEP_M) / 1000;
      const score = lengthM * avgPct;
      climbs.push({
        startKm,
        endKm,
        gainM,
        avgPct,
        maxPct,
        score,
        cat: climbCategory(score),
        unpavedPct: unpavedShare(track, startKm, endKm),
      });
    }
    // Carry on from where this one ended (its top, if it rose at all).
    i = hi > lo ? Math.max(k, hi + 1) : k;
  }
  return climbs;
}

const cache = new WeakMap<GpxTrackPoint[], Climb[]>();

/**
 * The climbs that start between startKm and endKm. The whole track is worked
 * out once and kept, so a climb that crosses a split end stays one climb and
 * belongs to the split it starts in.
 */
export function climbsBetween(
  track: GpxTrackPoint[],
  startKm: number,
  endKm: number,
): Climb[] {
  let all = cache.get(track);
  if (!all) {
    all = detectClimbs(track);
    cache.set(track, all);
  }
  return all.filter((c) => c.startKm >= startKm && c.startKm < endKm);
}

// ── Which climbs are listed (user settings) ────────────────────────────────

/** "all" lists every climb; otherwise the lowest category listed. */
export type ClimbMinCat = "all" | "4" | "3" | "2";

export const DEFAULT_CLIMB_MIN_CAT: ClimbMinCat = "4";
/** A climb with a 100 m stretch this steep is listed whatever its category. */
export const DEFAULT_CLIMB_STEEP_PCT = 12;
export const CLIMB_STEEP_PCT_RANGE: readonly [number, number] = [4, 30];

const CAT_RANK: Record<ClimbCat, number> = {
  "4": 1,
  "3": 2,
  "2": 3,
  "1": 4,
  HC: 5,
};

export interface ClimbFilter {
  minCat?: ClimbMinCat;
  /** Null turns the steep-pitch rule off; undefined uses the default. */
  steepPct?: number | null;
}

/** Whether the rider's settings list this climb. */
export function climbListed(c: Climb, f: ClimbFilter | undefined): boolean {
  const minCat = f?.minCat ?? DEFAULT_CLIMB_MIN_CAT;
  const steep =
    f?.steepPct === undefined ? DEFAULT_CLIMB_STEEP_PCT : f.steepPct;
  if (minCat === "all") return true;
  if (c.cat && CAT_RANK[c.cat] >= CAT_RANK[minCat]) return true;
  return steep != null && c.maxPct >= steep;
}

/** "Cat 4", "HC", or "Steep" for a listed climb below Cat 4. */
export function climbLabel(c: Climb): string {
  if (!c.cat) return "Steep";
  return c.cat === "HC" ? "HC" : `Cat ${c.cat}`;
}

export function normalizeClimbMinCat(v: unknown): ClimbMinCat | undefined {
  return v === "all" || v === "4" || v === "3" || v === "2" ? v : undefined;
}

/** A stored steep-pitch grade: null (off), a grade in range, or undefined. */
export function normalizeClimbSteepPct(v: unknown): number | null | undefined {
  if (v === null) return null;
  const [lo, hi] = CLIMB_STEEP_PCT_RANGE;
  return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi
    ? v
    : undefined;
}
