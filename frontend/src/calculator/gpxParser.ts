/**
 * GPX parsing and elevation profile computation.
 * No external libraries — uses DOMParser (available in all modern browsers and Vite's build).
 */

import tzlookup from "tz-lookup";
import type { GpxTrackPoint, GradeBuckets, SplitGpxProfile } from "../types";
import type { GpxWaypoint } from "../types";
import { computeSurfaceRoadStats } from "./surfaceRoad";

// ── Grade bucket helpers ─────────────────────────────────────────────────────
/** Zero-initialised GradeBuckets (2 % resolution, 20 keys). */
const ZERO_GRADE_BUCKETS: GradeBuckets = Object.fromEntries([
  ...Array.from({ length: 9 }, (_, i) => [`b${(i + 1) * 2}`, 0]),
  ["b18plus", 0],
  ...Array.from({ length: 9 }, (_, i) => [`bn${(i + 1) * 2}`, 0]),
  ["bn18plus", 0],
]) as GradeBuckets;

/** Maps an absolute grade % to the 2%-resolution bucket key. */
function gradeBucketKey(
  absGrade: number,
  descent: boolean,
): keyof GradeBuckets {
  const raw = Math.ceil(absGrade / 2) * 2;
  const n = Math.max(2, raw);
  if (n > 18) return descent ? "bn18plus" : "b18plus";
  return (descent ? `bn${n}` : `b${n}`) as keyof GradeBuckets;
}

// ── Haversine distance ──────────────────────────────────────────────────────

function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Return the track point within [startKm, endKm] that is closest to
 * the given lat/lon.  Scoped to the split's boundary so a rest stop in
 * split 3 won't snap to a track point in split 1.
 * Returns null if `track` is empty or the boundary slice is empty.
 */
export function findNearestTrackPoint(
  track: GpxTrackPoint[],
  lat: number,
  lon: number,
  startKm: number,
  endKm: number,
): GpxTrackPoint | null {
  let best: GpxTrackPoint | null = null;
  let bestDist = Infinity;
  for (const pt of track) {
    if (pt.cumDist < startKm || pt.cumDist > endKm) continue;
    const d = haversineKm(lat, lon, pt.lat, pt.lon);
    if (d < bestDist) {
      bestDist = d;
      best = pt;
    }
  }
  return best;
}

/**
 * Where a place sits relative to a split: the course distance (km) of the
 * closest point on the track line within [startKm, endKm], and how far the
 * place is from it in metres. Measured to the line between track points,
 * not to the points themselves, so a sparse track doesn't push a roadside
 * place off the course. Null when the track doesn't reach the range.
 */
export function placeOnTrack(
  track: GpxTrackPoint[],
  lat: number,
  lon: number,
  startKm: number,
  endKm: number,
): { km: number; offRouteM: number } | null {
  if (track.length === 0 || endKm < startKm) return null;
  // Flat x/y in km around the place: fine at the scale of a split.
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.574;
  let best: { km: number; lat: number; lon: number; d2: number } | null = null;
  const consider = (km: number, pLat: number, pLon: number) => {
    const x = (pLon - lon) * kx;
    const y = (pLat - lat) * ky;
    const d2 = x * x + y * y;
    if (!best || d2 < best.d2) best = { km, lat: pLat, lon: pLon, d2 };
  };
  if (track.length === 1) {
    const p = track[0];
    if (p.cumDist >= startKm && p.cumDist <= endKm)
      consider(p.cumDist, p.lat, p.lon);
  }
  for (let i = 0; i + 1 < track.length; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (b.cumDist < startKm || a.cumDist > endKm) continue;
    const len = b.cumDist - a.cumDist;
    // The part of this piece inside the range, as fractions along it.
    const t0 = len > 0 ? Math.max(0, (startKm - a.cumDist) / len) : 0;
    const t1 = len > 0 ? Math.min(1, (endKm - a.cumDist) / len) : 0;
    const ax = (a.lon - lon) * kx;
    const ay = (a.lat - lat) * ky;
    const dx = (b.lon - a.lon) * kx;
    const dy = (b.lat - a.lat) * ky;
    const dd = dx * dx + dy * dy;
    const t = Math.min(
      t1,
      Math.max(t0, dd > 0 ? -(ax * dx + ay * dy) / dd : t0),
    );
    consider(
      a.cumDist + t * len,
      a.lat + t * (b.lat - a.lat),
      a.lon + t * (b.lon - a.lon),
    );
  }
  const found = best as { km: number; lat: number; lon: number } | null;
  if (!found) return null;
  return {
    km: found.km,
    offRouteM: haversineKm(lat, lon, found.lat, found.lon) * 1000,
  };
}

