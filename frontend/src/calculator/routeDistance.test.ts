import { describe, expect, it } from "vitest";
import type { CourseForm, GpxTrackPoint } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { routeDistances } from "./routeDistance";

type Input = Pick<CourseForm, "segments" | "mode" | "unitSystem">;

const plan = (segments: string[][], extra: Partial<Input> = {}): Input => ({
  unitSystem: "metric",
  mode: "distance",
  segments: segments.map((splits) => ({
    ...makeDefaultSegment(),
    splits: splits.map((distance) => ({ ...makeDefaultSplit(), distance })),
  })),
  ...extra,
});
const track = (km: number): GpxTrackPoint[] => [
  { lat: 42, lon: -88, ele: 0, cumDist: 0 },
  { lat: 43, lon: -88, ele: 0, cumDist: km },
];

/** What CourseForm.tsx worked out on its own before this helper. */
function before(form: Input, gpxTrack: GpxTrackPoint[] | null) {
  if (!gpxTrack) return form.segments.map((s) => s.splits.map(() => null));
  const gpxTotalKm = gpxTrack[gpxTrack.length - 1].cumDist;
  const gpxTotal =
    form.unitSystem === "imperial"
      ? Math.round((gpxTotalKm / 1.60934) * 10) / 10
      : Math.round(gpxTotalKm * 10) / 10;
  let offset = 0;
  const cumDists: number[][] = [];
  for (const seg of form.segments) {
    const segCums: number[] = [];
    for (const split of seg.splits) {
      const d = parseFloat(split.distance);
      if (form.mode === "target_distance") {
        segCums.push(isNaN(d) ? 0 : d);
      } else {
        offset += isNaN(d) ? 0 : d;
        segCums.push(offset);
      }
    }
    cumDists.push(segCums);
  }
  const lastSegIdx = form.segments.length - 1;
  const lastSplitIdx = (form.segments[lastSegIdx]?.splits.length ?? 1) - 1;
  const total = cumDists[lastSegIdx]?.[lastSplitIdx] ?? 0;
  return form.segments.map((seg, i) =>
    seg.splits.map((_, j) => {
      const cum = cumDists[i]?.[j] ?? 0;
      if (cum > gpxTotal + 0.05) return "over";
      if (i === lastSegIdx && j === lastSplitIdx && total < gpxTotal - 0.05)
        return "under-last";
      return null;
    }),
  );
}

describe("routeDistances", () => {
  it("gives the totals and where each split ends", () => {
    expect(routeDistances(plan([["40", "60"], ["20"]]), track(110))).toEqual({
      statuses: [[null, null], ["over"]],
      cumulative: [[40, 100], [120]],
      planned: 120,
      route: 110,
    });
  });

  it("reads target distances as distances from the start", () => {
    const form = plan([["40", "100"], ["120"]], { mode: "target_distance" });
    expect(routeDistances(form, track(130))).toMatchObject({
      statuses: [[null, null], ["under-last"]],
      planned: 120,
    });
  });

  it("has no statuses or route length without a route", () => {
    for (const none of [null, []])
      expect(routeDistances(plan([["40"]]), none)).toMatchObject({
        statuses: [[null]],
        planned: 40,
        route: null,
      });
  });

  it("matches the course form's own sums", () => {
    const layouts = [
      [["40", "60"], ["20"]],
      [
        ["40", ""],
        ["x", "33.3"],
      ],
      [
        ["40", "100"],
        ["120", ""],
      ],
      [["40.1", "500", "90"], ["110.05"]],
      [["12 km", "-5"], ["97.95"]],
      [[], ["100"]],
      [["100"], []],
      [],
    ];
    let compared = 0;
    for (const segments of layouts)
      for (const mode of ["distance", "target_distance"] as const)
        for (const unitSystem of ["metric", "imperial"] as const)
          for (const km of [
            null,
            99.95,
            100,
            100.04,
            110.1,
            120,
            160.934,
            193.1,
          ]) {
            const form = plan(segments, { mode, unitSystem });
            const t = km == null ? null : track(km);
            expect(routeDistances(form, t).statuses).toEqual(before(form, t));
            compared++;
          }
    expect(compared).toBe(256);
  });
});
