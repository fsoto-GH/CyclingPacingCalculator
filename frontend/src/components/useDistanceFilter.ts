import { useEffect, useMemo, useState } from "react";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import type { UnitSystem } from "../types";
import { distanceFilterSteps } from "../calculator/resultDistanceFilter";
import { useResultsVersion } from "./useMoreResults";

/**
 * A "within" limit on results already found: distance from the search point,
 * or off the route for along-route results. It narrows the list and the pins
 * without searching again; a new search starts unfiltered.
 */
export function useDistanceFilter(
  amenities: NearbyAmenity[] | null,
  route: boolean,
  unitSystem: UnitSystem,
) {
  const [limitM, setLimitM] = useState<number | null>(null);
  // A new search starts unfiltered; "Show more" keeps the limit.
  const version = useResultsVersion(amenities);
  useEffect(() => {
    setLimitM(null);
  }, [version]);

  const steps = useMemo(
    () =>
      amenities
        ? distanceFilterSteps(
            amenities.map((a) => a.distanceM),
            route,
            unitSystem,
          )
        : [],
    [amenities, route, unitSystem],
  );
  // A limit that's no longer offered (units changed) stops filtering.
  const active = limitM !== null && steps.includes(limitM) ? limitM : null;

  const shown = useMemo(
    () =>
      amenities && active !== null
        ? amenities.filter((a) => a.distanceM <= active)
        : amenities,
    [amenities, active],
  );

  return { steps, limitM: active, setLimitM, shown, route };
}

export type DistanceFilter = ReturnType<typeof useDistanceFilter>;