/**
 * How far past a split's end to look for course a search circle covers:
 * three times its radius, at least 1 km. The cap keeps a loop course that
 * comes back near this spot much later from counting as "ahead".
 */
export function aheadScanKm(radiusM: number): number {
  return Math.max(1, (3 * radiusM) / 1000);
}

/**
 * The course past fromKm that lies within a search circle: from fromKm up
 * to the last track point inside the circle, scanning at most
 * aheadScanKm(radiusM). The stretch can leave and re-enter the circle
 * (switchbacks); it is kept whole. Empty when no point ahead is inside.
 */
export function courseAheadInCircle(
  track: GpxTrackPoint[],
  fromKm: number,
  center: { lat: number; lon: number },
  radiusM: number,
): { points: GpxTrackPoint[]; endKm: number } {
  const radiusKm = radiusM / 1000;
  const maxKm = fromKm + aheadScanKm(radiusM);
  let lo = 0,
    hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist <= fromKm) lo = mid + 1;
    else hi = mid;
  }
  const firstIdx = lo;
  let lastInside = -1;
  for (let i = firstIdx; i < track.length; i++) {
    const pt = track[i];
    if (pt.cumDist > maxKm) break;
    if (haversineKm(center.lat, center.lon, pt.lat, pt.lon) <= radiusKm)
      lastInside = i;
  }
  if (lastInside < 0) return { points: [], endKm: fromKm };
  const start = interpolateLatLon(track, fromKm);
  const head: GpxTrackPoint[] = start
    ? [{ ...track[firstIdx], lat: start.lat, lon: start.lon, cumDist: fromKm }]
    : [];
  return {
    points: [...head, ...track.slice(firstIdx, lastInside + 1)],
    endKm: track[lastInside].cumDist,
  };
}

/** How close (m) a place must be to the course to count as on it. */
export const ON_COURSE_M = 200;

/**
 * How close (m) a place must be to the course to offer moving the split end
 * to it: a short detour from the end, as at a campground or a store set
 * back from the road.
 */
export const NEAR_COURSE_M = 600;

// ── GPX parsing ─────────────────────────────────────────────────────────────

/**
 * Parse a GPX XML string into an array of track points with cumulative
 * distances (in km) from the start of the track.
 */
export function parseGpx(xml: string): GpxTrackPoint[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr) throw new Error("Invalid GPX file");

  // getElementsByTagName works regardless of XML namespace (unlike querySelectorAll)
  const rawPts = Array.from(
    doc.getElementsByTagName("trkpt").length > 0
      ? doc.getElementsByTagName("trkpt")
      : doc.getElementsByTagName("rtept"),
  ) as Element[];

  if (rawPts.length === 0) throw new Error("No track points found in GPX");

  const points: GpxTrackPoint[] = [];
  let cumDist = 0;
  let prev: GpxTrackPoint | null = null;

  for (const pt of rawPts) {
    const lat = parseFloat(pt.getAttribute("lat") ?? "");
    const lon = parseFloat(pt.getAttribute("lon") ?? "");
    if (isNaN(lat) || isNaN(lon)) continue;

    const eleEl = pt.getElementsByTagName("ele")[0] ?? null;
    const ele = eleEl ? parseFloat(eleEl.textContent ?? "0") : 0;

    if (prev) {
      cumDist += haversineKm(prev.lat, prev.lon, lat, lon);
    }

    points.push({ lat, lon, ele, cumDist });
    prev = points[points.length - 1];
  }

  if (points.length === 0) {
    throw new Error("No valid track points found in GPX");
  }

  if (points.length < 2) {
    throw new Error("At least two track points are required in GPX");
  }

  return points;
}

/**
 * Parse a GPX XML string and return all `<wpt>` waypoints in the file.
 * Preserves name, description (from <desc> or <cmt>), and symbol (<sym>).
 */
