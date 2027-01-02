/**
 * Saving a plan that has a ride. Both change in one request, or neither does.
 *
 * What happens to the ride is worked out here, from the ride as it is on the
 * server plus times that this device hasn't sent yet. The server checks it
 * again, as another device may log a time or start a ride in between.
 */
import { updateRacePlan, type RacePlanSummary, type RideChange } from "../api";
import {
  comparePlans,
  lastLogged,
  withPlaceNames,
  type RideConflict,
} from "./ridePlan";
import {
  droppedRide,
  fetchRide,
  planRideView,
  refreshRides,
  refusalCode,
  tookRide,
  type RideView,
} from "./rideStore";
import type { RideDto, RideSnapshot } from "./types";

/** The ride's logged times don't fit the changed plan. Nothing was saved. */
export class RideConflictError extends Error {
  constructor(
    readonly reason: RideConflict,
    readonly rideId: string,
    readonly loggedCount: number,
  ) {
    super(`The plan's ride doesn't fit: ${reason}`);
    this.name = "RideConflictError";
  }
}

/** The ride needs the plan's times, which come once the route has loaded. */
export class RouteLoadingError extends Error {
  constructor() {
    super("The route is still loading. Update again in a moment.");
    this.name = "RouteLoadingError";
  }
}

/** Something about the ride that the rider should know after saving. */
export type RideNote =
  /** Ahead and behind are now measured against other planned times. */
  | { kind: "remeasured" }
  /** An upcoming checkpoint is gone, and a phone may have times for it. */
  | { kind: "upcoming-gone"; lastPlace: string; lastAt: string }
  /** The plan can't be calculated, so the ride stayed as it was. */
  | { kind: "kept" }
  /** Stops along the way that could be timed before, and can't be now. */
  | { kind: "untimed"; count: number };

export interface PlanUpdate {
  planId: string;
  patch: { name: string; description: string | null; payload: unknown };
  /** Who to update the ride for, or null when Realtime is off. */
  userId: string | null;
  /** The plan's checkpoints as they are now, or null if it can't be calculated. */
  snapshot: RideSnapshot | null;
  /** The route is on its way, so `snapshot` isn't final. */
  routeLoading: boolean;
  /**
   * This edit left the checkpoints alone, as with a name or notes. Not judged
   * by the ride's own copy: without the route here, times can come out
   * differently from the same plan.
   */
  sameCheckpoints: boolean;
  /** The ride that the rider agreed to erase. */
  eraseRideId?: string;
}

const MAX_TRIES = 3;

const untimedStops = ({ checkpoints }: RideSnapshot) =>
  checkpoints.filter(
    (cp) => cp.intermediateStop && !cp.intermediateStop.plannedEta,
  ).length;

/** The checkpoint logged last by the clock, with its time. */
function lastTime({ checkins }: RideView, ride: RideDto) {
  const { checkpoints } = withPlaceNames(ride.snapshot);
  let last: { lastPlace: string; lastAt: string } | null = null;
  for (const [idx, { arrivedAt, departedAt }] of Object.entries(checkins)) {
    const at = departedAt ?? arrivedAt;
    if (at && (!last || Date.parse(at) > Date.parse(last.lastAt))) {
      last = { lastPlace: checkpoints[Number(idx)].name, lastAt: at };
    }
  }
  return last;
}

/** What to ask of the server, and what to tell the rider once it is done. */
function planChange(
  view: RideView,
  ride: RideDto,
  { snapshot, routeLoading, sameCheckpoints, eraseRideId }: PlanUpdate,
): { change: RideChange; notes: RideNote[] } {
  const { id } = ride;
  if (eraseRideId === id) return { change: { id, action: "erase" }, notes: [] };
  const untimed = snapshot ? untimedStops(snapshot) : 0;
  // With the route loaded again, the ride can have back what it lost without.
  const isBetter = snapshot !== null && untimed < untimedStops(ride.snapshot);
  if (sameCheckpoints && !isBetter) {
    return { change: { id, action: "keep" }, notes: [] };
  }
  if (routeLoading) throw new RouteLoadingError();
  if (!snapshot) {
    return { change: { id, action: "keep" }, notes: [{ kind: "kept" }] };
  }

  const last = lastLogged(view.checkins);
  const finished = ride.finished_at !== null;
  const { conflict, passedTimesMoved, upcomingGone } = comparePlans(
    ride.snapshot,
    snapshot,
    last,
    finished,
  );
  if (conflict) {
    throw new RideConflictError(
      conflict,
      id,
      Object.keys(view.checkins).length,
    );
  }
  const notes: RideNote[] = [];
  if (passedTimesMoved) notes.push({ kind: "remeasured" });
  const latest =
    upcomingGone.length > 0 && !finished ? lastTime(view, ride) : null;
  if (latest) notes.push({ kind: "upcoming-gone", ...latest });
  if (untimed > untimedStops(ride.snapshot)) {
    notes.push({ kind: "untimed", count: untimed });
  }
  return { change: { id, action: "update", snapshot }, notes };
}

/** The plan's ride with unsent times, or null if there is none to look after. */
async function currentRide(
  userId: string,
  planId: string,
): Promise<RideView | null> {
  // With none known here the server says if there is one after all.
  const known = planRideView(userId, planId).ride;
  if (!known) return null;
  try {
    return await fetchRide(userId, known.id);
  } catch (err) {
    // Realtime was turned off for this account: its rides are left alone.
    if ((err as { response?: { status?: number } }).response?.status === 403)
      return null;
    throw err;
  }
}

/**
 * Saves the plan and brings its ride along. Throws RideConflictError when the
 * rider has to choose, RouteLoadingError, or what updateRacePlan throws.
 */
export async function updatePlanWithRide(
  update: PlanUpdate,
): Promise<{ plan: RacePlanSummary; notes: RideNote[] }> {
  const { planId, patch, userId } = update;
  if (!userId) {
    const { plan } = await updateRacePlan(planId, patch);
    return { plan, notes: [] };
  }
  for (let attempt = 1; ; attempt++) {
    const view = await currentRide(userId, planId);
    const { change, notes } = view?.ride
      ? planChange(view, view.ride, update)
      : { change: undefined, notes: [] };
    try {
      const { plan, ride } = await updateRacePlan(planId, {
        ...patch,
        ride: change,
      });
      if (change?.action === "erase") droppedRide(userId, change.id);
      if (ride) tookRide(userId, ride);
      return { plan, notes };
    } catch (err) {
      // It was started, erased or logged in on another device meanwhile.
      const code = refusalCode(err);
      const isNews = code === "ride_exists" || code === "ride_conflict";
      if (!isNews || attempt === MAX_TRIES) throw err;
      await refreshRides(userId);
    }
  }
}
