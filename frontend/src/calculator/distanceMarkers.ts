/**
 * Viewport-adaptive distance markers for route maps.
 *
 * Markers sit at round multiples of a "nice" step (0.1, 0.2, 0.5, 1, 2, 5 …
 * in the user's unit), counted from the course start. The step is chosen per
 * view so neighbouring labels sit about `minPx` apart on screen:
 *
 *  1. The map scale gives a first guess: along the route, labels can never be
 *     closer than step × scale, so smaller steps are never tried.
 *  2. Each candidate step is laid out over the visible stretches of route and
 *     the straight-line screen gaps between neighbouring labels are measured.
 *     Winding roads pull labels together on screen, so the step grows until
 *     most gaps clear `minPx`.
 *  3. A collision pass drops any label still too close to a kept label or to
 *     a pin (out-and-backs, switchbacks), and places direction arrows halfway
 *     between labels.
 *
 * Everything map-specific (projection, bounds) is passed in, so this module
 * has no Leaflet dependency and can be unit-tested.
 */

import type { UnitSystem } from "../types";

export const KM_PER_MI = 1.60934;

/** Candidate steps, in the user's unit (mi or km), smallest first. */
export const NICE_STEPS = [
  0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000,
] as const;

/** Default minimum on-screen spacing between neighbouring labels. */
export const DEFAULT_MIN_PX = 80;

/** Share of label gaps allowed under the threshold before the step grows. */
const MAX_TIGHT_SHARE = 0.2;
/** Hysteresis: keep the current step unless the view moves past ±15 %. */
const HYSTERESIS = 0.15;

export interface RouteSample {
  km: number;
  lat: number;
  lon: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Screen-space rectangle (pixels). */
export interface ScreenBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DistanceLabel {
  key: string;
  km: number;
  lat: number;
  lon: number;
  label: string;
  /** Screen offset of the label from its route point, when nudged off a pin. */
  dx: number;
  dy: number;
}

export interface DirectionArrow {
  key: string;
  km: number;
  lat: number;
  lon: number;
  bearing: number;
}

export interface DistanceMarkerLayout {
  /** Chosen step in the user's unit, or null when nothing is in view. */
  step: number | null;
  labels: DistanceLabel[];
  arrows: DirectionArrow[];
}

export interface LayoutInput {
  /** Route thinned to ~50 m, already limited to the map's km range. */
  samples: RouteSample[];
  /** km range the markers may cover (course or split/transit leg). */
  rangeStartKm: number;
  rangeEndKm: number;
  /** Full course length; no label is placed at the very start or finish. */
  courseEndKm: number;
  unitSystem: UnitSystem;
  /** Ground scale at the view centre, in screen pixels per km. */
  pxPerKm: number;
  /** True when a lat/lon is inside the (padded) viewport. */
  inView: (lat: number, lon: number) => boolean;
  /** Lat/lon → screen pixels. */
  project: (lat: number, lon: number) => ScreenPoint;
  /** Exact position on the route at a km (from the full track). */
  locate: (km: number) => { lat: number; lon: number } | null;
  /** Bearing of travel at a km, 0 = north. */
  bearingAt: (km: number, spanKm: number) => number | null;
  /** Screen boxes of pins that labels and arrows should not cover. */
  avoid?: ScreenBox[];
  minPx?: number;
  /** Step used for the previous view, for hysteresis. */
  prevStep?: number | null;
}

/** Thin a track to roughly one sample every `spacingKm`, within a range. */
export function sampleRoute(
  track: ReadonlyArray<{ cumDist: number; lat: number; lon: number }>,
  startKm: number,
  endKm: number,
  spacingKm = 0.05,
): RouteSample[] {
  const out: RouteSample[] = [];
  let lastKm = -Infinity;
  for (let i = 0; i < track.length; i++) {
    const p = track[i];
    if (p.cumDist < startKm) {
      // Keep the last point before the range so the first run starts on it.
      const next = track[i + 1];
      if (!next || next.cumDist < startKm) continue;
    }
    if (p.cumDist > endKm) {
      out.push({ km: p.cumDist, lat: p.lat, lon: p.lon });
      break;
    }
    if (p.cumDist - lastKm >= spacingKm || i === track.length - 1) {
      out.push({ km: p.cumDist, lat: p.lat, lon: p.lon });
      lastKm = p.cumDist;
    }
  }
  return out;
}

/**
 * km spans of route that pass through the view. Each span runs from the
 * sample before the route enters the view to the sample after it leaves.
 */
export function visibleRuns(
  samples: RouteSample[],
  inView: (lat: number, lon: number) => boolean,
): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let runStart: number | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (inView(s.lat, s.lon)) {
      if (runStart == null) runStart = samples[Math.max(0, i - 1)].km;
    } else if (runStart != null) {
      runs.push([runStart, s.km]);
      runStart = null;
    }
  }
  if (runStart != null) runs.push([runStart, samples[samples.length - 1].km]);
  return runs;
}