export function parseGpxWaypoints(xml: string): GpxWaypoint[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr) return [];

  return Array.from(doc.getElementsByTagName("wpt"))
    .map((el): GpxWaypoint | null => {
      const lat = parseFloat(el.getAttribute("lat") ?? "");
      const lon = parseFloat(el.getAttribute("lon") ?? "");
      if (isNaN(lat) || isNaN(lon)) return null;
      const name =
        el.getElementsByTagName("name")[0]?.textContent?.trim() ?? "Waypoint";
      const description =
        el.getElementsByTagName("desc")[0]?.textContent?.trim() ||
        el.getElementsByTagName("cmt")[0]?.textContent?.trim() ||
        undefined;
      return { lat, lon, name, description, symbol: "food" as const };
    })
    .filter((w): w is GpxWaypoint => w !== null);
}

/**
 * Try to extract a dominant surface tag from GPX <extensions> elements.
 * Komoot, OsmAnd, and Garmin use varying tag names — we check the most common.
 */
function extractSurface(doc: Document): string {
  const surfaces: Record<string, number> = {};
  // Use getElementsByTagName (namespace-safe) with local tag names only
  for (const tagName of ["surface"]) {
    for (const el of Array.from(doc.getElementsByTagName(tagName))) {
      const val = (el.textContent ?? "").toLowerCase().trim();
      if (val) surfaces[val] = (surfaces[val] ?? 0) + 1;
    }
  }
  const entries = Object.entries(surfaces).sort((a, b) => b[1] - a[1]);
  return entries.length > 0 ? entries[0][0] : "unknown";
}

/** Parse surface tag from raw GPX XML — call once on file load, cache the result. */
export function extractSurfaceFromXml(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return extractSurface(doc);
}

// ── Elevation gain/loss — gpx.studio algorithm ──────────────────────────────

/**
 * Sliding-window average over a contiguous slice of points, maintained
 * incrementally via a running sum so the outer loop stays O(n).
 *
 * Mirrors the `windowSmoothing` / `distanceWindowSmoothing` helpers from
 * https://github.com/gpxstudio/gpx.studio (MIT licence).
 */
function windowSmoothing(
  left: number,
  right: number, // exclusive upper bound
  distFn: (i1: number, i2: number) => number, // distance in km
  windowKm: number,
  computeFn: (s: number, e: number) => number,
  callbackFn: (value: number, idx: number) => void,
): void {
  let start = left;
  for (let i = left; i < right; i++) {
    while (start + 1 < i && distFn(start, i) > windowKm) start++;
    let end = Math.min(i + 2, right);
    while (end < right && distFn(i, end) <= windowKm) end++;
    callbackFn(computeFn(start, end - 1), i);
  }
}

/**
 * Compute elevation gain and loss using the gpx.studio algorithm:
 *
 *  1. Ramer-Douglas-Peucker simplification (ε = 20 m in elevation-profile
 *     space) to identify significant terrain anchors.
 *  2. Within each pair of adjacent anchors, apply a 100 m distance-window
 *     moving average to the raw elevations, forcing the raw value at each
 *     anchor endpoint.
 *  3. Accumulate gain/loss on the smoothed signal.
 *
 * Produces results that match gpx.studio and are close to Garmin/Strava for
 * typical GPS data.
 *
 * @param points     - Ordered track points with .ele (m) and .cumDist (km)
 * @param rdpEpsM    - RDP perpendicular-distance tolerance in metres (default 20)
 * @param windowKm   - Smoothing window in km (default 0.1 = 100 m)
 */
