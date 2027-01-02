/**
 * Quick Setup: lay out segments and splits along a distance so they add up to
 * it exactly. Pure logic; the dialog lives in components/QuickSetupDialog.
 *
 * All arithmetic is done in whole tenths of the plan's unit, so the splits of
 * a plan always sum to the distance asked for, with no float drift.
 */
import type {
  CourseForm,
  GpxTrackPoint,
  GpxWaypoint,
  SegmentForm,
  UnitSystem,
} from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { placeOnTrack } from "./gpxParser";

import type { LeftoverRule, SegmentMode, SplitMode } from "./quickSetupPrefs";
export type { LeftoverRule, SegmentMode, SplitMode } from "./quickSetupPrefs";
export {
  DEFAULT_QUICK_SETUP_PREFS,
  defaultQuickSetupPrefs,
  sanitizeQuickSetupPrefs,
  type QuickSetupPrefs,
} from "./quickSetupPrefs";

/** Most segments and splits one Quick Setup may build. */
import { MAX_SEGMENTS, MAX_SPLITS } from "./quickSetupPrefs";
export { MAX_SEGMENTS, MAX_SPLITS };
/** A split shorter than this (plan units) gets a warning. */
export const TINY_SPLIT = 2;

const KM_PER_MI = 1.60934;

export interface QuickSetupLayout {
  /** Distance to lay out, in plan units. */
  total: number;
  segmentMode: SegmentMode;
  /** Segment length (mode "length") or number of segments (mode "count"). */
  segmentValue: number;
  /** Mode "points": where segments end, measured from the start of the range. */
  cuts?: number[];
  splitMode: SplitMode;
  /** Split length (mode "length") or splits per segment (mode "count"). */
  splitValue: number;
  leftover: LeftoverRule;
  /** With "short": a leftover shorter than this is added to the split before it. */
  foldUnder: number;
  /** Starts (from the range's start) of segments to build as transit. */
  transitStarts?: number[];
}

export interface PlannedSegment {
  /** From the start of the range, plan units. */
  start: number;
  length: number;
  /** Split lengths, plan units; one for a transit segment. */
  splits: number[];
  transit: boolean;
}

export type QuickSetupPlan =
  | { ok: true; segments: PlannedSegment[]; splitCount: number }
  | { ok: false; error: string };

const toTenths = (x: number) => Math.round(x * 10);
const fromTenths = (t: number) => t / 10;

