import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  planRideView,
  refreshRides,
  storeVersion,
  subscribe,
  watchRideList,
  type PlanRideView,
} from "./rideStore";

export interface UsePlanRide extends PlanRideView {
  refresh(): void;
}

const NO_RIDE: PlanRideView = {
  ride: null,
  known: false,
  others: [],
  loading: false,
  error: null,
};

/**
 * The ride of the plan that is open, and unfinished rides of other plans.
 * Until the server answers, and when it can't, these come from the rides saved
 * on this device. Without a user, e.g. when Realtime is off, there are none.
 */
export function usePlanRide(
  userId: string | null,
  planId: string | null,
): UsePlanRide {
  const version = useSyncExternalStore(subscribe, storeVersion);

  useEffect(() => {
    if (userId) return watchRideList(userId);
  }, [userId]);

  const view = useMemo(
    () => (userId ? planRideView(userId, planId) : NO_RIDE),
    // The store is read again whenever it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, planId, version],
  );
  const refresh = useCallback(() => {
    if (userId) void refreshRides(userId);
  }, [userId]);

  return { ...view, refresh };
}

/** "unknown" until the server, or a ride saved on this device, says. */
export type PlanRideState = "none" | "in_progress" | "finished" | "unknown";

export function planRideState(
  { ride, known }: Pick<PlanRideView, "ride" | "known">,
  planId: string | null,
): PlanRideState {
  if (ride) return ride.finished_at ? "finished" : "in_progress";
  return known || !planId ? "none" : "unknown";
}

/**
 * How far the plan's ride is, for a page that needn't follow its times. Null
 * without a user, e.g. when Realtime is off.
 */
export function usePlanRideState(
  userId: string | null,
  planId: string | null,
): PlanRideState | null {
  useEffect(() => {
    if (userId && planId) return watchRideList(userId);
  }, [userId, planId]);
  return useSyncExternalStore(subscribe, () =>
    userId ? planRideState(planRideView(userId, planId), planId) : null,
  );
}