export function computeElevGainLoss(
  points: { ele: number; cumDist: number }[],
  rdpEpsM = 20,
  windowKm = 0.1,
): { gainM: number; lossM: number } {
  if (points.length < 2) return { gainM: 0, lossM: 0 };

  // ── Step 1: RDP on (cumDist metres, ele metres) 2D plane ──────────────────
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [s, e] = stack.pop()!;
    if (e - s < 2) continue;
    const x1 = points[s].cumDist * 1000,
      y1 = points[s].ele;
    const x2 = points[e].cumDist * 1000,
      y2 = points[e].ele;
    const dx = x2 - x1,
      dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy);
    let maxD = 0,
      maxI = s + 1;
    for (let i = s + 1; i < e; i++) {
      const x3 = points[i].cumDist * 1000,
        y3 = points[i].ele;
      const d =
        len === 0
          ? Math.sqrt((x3 - x1) ** 2 + (y3 - y1) ** 2)
          : Math.abs(dy * x3 - dx * y3 + x2 * y1 - y2 * x1) / len;
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > rdpEpsM) {
      keep[maxI] = true;
      stack.push([s, maxI]);
      stack.push([maxI, e]);
    }
  }

  const anchors: number[] = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) anchors.push(i);

  // ── Step 2 & 3: per-segment 100 m smoothing + gain/loss accumulation ──────
  let gainM = 0,
    lossM = 0;

  for (let a = 0; a < anchors.length - 1; a++) {
    const segStart = anchors[a];
    const segEnd = anchors[a + 1];

    let cumulEle = 0;
    let currentStart = segStart;
    let currentEnd = segStart;
    let prevSmoothedEle = 0;

    windowSmoothing(
      segStart,
      segEnd + 1,
      (i1, i2) => points[i2].cumDist - points[i1].cumDist,
      windowKm,
      (s, e) => {
        for (let i = currentStart; i < s; i++) cumulEle -= points[i].ele;
        for (let i = currentEnd; i <= e; i++) cumulEle += points[i].ele;
        currentStart = s;
        currentEnd = e + 1;
        return cumulEle / (e - s + 1);
      },
      (smoothedEle, j) => {
        // Force raw GPS value at anchor endpoints
        if (j === segStart) {
          prevSmoothedEle = points[segStart].ele;
          return;
        }
        if (j === segEnd) smoothedEle = points[segEnd].ele;

        const delta = smoothedEle - prevSmoothedEle;
        if (delta > 0) gainM += delta;
        else lossM -= delta;
        prevSmoothedEle = smoothedEle;
      },
    );
  }

  return { gainM, lossM };
}

// ── Elevation despiking ──────────────────────────────────────────────────────

/** Half-width of the median filter run before the steepest-grade fit. */
const DESPIKE_HALF_WINDOW_KM = 0.025;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Running median of elevation over ±halfWindowKm, using the same number of
 * points on each side (at least one). A median leaves a steadily rising or
 * falling stretch unchanged, however steep, but drops isolated spikes and dips.
 * Endpoints use Tukey's end-point rule: the median of the raw value, its
 * filtered neighbour, and the line through the next two filtered points
 * extrapolated back, so a straight climb keeps its endpoints and an edge spike
 * is still removed.
 */
function medianFilterElevations(
  points: GpxTrackPoint[],
  halfWindowKm: number,
): number[] {
  const n = points.length;
  const raw = points.map((p) => p.ele);
  if (n < 3) return raw;

  const out = raw.slice();
  let lo = 0;
  let hi = 0;
  for (let i = 1; i < n - 1; i++) {
    const c = points[i].cumDist;
    while (points[lo].cumDist < c - halfWindowKm) lo++;
    while (hi + 1 < n && points[hi + 1].cumDist <= c + halfWindowKm) hi++;
    const k = Math.max(1, Math.min(i - lo, hi - i, i, n - 1 - i));
    out[i] = median(raw.slice(i - k, i + k + 1));
  }

  const endPoint = (end: number, near: number, far: number): number => {
    const run = points[far].cumDist - points[near].cumDist;
    const extrapolated =
      run > 0
        ? out[near] +
          ((out[near] - out[far]) *
            (points[near].cumDist - points[end].cumDist)) /
            run
        : out[near];
    return median([raw[end], out[near], extrapolated]);
  };
  out[0] = endPoint(0, 1, 2);
  out[n - 1] = endPoint(n - 1, n - 2, n - 3);
  return out;
}

// ── Split profile computation ────────────────────────────────────────────────

/**
 * Slice the track between startKm and endKm and compute elevation/grade
 * statistics for that segment.
 *
 * @param track   - Full course track (from parseGpx)
 * @param startKm - Distance from track start where this split begins (km)
 * @param endKm   - Distance from track start where this split ends (km)
 * @param surface - Pre-extracted dominant surface tag for the whole track
 */
