import type { UnitSystem } from "../types";

const MI = 1609.344;

/** Steps offered, in the rider's unit: distance from the search point. */
const NEARBY_STEPS: Record<UnitSystem, number[]> = {
  imperial: [0.25, 0.5, 1, 2, 3, 5, 10, 15, 25].map((mi) => mi * MI),
  metric: [0.5, 1, 2, 3, 5, 10, 15, 25, 40].map((km) => km * 1000),
};

/** Steps offered for along-route results: distance off the route. */
const ROUTE_STEPS: Record<UnitSystem, number[]> = {
  imperial: [0.1, 0.25, 0.5, 1, 2, 3].map((mi) => mi * MI),
  metric: [0.2, 0.5, 1, 2, 3, 5].map((km) => km * 1000),
};

/**
 * The distance limits worth offering for a set of results (metres): each
 * keeps at least one result and hides at least one, so none of them is a
 * no-op or empties the list.
 */
export function distanceFilterSteps(
  distancesM: number[],
  route: boolean,
  unitSystem: UnitSystem,
): number[] {
  const ds = distancesM.filter(Number.isFinite);
  if (ds.length < 2) return [];
  const min = Math.min(...ds);
  const max = Math.max(...ds);
  const steps = (route ? ROUTE_STEPS : NEARBY_STEPS)[unitSystem];
  return steps.filter((s) => s >= min && s < max);
}
