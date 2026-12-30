import type { CourseForm as CourseFormState } from "../types";

/**
 * The saved plan with the coordinates the app has since looked up for its
 * rest stops. A lookup can finish after a save, and isn't an edit: only a stop
 * saved without coordinates, whose address is still the same, takes them over.
 */
export function withLookedUpCoords(
  saved: CourseFormState,
  current: CourseFormState,
): CourseFormState {
  return {
    ...saved,
    segments: saved.segments.map((seg, i) => ({
      ...seg,
      splits: seg.splits.map((split, j) => {
        const was = split.rest_stop;
        const now = current.segments[i]?.splits[j]?.rest_stop;
        if (!was?.address?.trim() || was.lat != null || was.lon != null) return split;
        if (now?.lat == null || now.lon == null || now.address !== was.address)
          return split;
        return { ...split, rest_stop: { ...was, lat: now.lat, lon: now.lon } };
      }),
    })),
  };
}
