import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  discardStray,
  logCheckin,
  retryRide,
  rideView,
  setRideFinished,
  storeVersion,
  subscribe,
  takeStray,
  watchRide,
  type RideView,
} from "./rideStore";
import type { Checkin } from "./types";

export interface UseRide extends RideView {
  /** Replaces the checkpoint's times. Saved on the device before it returns. */
  setCheckin(idx: number, checkin: Checkin): void;
  clearCheckin(idx: number): void;
  /** Uses times logged at a place that is gone, at a checkpoint without any. */
  takeStray(key: string, idx: number): void;
  discardStray(key: string): void;
  /** Sends refused and waiting times again, and reloads the ride. */
  retry(): void;
  /** Needs a connection; rejects with a message to show. */
  setFinished(finished: boolean): Promise<void>;
}

const NO_RIDE: RideView = {
  ride: null,
  checkins: {},
  strays: [],
  loading: false,
  error: null,
  sync: { kind: "synced" },
};

/**
 * One ride and its logged times, kept in sync while mounted. `checkins` is what
 * to show: it includes times not sent yet, which `ride.checkins` does not.
 * `loading` means there is nothing to show yet.
 */
export function useRide(userId: string | null, rideId: string | null): UseRide {
  const version = useSyncExternalStore(subscribe, storeVersion);

  useEffect(() => {
    if (userId && rideId) return watchRide(userId, rideId);
  }, [userId, rideId]);

  const view = useMemo(
    () => (userId && rideId ? rideView(userId, rideId) : NO_RIDE),
    // The store is read again whenever it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, rideId, version],
  );

  const setCheckin = useCallback(
    (idx: number, checkin: Checkin) => {
      if (userId && rideId) logCheckin(userId, rideId, idx, checkin);
    },
    [userId, rideId],
  );
  const clearCheckin = useCallback(
    (idx: number) => {
      if (userId && rideId) logCheckin(userId, rideId, idx, null);
    },
    [userId, rideId],
  );
  const take = useCallback(
    (key: string, idx: number) => {
      if (userId && rideId) takeStray(userId, rideId, key, idx);
    },
    [userId, rideId],
  );
  const retry = useCallback(() => {
    if (userId && rideId) retryRide(userId, rideId);
  }, [userId, rideId]);
  const setFinished = useCallback(
    async (finished: boolean) => {
      if (userId && rideId) await setRideFinished(userId, rideId, finished);
    },
    [userId, rideId],
  );

  return {
    ...view,
    setCheckin,
    clearCheckin,
    takeStray: take,
    discardStray,
    retry,
    setFinished,
  };
}