export function computeSplitProfile(
  track: GpxTrackPoint[],
  startKm: number,
  endKm: number,
  surface: string,
): SplitGpxProfile {
  // Binary search: first index with cumDist >= startKm
  let lo = 0,
    hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist < startKm) lo = mid + 1;
    else hi = mid;
  }
  const startIdx = lo;

  // Binary search: first index with cumDist > endKm (exclusive upper bound)
  lo = startIdx;
  hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist <= endKm) lo = mid + 1;
    else hi = mid;
  }
  const endIdx = lo;

  if (endIdx === startIdx) {
    // Degenerate: no points in range — binary search for closest to midpoint
    const midKm = (startKm + endKm) / 2;
    lo = 0;
    hi = track.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (track[mid].cumDist < midKm) lo = mid + 1;
      else hi = mid;
    }
    const ci =
      lo > 0 &&
      lo < track.length &&
      Math.abs(track[lo - 1].cumDist - midKm) <
        Math.abs(track[lo].cumDist - midKm)
        ? lo - 1
        : Math.min(lo, track.length - 1);
    const closest = track[ci];
    return {
      elevGainM: 0,
      elevLossM: 0,
      avgGradePct: 0,
      steepPct: 0,
      gradeBuckets: ZERO_GRADE_BUCKETS,
      minGradePct: 0,
      maxGradePct: 0,
      surface,
      surfaceRoad: null,
      startLat: closest.lat,
      startLon: closest.lon,
      endLat: closest.lat,
      endLon: closest.lon,
      endTimezone: tzlookup(closest.lat, closest.lon),
      startKm,
      endKm,
    };
  }

  const slice = track.slice(startIdx, endIdx);
  const { gainM: elevGainM, lossM: elevLossM } = computeElevGainLoss(slice);

  // cumDist deltas are pre-computed at parse time — no haversine needed.
  let steepDistKm = 0;
  const bucketKm: GradeBuckets = { ...ZERO_GRADE_BUCKETS };
  let minGradePct = 0;
  let maxGradePct = 0;
  for (let i = 1; i < slice.length; i++) {
    const dEle = slice[i].ele - slice[i - 1].ele;
    const segDistKm = slice[i].cumDist - slice[i - 1].cumDist;
    if (segDistKm > 0) {
      const signedGradePct = (dEle / (segDistKm * 1000)) * 100;
      const absGrade = Math.abs(signedGradePct);
      if (absGrade > 5) steepDistKm += segDistKm;
      bucketKm[gradeBucketKey(absGrade, signedGradePct <= 0)] += segDistKm;
    }
  }
  // Min/max grade: fit a line through a centered 200 m window to suppress GPS
  // noise. A least-squares fit still bends towards a single bad sample (one
  // 80 m spike reads as ~48%), so a short median filter removes isolated
  // spikes and dips first.
  const GRADE_WINDOW_KM = 0.2;
  const GRADE_WINDOW_HALF_KM = GRADE_WINDOW_KM / 2;
  const despikedEle = medianFilterElevations(slice, DESPIKE_HALF_WINDOW_KM);
  let left = 0;
  let right = -1;
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;

  const addPoint = (idx: number): void => {
    const x = slice[idx].cumDist * 1000;
    const y = despikedEle[idx];
    count++;
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  };

  const removePoint = (idx: number): void => {
    const x = slice[idx].cumDist * 1000;
    const y = despikedEle[idx];
    count--;
    sumX -= x;
    sumY -= y;
    sumXX -= x * x;
    sumXY -= x * y;
  };

  for (let centerIdx = 0; centerIdx < slice.length; centerIdx++) {
    const centerKm = slice[centerIdx].cumDist;
    const lowerKm = centerKm - GRADE_WINDOW_HALF_KM;
    const upperKm = centerKm + GRADE_WINDOW_HALF_KM;

    while (left < slice.length && slice[left].cumDist < lowerKm) {
      if (left <= right) removePoint(left);
      left++;
    }

    while (right + 1 < slice.length && slice[right + 1].cumDist <= upperKm) {
      right++;
      addPoint(right);
    }

    if (count < 3) continue;

    const denom = count * sumXX - sumX * sumX;
    if (Math.abs(denom) < 1e-9) continue;

    const slopeMPerM = (count * sumXY - sumX * sumY) / denom;
    const signedGradePct = slopeMPerM * 100;
    if (signedGradePct < minGradePct) minGradePct = signedGradePct;
    if (signedGradePct > maxGradePct) maxGradePct = signedGradePct;
  }
  // Normalise bucket km → % of total split distance
  const bucketTotalKm = (
    Object.keys(bucketKm) as (keyof GradeBuckets)[]
  ).reduce((s, k) => s + bucketKm[k], 0);
  const gradeBuckets: GradeBuckets = { ...ZERO_GRADE_BUCKETS };
  if (bucketTotalKm > 0) {
    for (const k of Object.keys(bucketKm) as (keyof GradeBuckets)[]) {
      gradeBuckets[k] = Math.round((bucketKm[k] / bucketTotalKm) * 100);
    }
  }

  const totalDistKm = slice[slice.length - 1].cumDist - slice[0].cumDist;
  const splitDistKm = Math.max(totalDistKm, 0.001);
  const avgGradePct = (elevGainM / (splitDistKm * 1000)) * 100;
  const steepPct = (steepDistKm / splitDistKm) * 100;

  const startPt = slice[0];
  const endPt = slice[slice.length - 1];

  return {
    elevGainM: Math.round(elevGainM),
    elevLossM: Math.round(elevLossM),
    avgGradePct: Math.round(avgGradePct * 10) / 10,
    steepPct: Math.round(steepPct),
    gradeBuckets,
    minGradePct: Math.round(minGradePct * 10) / 10,
    maxGradePct: Math.round(maxGradePct * 10) / 10,
    surface,
    surfaceRoad: computeSurfaceRoadStats(track, startKm, endKm),
    startLat: startPt.lat,
    startLon: startPt.lon,
    endLat: endPt.lat,
    endLon: endPt.lon,
    endTimezone: tzlookup(endPt.lat, endPt.lon),
    startKm,
    endKm,
  };
}

