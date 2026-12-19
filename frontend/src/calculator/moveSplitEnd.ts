/**
 * Moving a split's end to another point on the course, keeping every later
 * split end where it is: the next split (across segments, too) absorbs the
 * change.
 */
import type { Mode, UnitSystem } from "../types";

const KM_PER_MI = 1.60934;

interface SplitLike {
  distance: string;
  intermediate_stop?: { enabled: boolean; distance: string } | null;
}

interface SegmentLike<P extends SplitLike> {
  splits: P[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The segments with split (segIdx, splitIdx) ending at newEndKm, or null
 * when the move would leave this split or the next one with no length, or
 * would reach or pass the next split's intermediate stop (the stop would
 * then fall before its split's start, which the form rejects).
 *
 * In "distance" mode a split stores its own length, so the next split's
 * length changes by the opposite amount, and its intermediate stop (stored
 * from the split start) is moved back by the same amount to stay in place.
 * In "target_distance" mode a split stores its end's course mark, so only
 * this split changes.
 */
export function moveSplitEnd<P extends SplitLike, S extends SegmentLike<P>>(
  segments: S[],
  segIdx: number,
  splitIdx: number,
  newEndKm: number,
  startKm: number,
  mode: Mode,
  unitSystem: UnitSystem,
): S[] | null {
  const toUser = (km: number) =>
    unitSystem === "imperial" ? km / KM_PER_MI : km;
  const split = segments[segIdx]?.splits[splitIdx];
  if (!split || !(newEndKm > startKm)) return null;

  // The next split in course order, which may open the next segment.
  let next: { seg: number; split: number } | null = null;
  if (splitIdx + 1 < segments[segIdx].splits.length)
    next = { seg: segIdx, split: splitIdx + 1 };
  else
    for (let s = segIdx + 1; s < segments.length; s++)
      if (segments[s].splits.length > 0) {
        next = { seg: s, split: 0 };
        break;
      }
  const nextSplit = next ? segments[next.seg].splits[next.split] : null;
  const nextDist = nextSplit ? parseFloat(nextSplit.distance) : NaN;
  const nextStop = nextSplit?.intermediate_stop;
  const nextStopDist = nextStop?.enabled ? parseFloat(nextStop.distance) : NaN;

  let thisDist: number;
  let nextPatch: Partial<SplitLike> | null = null;
  if (mode === "target_distance") {
    thisDist = round2(toUser(newEndKm));
    if (Number.isFinite(nextDist) && nextDist <= thisDist) return null;
    // Stop distances here are course marks too.
    if (Number.isFinite(nextStopDist) && nextStopDist <= thisDist) return null;
  } else {
    const oldLen = parseFloat(split.distance);
    if (!Number.isFinite(oldLen)) return null;
    thisDist = round2(toUser(newEndKm - startKm));
    if (thisDist <= 0) return null;
    const delta = thisDist - oldLen;
    if (nextSplit && Number.isFinite(nextDist)) {
      const nextLen = round2(nextDist - delta);
      if (nextLen <= 0) return null;
      nextPatch = { distance: String(nextLen) };
      if (nextStop && Number.isFinite(nextStopDist)) {
        const stopDist = (nextStopDist - delta).toFixed(3);
        if (!(parseFloat(stopDist) > 0)) return null;
        nextPatch.intermediate_stop = { ...nextStop, distance: stopDist };
      }
    }
  }

  const out = segments.map((s) => ({ ...s, splits: [...s.splits] }));
  out[segIdx].splits[splitIdx] = { ...split, distance: String(thisDist) };
  if (next && nextSplit && nextPatch)
    out[next.seg].splits[next.split] = { ...nextSplit, ...nextPatch } as P;
  return out;
}