/** Decimal places a label needs for a given step. */
function decimalsFor(step: number): number {
  return step < 1 ? 1 : 0;
}

export function formatMarkerLabel(
  value: number,
  step: number,
  unitSystem: UnitSystem,
): string {
  const d = decimalsFor(step);
  const unit = unitSystem === "imperial" ? "mi" : "km";
  return `${value.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })} ${unit}`;
}

interface Candidate {
  n: number;
  run: number;
  km: number;
  lat: number;
  lon: number;
  pt: ScreenPoint;
}

/** Label candidates for one step: every multiple inside a visible run. */
function candidatesFor(
  step: number,
  runs: Array<[number, number]>,
  input: LayoutInput,
): Candidate[] {
  const unitKm = input.unitSystem === "imperial" ? KM_PER_MI : 1;
  const stepKm = step * unitKm;
  const lo = Math.max(input.rangeStartKm, 0);
  const hi = Math.min(input.rangeEndKm, input.courseEndKm);
  const eps = 1e-6;
  const out: Candidate[] = [];
  runs.forEach(([a, b], run) => {
    const from = Math.ceil((Math.max(a, lo) - eps) / stepKm);
    const to = Math.floor((Math.min(b, hi) + eps) / stepKm);
    for (let n = Math.max(from, 1); n <= to; n++) {
      const km = n * stepKm;
      if (km >= input.courseEndKm - eps) break;
      const pos = input.locate(km);
      if (!pos) continue;
      out.push({ n, run, km, ...pos, pt: input.project(pos.lat, pos.lon) });
    }
  });
  return out;
}

const dist = (a: ScreenPoint, b: ScreenPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y);

const overlaps = (a: ScreenBox, b: ScreenBox, pad = 0) =>
  a.x1 - pad < b.x2 &&
  b.x1 - pad < a.x2 &&
  a.y1 - pad < b.y2 &&
  b.y1 - pad < a.y2;

/**
 * Approximate box of a distance label (`.split-map-tick-label`: 0.62rem bold,
 * centred on the point, anchored 9px below its top edge).
 */
export function labelBox(
  pt: ScreenPoint,
  text: string,
  dx = 0,
  dy = 0,
): ScreenBox {
  const w = labelWidth(text);
  const x = pt.x + dx;
  const y = pt.y + dy;
  return { x1: x - w / 2, y1: y - 9, x2: x + w / 2, y2: y + 7 };
}

const labelWidth = (text: string) => 10 + text.length * 6;

/** Where a label may sit relative to its point: on it, below, right, left. */
function labelOffsets(text: string): Array<[number, number]> {
  const side = labelWidth(text) / 2 + 6;
  return [
    [0, 0],
    [0, 16],
    [side, 0],
    [-side, 0],
  ];
}

const arrowBox = (pt: ScreenPoint): ScreenBox => ({
  x1: pt.x - 8,
  y1: pt.y - 8,
  x2: pt.x + 8,
  y2: pt.y + 8,
});

/** True when neighbouring labels at this step mostly clear `thresholdPx`. */
function stepFits(cands: Candidate[], thresholdPx: number): boolean {
  let gaps = 0;
  let tight = 0;
  for (let i = 1; i < cands.length; i++) {
    const a = cands[i - 1];
    const b = cands[i];
    if (a.run !== b.run || b.n !== a.n + 1) continue;
    gaps++;
    if (dist(a.pt, b.pt) < thresholdPx) tight++;
  }
  return gaps === 0 || tight <= gaps * MAX_TIGHT_SHARE;
}