/**
 * Interpolate a lat/lon coordinate at an arbitrary cumulative distance (km)
 * along the track. Uses binary search + linear interpolation between the two
 * bracketing track points. Returns null if the track is empty or km is
 * outside the track's range.
 */
export function interpolateLatLon(
  track: GpxTrackPoint[],
  km: number,
): { lat: number; lon: number } | null {
  if (track.length === 0) return null;
  if (km <= track[0].cumDist) return { lat: track[0].lat, lon: track[0].lon };
  const last = track[track.length - 1];
  if (km >= last.cumDist) return { lat: last.lat, lon: last.lon };

  // Binary search for the first point with cumDist >= km
  let lo = 0,
    hi = track.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist < km) lo = mid + 1;
    else hi = mid;
  }
  const b = track[lo];
  const a = track[lo - 1];
  const span = b.cumDist - a.cumDist;
  const t = span < 1e-10 ? 0 : (km - a.cumDist) / span;
  return {
    lat: a.lat + t * (b.lat - a.lat),
    lon: a.lon + t * (b.lon - a.lon),
  };
}

/**
 * Slice raw track points between startKm and endKm (inclusive of boundary
 * points). Used for GPX export of individual splits.
 */
export function sliceTrackPoints(
  track: GpxTrackPoint[],
  startKm: number,
  endKm: number,
): GpxTrackPoint[] {
  let lo = 0,
    hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist < startKm) lo = mid + 1;
    else hi = mid;
  }
  const startIdx = lo;

  lo = startIdx;
  hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist <= endKm) lo = mid + 1;
    else hi = mid;
  }
  const endIdx = lo;

  return track.slice(startIdx, endIdx);
}

/**
 * Return the inclusive track-point index range that best matches a km range.
 * The start index is the first point at or after startKm, and the end index is
 * the last point at or before endKm.
 */
export function getTrackPointHighlightIndices(
  track: GpxTrackPoint[],
  startKm: number,
  endKm: number,
): [number, number] | null {
  if (track.length === 0) return null;

  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist < startKm) lo = mid + 1;
    else hi = mid;
  }
  const startIdx = Math.min(lo, track.length - 1);

  lo = 0;
  hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (track[mid].cumDist <= endKm) lo = mid + 1;
    else hi = mid;
  }
  const endIdx = Math.max(0, lo - 1);

  if (endIdx < startIdx) return null;
  return [startIdx, endIdx];
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Format rest stop opening hours into a human-readable description string.
 */
