// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { CourseForm, SegmentForm } from "../types";
import { cloneRestStop, makeDefaultSplit } from "../defaults";
import {
  clearHiddenStops,
  dropTransitIntermediateStops,
  findHiddenStops,
  stopHasDetails,
} from "./hiddenStops";

function seg(over: Partial<SegmentForm>): SegmentForm {
  return { splits: [], ...over } as unknown as SegmentForm;
}

function plan(): CourseForm {
  const a = makeDefaultSplit();
  a.name = "Chicago to Milwaukee";
  a.rest_stop = {
    ...cloneRestStop(),
    enabled: false,
    name: "McDonald's",
    address: "7170 N Teutonia Ave",
  };
  a.intermediate_stop = {
    ...a.intermediate_stop,
    enabled: false,
    distance: "40",
    address: "43.1, -87.9",
  };
  const b = makeDefaultSplit();
  b.rest_stop = { ...cloneRestStop(), enabled: true, name: "Shown Stop" };
  const t = makeDefaultSplit();
  t.rest_stop = { ...cloneRestStop(), enabled: false, address: "Ferry dock" };
  t.intermediate_stop = {
    ...t.intermediate_stop,
    enabled: false,
    name: "Never shown",
  };
  return {
    segments: [
      seg({ splits: [a, b] }),
      seg({ name: "Ferry", nullified: true, splits: [t] }),
    ],
  } as unknown as CourseForm;
}

describe("hidden stops", () => {
  it("a fresh stop has no details", () => {
    expect(stopHasDetails(cloneRestStop())).toBe(false);
    expect(stopHasDetails({ ...cloneRestStop(), lat: 1 })).toBe(true);
  });

  it("lists switched-off stops that still hold details, with where they are", () => {
    expect(
      findHiddenStops(plan()).map((h) => [
        h.segIdx,
        h.splitIdx,
        h.kind,
        h.where,
        h.stopName,
      ]),
    ).toEqual([
      [0, 0, "rest", "Segment 1 · Chicago to Milwaukee", "McDonald's"],
      [0, 0, "intermediate", "Segment 1 · Chicago to Milwaukee", "43.1, -87.9"],
      [1, 0, "rest", "Segment 2 · Ferry (transit)", "Ferry dock"],
    ]);
  });

  it("clears exactly what it lists and leaves shown stops alone", () => {
    const cleaned = clearHiddenStops(plan());
    expect(findHiddenStops(cleaned)).toEqual([]);
    expect(cleaned.segments[0].splits[0].rest_stop.name).toBe("");
    expect(cleaned.segments[0].splits[0].intermediate_stop.distance).toBe("");
    expect(cleaned.segments[0].splits[1].rest_stop.name).toBe("Shown Stop");
    // A transit segment's intermediate stop isn't listed, so it's kept.
    expect(cleaned.segments[1].splits[0].intermediate_stop.name).toBe(
      "Never shown",
    );
  });
});

describe("dropTransitIntermediateStops", () => {
  it("clears intermediate stops on transit segments only", () => {
    const p = plan();
    const out = dropTransitIntermediateStops(p);
    expect(out.segments[1].splits[0].intermediate_stop.name).toBe("");
    expect(out.segments[1].splits[0].rest_stop.address).toBe("Ferry dock");
    expect(out.segments[0]).toBe(p.segments[0]);
  });
  it("returns the same plan when there is nothing to drop", () => {
    const p = dropTransitIntermediateStops(plan());
    expect(dropTransitIntermediateStops(p)).toBe(p);
  });
});