/** Lay out labels and arrows for the current view. */
export function layoutDistanceMarkers(
  input: LayoutInput,
): DistanceMarkerLayout {
  const empty: DistanceMarkerLayout = { step: null, labels: [], arrows: [] };
  if (input.samples.length < 2 || !(input.pxPerKm > 0)) return empty;
  const runs = visibleRuns(input.samples, input.inView);
  if (runs.length === 0) return empty;

  const minPx = input.minPx ?? DEFAULT_MIN_PX;
  const unitKm = input.unitSystem === "imperial" ? KM_PER_MI : 1;
  const alongPx = (step: number) => step * unitKm * input.pxPerKm;

  const cache = new Map<number, Candidate[]>();
  const cands = (i: number) => {
    const step = NICE_STEPS[i];
    let c = cache.get(step);
    if (!c) {
      c = candidatesFor(step, runs, input);
      cache.set(step, c);
    }
    return c;
  };
  const fits = (i: number, threshold: number) =>
    alongPx(NICE_STEPS[i]) >= threshold && stepFits(cands(i), threshold);

  let chosen = -1;
  const prevIdx =
    input.prevStep != null
      ? NICE_STEPS.indexOf(input.prevStep as (typeof NICE_STEPS)[number])
      : -1;
  if (
    prevIdx >= 0 &&
    fits(prevIdx, minPx * (1 - HYSTERESIS)) &&
    !(prevIdx > 0 && fits(prevIdx - 1, minPx * (1 + HYSTERESIS)))
  ) {
    chosen = prevIdx;
  }
  if (chosen < 0) {
    let i = NICE_STEPS.findIndex((s) => alongPx(s) >= minPx);
    if (i < 0) i = NICE_STEPS.length - 1;
    while (i < NICE_STEPS.length - 1 && !fits(i, minPx)) i++;
    chosen = i;
  }

  const step = NICE_STEPS[chosen];
  const stepKm = step * unitKm;

  // Collision pass: drop labels that overlap a pin or crowd a kept label.
  const avoid = input.avoid ?? [];
  const labelGap = minPx * 0.5;
  const labels: DistanceLabel[] = [];
  const keptPts: ScreenPoint[] = [];
  const keptBoxes: ScreenBox[] = [];
  for (const c of cands(chosen)) {
    const value = Math.round(c.n * step * 10) / 10;
    const text = formatMarkerLabel(value, step, input.unitSystem);
    if (keptPts.some((p) => dist(p, c.pt) < labelGap)) continue;
    // Nudge the label beside its point when a pin or label covers it.
    const spot = labelOffsets(text)
      .map(([dx, dy]) => ({ dx, dy, box: labelBox(c.pt, text, dx, dy) }))
      .find(
        ({ box }) =>
          !avoid.some((b) => overlaps(b, box, 2)) &&
          !keptBoxes.some((b) => overlaps(b, box, 6)),
      );
    if (!spot) continue;
    keptPts.push(c.pt);
    keptBoxes.push(spot.box);
    labels.push({
      key: `t${value}`,
      km: c.km,
      lat: c.lat,
      lon: c.lon,
      label: text,
      dx: spot.dx,
      dy: spot.dy,
    });
  }

  // Arrows halfway between multiples, clear of labels, pins and each other.
  const arrows: DirectionArrow[] = [];
  const arrowPts: ScreenPoint[] = [];
  const lo = Math.max(input.rangeStartKm, 0);
  const hi = Math.min(input.rangeEndKm, input.courseEndKm);
  const span = Math.min(0.15, stepKm / 4);
  for (const [a, b] of runs) {
    const from = Math.ceil(Math.max(a, lo) / stepKm - 0.5);
    const to = Math.floor(Math.min(b, hi) / stepKm - 0.5);
    for (let n = Math.max(from, 0); n <= to; n++) {
      const km = (n + 0.5) * stepKm;
      const pos = input.locate(km);
      const bearing = input.bearingAt(km, span);
      if (!pos || bearing == null) continue;
      const pt = input.project(pos.lat, pos.lon);
      const box = arrowBox(pt);
      if (keptBoxes.some((b) => overlaps(b, box, 4))) continue;
      if (avoid.some((b) => overlaps(b, box, 2))) continue;
      if (arrowPts.some((p) => dist(p, pt) < minPx * 0.4)) continue;
      arrowPts.push(pt);
      arrows.push({
        key: `a${Math.round((n + 0.5) * step * 100)}`,
        km,
        ...pos,
        bearing,
      });
    }
  }

  return { step, labels, arrows };
}
