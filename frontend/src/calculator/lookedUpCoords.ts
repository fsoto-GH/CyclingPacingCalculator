import type { CourseForm as CourseFormState } from "../types";
import { parseHighPrecisionCoordinateAddress } from "./geocode";

const STOP_KINDS = ["rest_stop", "intermediate_stop"] as const;

/** A stop with an address but no coordinates. Indexes are 0-based. */
export interface StopToLookUp {
  si: number;
  sj: number;
  kind: (typeof STOP_KINDS)[number];
  address: string;
}

/** The stops whose address still has to be looked up, in riding order. */
export function stopsToLookUp(form: CourseFormState): StopToLookUp[] {
  const found: StopToLookUp[] = [];
  form.segments.forEach((seg, si) => {
    seg.splits.forEach((split, sj) => {
      for (const kind of STOP_KINDS) {
        // A transit segment can't use an intermediate stop left over in it.
        if (kind === "intermediate_stop" && seg.nullified) continue;
        const stop = split[kind];
        const address = stop?.address?.trim();
        if (!stop?.enabled || !address) continue;
        if (stop.lat != null || stop.lon != null) continue;
        if (parseHighPrecisionCoordinateAddress(address)) continue;
        found.push({ si, sj, kind, address });
      }
    });
  });
  return found;
}

/**
 * The plan with the coordinates found for one stop. Unchanged when the stop
 * has got coordinates or another address in the meantime.
 */
export function withFoundCoords(
  form: CourseFormState,
  { si, sj, kind, address }: StopToLookUp,
  { lat, lon }: { lat: number; lon: number },
): CourseFormState {
  const stop = form.segments[si]?.splits[sj]?.[kind];
  if (!stop || stop.lat != null || stop.lon != null) return form;
  if (stop.address.trim() !== address) return form;
  return {
    ...form,
    segments: form.segments.map((seg, i) =>
      i !== si
        ? seg
        : {
            ...seg,
            splits: seg.splits.map((split, j) =>
              j !== sj ? split : { ...split, [kind]: { ...stop, lat, lon } },
            ),
          },
    ),
  };
}

/**
 * The saved plan with the coordinates the app has since looked up for its
 * stops. A lookup can finish after a save, and isn't an edit: only a stop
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
        let next = split;
        for (const kind of STOP_KINDS) {
          const was = split[kind];
          const now = current.segments[i]?.splits[j]?.[kind];
          if (!was?.address?.trim() || was.lat != null || was.lon != null) continue;
          if (now?.lat == null || now.lon == null || now.address !== was.address)
            continue;
          next = { ...next, [kind]: { ...was, lat: now.lat, lon: now.lon } };
        }
        return next;
      }),
    })),
  };
}
