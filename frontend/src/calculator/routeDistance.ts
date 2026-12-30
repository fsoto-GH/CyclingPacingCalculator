/** How the plan's distances compare with the length of the loaded route. */
import type { CourseForm, GpxTrackPoint } from "../types";
import { kmToUnits } from "./quickSetup";

/** Differences up to this, in the plan's unit, are rounding. */
export const ROUTE_TOLERANCE = 0.05;

/**
 * "over": the split ends past the end of the route. "under-last": the last
 * split, when the plan stops short of it. Null: neither, or no route.
 */
export type RouteDistanceStatus = "over" | "under-last" | null;

export interface RouteDistances {
  /** By segment and split. */
  statuses: RouteDistanceStatus[][];
  /** Where each split ends, from the course start, in the plan's unit. */
  cumulative: number[][];
  /** Where the last split ends. */
  planned: number;
  /** Length of the route, to a tenth. Null when no route is loaded. */
  route: number | null;
}

/** A distance that can't be read counts as 0. */
export function routeDistances(
  form: Pick<CourseForm, "segments" | "mode" | "unitSystem">,
  gpxTrack: GpxTrackPoint[] | null,
): RouteDistances {
  let end = 0;
  const cumulative = form.segments.map((seg) =>
    seg.splits.map((split) => {
      const d = parseFloat(split.distance);
      const distance = isNaN(d) ? 0 : d;
      // In target-distance mode the typed value is already the distance from
      // the course start.
      end = form.mode === "target_distance" ? distance : end + distance;
      return end;
    }),
  );
  const lastSegment = cumulative[cumulative.length - 1] ?? [];
  const planned = lastSegment[lastSegment.length - 1] ?? 0;
  const last = gpxTrack?.[gpxTrack.length - 1];
  const route = last ? kmToUnits(last.cumDist, form.unitSystem) : null;

  const statuses = cumulative.map((seg, i) =>
    seg.map((cum, j): RouteDistanceStatus => {
      if (route == null) return null;
      if (cum > route + ROUTE_TOLERANCE) return "over";
      const isLast = i === cumulative.length - 1 && j === seg.length - 1;
      return isLast && planned < route - ROUTE_TOLERANCE ? "under-last" : null;
    }),
  );
  return { statuses, cumulative, planned, route };
}
