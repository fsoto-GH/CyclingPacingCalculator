/**
 * How a ride follows its plan: which checkpoint is which place, and whether
 * times already logged still fit after the plan has changed.
 *
 * The server checks the same rules (routes/cycling/ride_snapshot.py). Both are
 * tested against ridePlan.cases.json.
 */
import type { Checkins, CheckpointKind, RideSnapshot, RideStop } from "./types";

const KM_PER_MILE = 1.609344;
/** A checkpoint that moved no further than this is still the same place. */
const SAME_PLACE_KM = 1;
/** Slack for rounding when a plan is calculated again. */
const SAME_TIME_MS = 60_000;

/** A checkpoint by where it is, not by its number, which changes with the plan. */
export interface Place {
  kind: CheckpointKind;
  /** Along the course. */
  km: number;
  name: string;
}

export function placeOf(snapshot: RideSnapshot, idx: number): Place {
  const { kind, courseDistance, name } = snapshot.checkpoints[idx];
  const perUnit = snapshot.unitSystem === "imperial" ? KM_PER_MILE : 1;
  return { kind, km: courseDistance * perUnit, name };
}

const samePlace = (a: Place, b: Place) =>
  a.kind === b.kind && Math.abs(a.km - b.km) <= SAME_PLACE_KM;

/** The checkpoint at a place, or null. `idx` is where it used to be. */
export function findPlace(
  snapshot: RideSnapshot,
  place: Place,
  idx: number,
): number | null {
  let best: number | null = null;
  let bestScore = Infinity;
  snapshot.checkpoints.forEach((_, i) => {
    const other = placeOf(snapshot, i);
    if (!samePlace(place, other)) return;
    // The nearest. Of two at one distance, the one closest to the old number.
    const score = Math.abs(other.km - place.km) + Math.abs(i - idx) * 1e-6;
    if (score < bestScore) [best, bestScore] = [i, score];
  });
  return best;
}

/** The furthest checkpoint with a time, or null. */
export function lastLogged(checkins: Checkins): number | null {
  const logged = Object.entries(checkins)
    .filter(([, c]) => c.arrivedAt || c.departedAt)
    .map(([idx]) => Number(idx));
  return logged.length > 0 ? Math.max(...logged) : null;
}

/**
 * Why logged times wouldn't fit the changed plan:
 * - "start": the start time changed, so this is another ride.
 * - "places": a checkpoint up to the last one logged is gone or moved.
 * - "finished": the ride is over, and its times or stops would change.
 */
export type RideConflict = "start" | "places" | "finished";

export interface PlanChange {
  conflict: RideConflict | null;
  /** Planned times up to the last one logged moved, and ahead/behind with them. */
  passedTimesMoved: boolean;
  /** Checkpoints still to come, by old number, that the new plan doesn't have. */
  upcomingGone: number[];
}

function sameTime(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_TIME_MS;
}

/** The same stop, though its hours may have been looked up again. */
const sameStop = (a: RideStop | null, b: RideStop | null) =>
  (a === null) === (b === null) &&
  (a?.name || "") === (b?.name || "") &&
  (a?.address || "") === (b?.address || "");

export function comparePlans(
  before: RideSnapshot,
  after: RideSnapshot,
  last: number | null,
  finished: boolean,
): PlanChange {
  const [old, now] = [before.checkpoints, after.checkpoints];
  const conflict = (): RideConflict | null => {
    if (last === null && !finished) return null;
    if (!sameTime(old[0].plannedDeparture, now[0].plannedDeparture))
      return "start";
    const end = finished ? old.length - 1 : last!;
    if (now.length <= end || (finished && now.length !== old.length))
      return "places";
    for (let i = 0; i <= end; i++) {
      if (!samePlace(placeOf(before, i), placeOf(after, i))) return "places";
    }
    const asBefore = old.every(
      (cp, i) =>
        sameTime(cp.plannedArrival, now[i]?.plannedArrival ?? null) &&
        sameTime(cp.plannedDeparture, now[i]?.plannedDeparture ?? null) &&
        sameStop(cp.stop, now[i]?.stop ?? null) &&
        sameStop(cp.intermediateStop, now[i]?.intermediateStop ?? null),
    );
    return finished && !asBefore ? "finished" : null;
  };

  const why = conflict();
  if (why) return { conflict: why, passedTimesMoved: false, upcomingGone: [] };
  const passedTimesMoved = old.some(
    (cp, i) =>
      last !== null &&
      i <= last &&
      (!sameTime(cp.plannedArrival, now[i].plannedArrival) ||
        // The rider may still be at the last one.
        (i < last && !sameTime(cp.plannedDeparture, now[i].plannedDeparture))),
  );
  const upcomingGone = old
    .map((_, i) => i)
    .filter(
      (i) =>
        i > (last ?? -1) && findPlace(after, placeOf(before, i), i) === null,
    );
  return { conflict: null, passedTimesMoved, upcomingGone };
}

// ── Names ──

/**
 * Both ends of a split named "Chicago to Milwaukee", or with "→", "->" or the
 * " - " of automatic names. A label in front ("D1.S2 ", "Transit: ") is left out.
 */
function endsOf(name: string): { from: string; to: string } | null {
  const parts = name
    .trim()
    .replace(/^(?:[a-z]\d+(?:\.[a-z]?\d+)?|[^:]*:)\s+/i, "")
    .split(/\s+(?:to|→|->|-|–)\s+/i);
  return parts.length === 2 && parts[0] && parts[1]
    ? { from: parts[0], to: parts[1] }
    : null;
}

/**
 * The snapshot with each checkpoint named by its place, for display only.
 * A split can be named by both ends, but you arrive in Milwaukee, not in
 * "Chicago to Milwaukee". Only when a neighbouring split's name meets it
 * there: "Push to Summit" on its own is just a name.
 */
export function withPlaceNames(snapshot: RideSnapshot): RideSnapshot {
  const ends = snapshot.checkpoints.map((cp, i) =>
    i === 0 ? null : endsOf(cp.name),
  );
  const same = (a?: string, b?: string) =>
    !!a && !!b && a.toLowerCase() === b.toLowerCase();
  return {
    ...snapshot,
    checkpoints: snapshot.checkpoints.map((cp, i) => {
      const e = ends[i];
      const joined =
        same(e?.from, ends[i - 1]?.to) || same(e?.to, ends[i + 1]?.from);
      return e && joined ? { ...cp, name: e.to } : cp;
    }),
  };
}
