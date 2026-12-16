/**
 * Orders search results already found: as the search returned them, by
 * distance, or by whether they're open when the rider gets there.
 */
import type { NearbyAmenity } from "./nearbyStops";
import type { ResultEta } from "./resultEta";

export type ResultSort = "default" | "distance" | "eta";

/** Open first, then near opening, near closing, closed, and unknown hours. */
const ETA_RANK: Record<string, number> = {
  open: 0,
  "near-open": 1,
  "near-close": 2,
  closed: 3,
};
const UNKNOWN_RANK = 4;

export function etaRank(eta: ResultEta | null): number {
  return eta?.status ? ETA_RANK[eta.status] : UNKNOWN_RANK;
}

/**
 * A sorted copy (or the list itself for "default"). Ties keep distance
 * order, then the search's own order.
 */
export function sortResults<T extends Pick<NearbyAmenity, "distanceM">>(
  list: T[],
  sort: ResultSort,
  etaOf: (a: T) => ResultEta | null,
): T[] {
  if (sort === "default") return list;
  const rows = list.map((a, i) => ({
    a,
    i,
    rank: sort === "eta" ? etaRank(etaOf(a)) : 0,
  }));
  rows.sort(
    (x, y) => x.rank - y.rank || x.a.distanceM - y.a.distanceM || x.i - y.i,
  );
  return rows.map((r) => r.a);
}