export function formatRestStopHours(openHours: Record<string, string>): string {
  if (!openHours || Object.keys(openHours).length === 0) {
    return "Hours not specified";
  }
  if (openHours.fixed) {
    return openHours.fixed;
  }
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const hoursList = ["0", "1", "2", "3", "4", "5", "6"]
    .map((i) => openHours[i])
    .filter(Boolean);
  if (hoursList.length === 0) {
    return "Hours not specified";
  }
  const allSame = hoursList.every((h) => h === hoursList[0]);
  if (allSame) {
    return hoursList[0];
  }
  const grouped: Array<{ days: string[]; hours: string }> = [];
  let currentHours = hoursList[0];
  let dayGroup = [dayNames[0]];
  for (let i = 1; i < 7; i++) {
    const dayHours = openHours[String(i)];
    if (dayHours === currentHours) {
      dayGroup.push(dayNames[i]);
    } else {
      grouped.push({ days: dayGroup, hours: currentHours });
      currentHours = dayHours;
      dayGroup = [dayNames[i]];
    }
  }
  grouped.push({ days: dayGroup, hours: currentHours });
  return grouped
    .map(({ days, hours }) => {
      const dayRange =
        days.length === 1 ? days[0] : `${days[0]}-${days[days.length - 1]}`;
      return `${dayRange} ${hours}`;
    })
    .join("; ");
}

/**
 * Serialize a list of named track segments into a standard GPX 1.1 string.
 * Each entry in `segments` becomes its own <trkseg>.
 */
export function buildGpxString(
  segments: Array<{ name: string; points: GpxTrackPoint[] }>,
  trackName = "Exported Track",
  waypoints: GpxWaypoint[] = [],
): string {
  const trksegs = segments
    .filter((s) => s.points.length > 0)
    .map((s) => {
      const pts = s.points
        .map(
          (p) =>
            `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><ele>${p.ele.toFixed(1)}</ele></trkpt>`,
        )
        .join("\n");
      return `    <trkseg>\n      <!-- ${escapeXml(s.name)} -->\n${pts}\n    </trkseg>`;
    })
    .join("\n");

  // Generate Garmin course points for waypoints
  const wpts = waypoints
    .map((w) => {
      const desc = w.description
        ? `<desc>${escapeXml(w.description)}</desc>`
        : "";
      return (
        `  <wpt lat="${w.lat.toFixed(7)}" lon="${w.lon.toFixed(7)}">` +
        `<name>${escapeXml(w.name)}</name>` +
        desc +
        `<sym>food</sym>` +
        `<type>food</type>` +
        `<extensions><gpx:course_point>food</gpx:course_point></extensions>` +
        `</wpt>`
      );
    })
    .join("\n");

  const waypointXml = wpts.length > 0 ? `\n${wpts}\n` : "";

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="UltraCyclingPlanner" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpx="http://www.garmin.com/xmlschemas/GpxExtension/v3">\n` +
    `  <trk>\n` +
    `    <name>${escapeXml(trackName)}</name>\n` +
    trksegs +
    `\n  </trk>` +
    waypointXml +
    `</gpx>`
  );
}

/**
 * Compute SplitGpxProfile for every split in a course.
 *
 * @param track         - Full parsed GPX track
 * @param gpxXml        - Original GPX string (for surface tag extraction)
 * @param splitDistances - Per-split distances in course units (miles or km)
 * @param unitSystem    - "imperial" | "metric" (used to convert to km)
 * @param mode          - "distance" | "target_distance"
 *
 * splitDistances should be the normalized per-split distances (same as what
 * courseProcessor uses after normalizing target_distance mode).
 */
export function computeAllProfiles(
  track: GpxTrackPoint[],
  surface: string,
  splitDistances: number[][], // [segIdx][splitIdx] = distance in course units
  unitSystem: "imperial" | "metric",
): SplitGpxProfile[][] {
  const toKm = unitSystem === "imperial" ? 1.60934 : 1;

  const result: SplitGpxProfile[][] = [];
  let cumulativeKm = 0;

  for (const segSplits of splitDistances) {
    const segProfiles: SplitGpxProfile[] = [];
    for (const distCourseUnits of segSplits) {
      const startKm = cumulativeKm;
      const endKm = cumulativeKm + distCourseUnits * toKm;
      segProfiles.push(computeSplitProfile(track, startKm, endKm, surface));
      cumulativeKm = endKm;
    }
    result.push(segProfiles);
  }

  return result;
}
