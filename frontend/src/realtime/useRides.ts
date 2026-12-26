import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  refreshRides,
  removeRide,
  renameRide,
  rideListView,
  setRideFinished,
  startRide,
  storeVersion,
  subscribe,
  watchRideList,
  type RideListView,
} from "./rideStore";
import type { RideDto, RideSnapshot } from "./types";

export interface UseRides extends RideListView {
  refresh(): void;
  // These need a connection, and reject with a message to show.
  startRide(input: {
    name: string;
    sourcePlanId: string | null;
    snapshot: RideSnapshot;
  }): Promise<RideDto>;
  renameRide(id: string, name: string): Promise<void>;
  setFinished(id: string, finished: boolean): Promise<void>;
  deleteRide(id: string): Promise<void>;
}

const NO_RIDES: RideListView = { rides: null, loading: false, error: null };

function signedIn(userId: string | null): string {
  if (!userId) throw new Error("Sign in to use Realtime.");
  return userId;
}

/**
 * The user's rides, unfinished first. Until the server answers, and when it
 * can't, these are the rides saved on this device; `rides` is null when there
 * are none of those either. `loading` means a request is under way.
 */
export function useRides(userId: string | null): UseRides {
  const version = useSyncExternalStore(subscribe, storeVersion);

  useEffect(() => {
    if (userId) return watchRideList(userId);
  }, [userId]);

  const view = useMemo(
    () => (userId ? rideListView(userId) : NO_RIDES),
    // The store is read again whenever it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, version],
  );

  const refresh = useCallback(() => {
    if (userId) refreshRides(userId);
  }, [userId]);
  const start = useCallback<UseRides["startRide"]>(
    async (input) => startRide(signedIn(userId), input),
    [userId],
  );
  const rename = useCallback<UseRides["renameRide"]>(
    async (id, name) => renameRide(signedIn(userId), id, name),
    [userId],
  );
  const setFinished = useCallback<UseRides["setFinished"]>(
    async (id, finished) => setRideFinished(signedIn(userId), id, finished),
    [userId],
  );
  const remove = useCallback<UseRides["deleteRide"]>(
    async (id) => removeRide(signedIn(userId), id),
    [userId],
  );

  return {
    ...view,
    refresh,
    startRide: start,
    renameRide: rename,
    setFinished,
    deleteRide: remove,
  };
}
