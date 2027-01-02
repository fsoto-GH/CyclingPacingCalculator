/**
 * Stops switched off but still holding details. The toggle only hides a
 * stop, so a plan can carry old names, addresses and hours nobody sees;
 * these helpers find them and clear them.
 */
import type {
  CourseForm,
  IntermediateRestStopForm,
  RestStopForm,
} from "../types";
import { cloneIntermediateRestStop, cloneRestStop } from "../defaults";

export type HiddenStopKind = "rest" | "intermediate";

export interface HiddenStop {
  segIdx: number;
  splitIdx: number;
  kind: HiddenStopKind;
  /** Where it is, e.g. "Segment 2 · Chicago to Milwaukee". */
  where: string;
  /** The stop's saved name, or its address when it has no name. */
  stopName: string;
}

/** True when a stop holds anything a rider entered or picked. */
export function stopHasDetails(
  stop: RestStopForm | IntermediateRestStopForm,
): boolean {
  return Boolean(
    stop.name.trim() ||
    stop.address.trim() ||
    stop.alt.trim() ||
    stop.lat != null ||
    stop.googlePlaceId ||
    ("distance" in stop && stop.distance.trim()),
  );
}

/** Switched off and still holding details. */
export function isHiddenWithDetails(
  stop: RestStopForm | IntermediateRestStopForm,
): boolean {
  return !stop.enabled && stopHasDetails(stop);
}

export function findHiddenStops(form: CourseForm): HiddenStop[] {
  const found: HiddenStop[] = [];
  form.segments.forEach((seg, segIdx) => {
    seg.splits.forEach((split, splitIdx) => {
      const where = seg.nullified
        ? `Segment ${segIdx + 1}${seg.name ? ` · ${seg.name}` : ""} (transit)`
        : `Segment ${segIdx + 1} · ${split.name || `Split ${splitIdx + 1}`}`;
      const add = (
        kind: HiddenStopKind,
        s: RestStopForm | IntermediateRestStopForm,
      ) => {
        if (isHiddenWithDetails(s))
          found.push({
            segIdx,
            splitIdx,
            kind,
            where,
            stopName: s.name.trim() || s.address.trim() || "Unnamed stop",
          });
      };
      add("rest", split.rest_stop);
      // A transit segment has no intermediate stop to show.
      if (!seg.nullified && split.intermediate_stop)
        add("intermediate", split.intermediate_stop);
    });
  });
  return found;
}

/** The plan with every stop findHiddenStops lists cleared. */
export function clearHiddenStops(form: CourseForm): CourseForm {
  return {
    ...form,
    segments: form.segments.map((seg) => ({
      ...seg,
      splits: seg.splits.map((split) => ({
        ...split,
        rest_stop: isHiddenWithDetails(split.rest_stop)
          ? cloneRestStop()
          : split.rest_stop,
        intermediate_stop:
          !seg.nullified &&
          split.intermediate_stop &&
          isHiddenWithDetails(split.intermediate_stop)
            ? cloneIntermediateRestStop()
            : split.intermediate_stop,
      })),
    })),
  };
}

/** True when a transit segment's split would lose an intermediate stop worth mentioning. */
export function hasTransitDroppableIntermediate(
  stop: IntermediateRestStopForm | undefined,
): boolean {
  return !!stop && (stop.enabled || stopHasDetails(stop));
}

/**
 * The plan without intermediate stops on transit segments, which can't have
 * one. Returns the same plan when there's nothing to drop.
 */
export function dropTransitIntermediateStops(form: CourseForm): CourseForm {
  const drop = form.segments.some(
    (seg) =>
      seg.nullified &&
      seg.splits.some((sp) =>
        hasTransitDroppableIntermediate(sp.intermediate_stop),
      ),
  );
  if (!drop) return form;
  return {
    ...form,
    segments: form.segments.map((seg) =>
      seg.nullified
        ? {
            ...seg,
            splits: seg.splits.map((sp) =>
              hasTransitDroppableIntermediate(sp.intermediate_stop)
                ? { ...sp, intermediate_stop: cloneIntermediateRestStop() }
                : sp,
            ),
          }
        : seg,
    ),
  };
}