/** `t` tenths in `n` near-equal parts (they differ by at most one tenth). */
function equalTenths(t: number, n: number): number[] {
  const base = Math.floor(t / n);
  const extra = t - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/** How many pieces dividing `t` by unit `u` makes, before building them. */
function pieceCount(
  t: number,
  u: number,
  rule: LeftoverRule,
  fold: number,
): number {
  const n = Math.floor(t / u);
  const rem = t - n * u;
  if (n === 0) return 1;
  if (rem === 0) return n;
  if (rule === "spread") return rem * 2 >= u ? n + 1 : n;
  if (rule === "merge" || rem < fold) return n;
  return n + 1;
}

/** Divide `t` tenths into pieces of `u` tenths; the leftover follows `rule`. */
function divideTenths(
  t: number,
  u: number,
  rule: LeftoverRule,
  fold: number,
): number[] {
  const n = Math.floor(t / u);
  const rem = t - n * u;
  if (n === 0) return [t];
  const pieces = Array<number>(n).fill(u);
  if (rem === 0) return pieces;
  if (rule === "spread") return equalTenths(t, rem * 2 >= u ? n + 1 : n);
  if (rule === "merge" || rem < fold) {
    pieces[n - 1] += rem;
    return pieces;
  }
  pieces.push(rem);
  return pieces;
}

/**
 * What one leftover rule does to `total` divided by `unit` (plan units), for
 * the dialog's examples: the last piece, the piece count, and the leftover.
 */
export function leftoverExample(
  total: number,
  unit: number,
  rule: LeftoverRule,
  foldUnder: number,
): { pieces: number; first: number; last: number; leftover: number } | null {
  const t = toTenths(total);
  const u = toTenths(unit);
  if (!(t > 0) || !(u > 0) || t / u > MAX_SPLITS) return null;
  const parts = divideTenths(t, u, rule, toTenths(foldUnder));
  return {
    pieces: parts.length,
    first: fromTenths(parts[0]),
    last: fromTenths(parts[parts.length - 1]),
    leftover: fromTenths(t - Math.floor(t / u) * u),
  };
}

/** Lay out segments and splits along `layout.total`. */
export function planQuickSetup(layout: QuickSetupLayout): QuickSetupPlan {
  const total = toTenths(layout.total);
  if (!Number.isFinite(layout.total) || total <= 0)
    return { ok: false, error: "Enter a distance to lay out." };
  const fold = Math.max(0, toTenths(layout.foldUnder) || 0);

  // ── Segments ──
  let segLens: number[];
  if (layout.segmentMode === "points") {
    const cuts = [...new Set((layout.cuts ?? []).map(toTenths))]
      .filter((c) => c > 0 && c < total)
      .sort((a, b) => a - b);
    if (cuts.length + 1 > MAX_SEGMENTS)
      return {
        ok: false,
        error: `Pick at most ${MAX_SEGMENTS - 1} route points.`,
      };
    segLens = [];
    let prev = 0;
    for (const c of cuts) {
      segLens.push(c - prev);
      prev = c;
    }
    segLens.push(total - prev);
  } else if (layout.segmentMode === "count") {
    const n = Math.floor(layout.segmentValue);
    if (!(n >= 1)) return { ok: false, error: "Enter how many segments." };
    if (n > MAX_SEGMENTS)
      return { ok: false, error: `Use at most ${MAX_SEGMENTS} segments.` };
    if (n > total)
      return { ok: false, error: "Too many segments for this distance." };
    segLens = equalTenths(total, n);
  } else {
    const u = toTenths(layout.segmentValue);
    if (!(u > 0)) return { ok: false, error: "Enter a segment length." };
    if (pieceCount(total, u, layout.leftover, fold) > MAX_SEGMENTS)
      return {
        ok: false,
        error: `That makes more than ${MAX_SEGMENTS} segments. Use longer segments.`,
      };
    segLens = divideTenths(total, u, layout.leftover, fold);
  }

  // ── Splits ──
  const transit = new Set((layout.transitStarts ?? []).map(toTenths));
  const segments: PlannedSegment[] = [];
  let start = 0;
  let splitCount = 0;
  for (const len of segLens) {
    const isTransit = transit.has(start);
    let parts: number[];
    if (isTransit) {
      parts = [len];
    } else if (layout.splitMode === "count") {
      const k = Math.floor(layout.splitValue);
      if (!(k >= 1))
        return { ok: false, error: "Enter how many splits per segment." };
      if (k > len)
        return {
          ok: false,
          error: "Too many splits for a segment this short.",
        };
      if (splitCount + k > MAX_SPLITS)
        return {
          ok: false,
          error: `That makes more than ${MAX_SPLITS} splits.`,
        };
      parts = equalTenths(len, k);
    } else {
      const u = toTenths(layout.splitValue);
      if (!(u > 0)) return { ok: false, error: "Enter a split length." };
      if (splitCount + pieceCount(len, u, layout.leftover, fold) > MAX_SPLITS)
        return {
          ok: false,
          error: `That makes more than ${MAX_SPLITS} splits. Use longer splits.`,
        };
      parts = divideTenths(len, u, layout.leftover, fold);
    }
    splitCount += parts.length;
    segments.push({
      start: fromTenths(start),
      length: fromTenths(len),
      splits: parts.map(fromTenths),
      transit: isTransit,
    });
    start += len;
  }
  return { ok: true, segments, splitCount };
}

// ── Building the form ───────────────────────────────────────────────────────

export interface BuildOptions {
  /** "target_distance" writes cumulative markers instead of split lengths. */
  mode: CourseForm["mode"];
  /** Where the new segments begin on the course (plan units); 0 when replacing. */
  startAt: number;
  /** Sleep per segment, minutes (string as the form keeps it). */
  sleep: string;
  /** No sleep after the last segment built. */
  skipLastSleep: boolean;
  /** Transit time per transit segment (minutes), keyed by its planned start. */
  transitMinutes?: Record<string, string>;
}

/** A distance as the form stores it: "50", "12.7". */
const distanceString = (x: number) => String(Math.round(x * 10) / 10);

export function transitKey(start: number): string {
  return (Math.round(start * 10) / 10).toFixed(1);
}

/** The planned segments as form segments, ready to put in the plan. */
export function buildQuickSetupSegments(
  segments: PlannedSegment[],
  opts: BuildOptions,
): SegmentForm[] {
  const isTarget = opts.mode === "target_distance";
  let cursor = opts.startAt;
  return segments.map((seg, i) => {
    const last = i === segments.length - 1;
    const splits = seg.splits.map((len) => {
      cursor += len;
      return {
        ...makeDefaultSplit(),
        distance: isTarget ? distanceString(cursor) : distanceString(len),
      };
    });
    const sleep =
      seg.transit || (last && opts.skipLastSleep) ? "0" : opts.sleep || "0";
    return {
      ...makeDefaultSegment(),
      sleep_time: sleep,
      splitCount: String(splits.length),
      splits,
      nullified: seg.transit,
      fixed_elapsed_time: seg.transit
        ? (opts.transitMinutes?.[transitKey(seg.start)] ?? "")
        : "",
    };
  });
}

// ── What the plan has now ───────────────────────────────────────────────────

/** Where the plan's last split ends, in plan units (0 for an empty plan). */
export function planEnd(form: CourseForm): number {
  let cumulative = 0;
  let marker = 0;
  for (const seg of form.segments) {
    for (const sp of seg.splits) {
      const raw = parseFloat(sp.distance);
      const d = Number.isFinite(raw) ? raw : 0;
      if (form.mode === "target_distance") {
        cumulative += Math.max(0, d - marker);
        marker = d || marker;
      } else {
        cumulative += Math.max(0, d);
      }
    }
  }
  return Math.round(cumulative * 10) / 10;
}

export interface PlanContents {
  segments: number;
  splits: number;
  /** Segments and splits with a name. */
  names: number;
  /** Rest and intermediate stops that are on. */
  stops: number;
  /** Whether any split has a distance: an empty plan needs no confirmation. */
  hasDistances: boolean;
}

/** What replacing the plan would throw away. */
export function planContents(form: CourseForm): PlanContents {
  let splits = 0;
  let names = 0;
  let stops = 0;
  let hasDistances = false;
  for (const seg of form.segments) {
    if (seg.name?.trim()) names++;
    for (const sp of seg.splits) {
      splits++;
      if (sp.name?.trim()) names++;
      if (sp.rest_stop?.enabled) stops++;
      if (sp.intermediate_stop?.enabled) stops++;
      const d = parseFloat(sp.distance);
      if (Number.isFinite(d) && d > 0) hasDistances = true;
    }
  }
  return { segments: form.segments.length, splits, names, stops, hasDistances };
}

// ── Route points ───────────────────────────────────────────────────────────

export interface RoutePoint {
  id: string;
  name: string;
  kind: "control" | "waypoint" | "poi";
  /** Distance from the route start, plan units. */
  at: number;
}

/** A waypoint further than this from the route is not offered. */
const MAX_OFF_ROUTE_M = 1000;

/**
 * Places along the route a segment can end at: RwGPS controls (exact, from
 * their track index), then GPX waypoints and RwGPS POIs near the route.
 * Sorted by distance; points at the very start or finish are left out.
 */
export function collectRoutePoints(
  track: GpxTrackPoint[] | null,
  sources: {
    coursePoints: GpxWaypoint[];
    waypoints: GpxWaypoint[];
    pois: GpxWaypoint[];
  },
  unitSystem: UnitSystem,
): RoutePoint[] {
  if (!track || track.length < 2) return [];
  const totalKm = track[track.length - 1].cumDist;
  const toUnits = (km: number) =>
    Math.round((unitSystem === "imperial" ? km / KM_PER_MI : km) * 10) / 10;
  const end = toUnits(totalKm);
  const out: RoutePoint[] = [];
  sources.coursePoints.forEach((cp, i) => {
    if (cp.description?.trim().toLowerCase() !== "control") return;
    const pt = cp.cueTrackIndex != null ? track[cp.cueTrackIndex] : undefined;
    if (!pt) return;
    out.push({
      id: `c${i}`,
      name: cp.name || "Control",
      kind: "control",
      at: toUnits(pt.cumDist),
    });
  });
  const near = (
    list: GpxWaypoint[],
    kind: RoutePoint["kind"],
    prefix: string,
  ) =>
    list.forEach((wp, i) => {
      const hit = placeOnTrack(track, wp.lat, wp.lon, 0, totalKm);
      if (!hit || hit.offRouteM > MAX_OFF_ROUTE_M) return;
      out.push({
        id: `${prefix}${i}`,
        name: wp.name || "Waypoint",
        kind,
        at: toUnits(hit.km),
      });
    });
  near(sources.waypoints, "waypoint", "w");
  near(sources.pois, "poi", "p");
  return out
    .filter((p) => p.at > 0 && p.at < end)
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
}

/** km → plan units, rounded to a tenth. */
export function kmToUnits(km: number, unitSystem: UnitSystem): number {
  return (
    Math.round((unitSystem === "imperial" ? km / KM_PER_MI : km) * 10) / 10
  );
}

/** Plan units → km. */
export function unitsToKm(x: number, unitSystem: UnitSystem): number {
  return unitSystem === "imperial" ? x * KM_PER_MI : x;
}
