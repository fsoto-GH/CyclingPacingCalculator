import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { NearbyAmenity } from "../calculator/nearbyStops";

/** Fetches one more page of a search: its results and the next token. */
export type PageLoader = (
  token: string,
  signal: AbortSignal,
) => Promise<{ results: NearbyAmenity[]; next: string | null }>;

/**
 * Counts searches, not pages: the count stays the same when a list only
 * gained results (every earlier one is still in it, as after "Show more" or
 * a looser filter), so a selection or a filter can outlast that.
 */
export function useResultsVersion(amenities: NearbyAmenity[] | null): number {
  const seen = useRef<{ list: NearbyAmenity[] | null; version: number }>({
    list: amenities,
    version: 0,
  });
  const prev = seen.current;
  if (prev.list !== amenities) {
    const ids = new Set(amenities?.map((a) => a.id) ?? []);
    const extended =
      prev.list !== null &&
      amenities !== null &&
      amenities.length >= prev.list.length &&
      prev.list.every((a) => ids.has(a.id));
    seen.current = {
      list: amenities,
      version: extended ? prev.version : prev.version + 1,
    };
  }
  return seen.current.version;
}

export type ResultOrder = (a: NearbyAmenity, b: NearbyAmenity) => number;

/** The same place on two pages (Google can repeat one): keep the first. */
function samePlace(a: NearbyAmenity, b: NearbyAmenity): boolean {
  return a.placeId && b.placeId ? a.placeId === b.placeId : a.id === b.id;
}

/**
 * "Show more" for Google text searches, which come in pages of 20 (60 in
 * all). Each new search calls start() with its loader and first token.
 */
export function useMoreResults(
  setAmenities: Dispatch<SetStateAction<NearbyAmenity[] | null>>,
) {
  const [page, setPage] = useState<{
    token: string;
    load: PageLoader;
    order: ResultOrder;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  /**
   * A new search: forget the last one's pages. With a loader and token, the
   * list can grow; order is how the search sorts its list.
   */
  const start = useCallback(
    (
      load: PageLoader | null,
      token: string | null,
      order: ResultOrder = (a, b) => a.distanceM - b.distanceM,
    ) => {
      abortRef.current?.abort();
      setLoading(false);
      setFailed(false);
      setPage(load && token ? { token, load, order } : null);
    },
    [],
  );
  const stop = useCallback(() => start(null, null), [start]);

  function loadMore() {
    if (!page || loading) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setFailed(false);
    page
      .load(page.token, ctrl.signal)
      .then(({ results, next }) => {
        if (ctrl.signal.aborted) return;
        setAmenities((prev) => {
          const kept = prev ?? [];
          const added = results.filter(
            (r) => !kept.some((k) => samePlace(k, r)),
          );
          return [...kept, ...added].sort(page.order);
        });
        setPage(next ? { ...page, token: next } : null);
      })
      .catch((err: unknown) => {
        if ((err as { name?: string }).name === "AbortError") return;
        if (ctrl.signal.aborted) return;
        // Tokens expire; the search can be run again for a fresh one.
        setFailed(true);
        setPage(null);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }

  return {
    hasMore: page !== null,
    loading,
    failed,
    start,
    loadMore,
    /** Forgets the pages and stops one loading (a new search). */
    stop,
  };
}

export type MoreResults = ReturnType<typeof useMoreResults>;
