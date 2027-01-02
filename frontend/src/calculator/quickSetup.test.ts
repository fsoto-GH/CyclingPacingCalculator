import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUICK_SETUP_PREFS,
  buildQuickSetupSegments,
  defaultQuickSetupPrefs,
  kmToUnits,
  collectRoutePoints,
  leftoverExample,
  planContents,
  planEnd,
  planQuickSetup,
  sanitizeQuickSetupPrefs,
  transitKey,
  type QuickSetupLayout,
} from "./quickSetup";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import type { CourseForm, GpxTrackPoint } from "../types";

const base: QuickSetupLayout = {
  total: 612.7,
  segmentMode: "length",
  segmentValue: 250,
  splitMode: "length",
  splitValue: 50,
  leftover: "short",
  foldUnder: 10,
};

function lengths(layout: Partial<QuickSetupLayout>) {
  const plan = planQuickSetup({ ...base, ...layout });
  if (!plan.ok) throw new Error(plan.error);
  return plan.segments.map((s) => s.splits);
}

const sum = (xs: number[][]) =>
  Math.round(xs.flat().reduce((a, b) => a + b, 0) * 10) / 10;

describe("planQuickSetup", () => {
  it("keeps splits whole and adds a short last split", () => {
    const segs = lengths({});
    expect(segs).toEqual([
      [50, 50, 50, 50, 50],
      [50, 50, 50, 50, 50],
      [50, 50, 12.7],
    ]);
    expect(sum(segs)).toBe(612.7);
  });

  it("folds a leftover under the threshold into the split before it", () => {
    expect(
      lengths({ total: 105, segmentMode: "count", segmentValue: 1 }),
    ).toEqual([[50, 55]]);
    // Same leftover, threshold lowered: it stays its own split.
    expect(
      lengths({
        total: 105,
        segmentMode: "count",
        segmentValue: 1,
        foldUnder: 3,
      }),
    ).toEqual([[50, 50, 5]]);
  });

  it("adds the leftover to the last segment and split with merge", () => {
    // The rule applies at both levels: 612.7 → 250 + 362.7, then 362.7 → 6 × 50 + 62.7.
    expect(lengths({ leftover: "merge" })).toEqual([
      [50, 50, 50, 50, 50],
      [50, 50, 50, 50, 50, 50, 62.7],
    ]);
  });

  it("spreads evenly, splits differing by at most a tenth", () => {
    const segs = lengths({
      total: 612.7,
      segmentMode: "count",
      segmentValue: 1,
      leftover: "spread",
    });
    expect(segs[0]).toHaveLength(12);
    expect(Math.max(...segs[0]) - Math.min(...segs[0])).toBeCloseTo(0.1, 5);
    expect(sum(segs)).toBe(612.7);
  });

  it("splits segments equally by count, summing exactly", () => {
    const segs = lengths({ segmentMode: "count", segmentValue: 3 });
    expect(
      segs.map((s) => Math.round(s.reduce((a, b) => a + b, 0) * 10) / 10),
    ).toEqual([204.3, 204.2, 204.2]);
    expect(sum(segs)).toBe(612.7);
  });

  it("divides splits by count", () => {
    expect(
      lengths({
        total: 100,
        segmentMode: "count",
        segmentValue: 2,
        splitMode: "count",
        splitValue: 3,
      }),
    ).toEqual([
      [16.7, 16.7, 16.6],
      [16.7, 16.7, 16.6],
    ]);
  });

  it("ends segments at route points", () => {
    const plan = planQuickSetup({
      ...base,
      segmentMode: "points",
      cuts: [301.5, 148.2, 301.5, 0, 700],
    });
    expect(plan.ok && plan.segments.map((s) => [s.start, s.length])).toEqual([
      [0, 148.2],
      [148.2, 153.3],
      [301.5, 311.2],
    ]);
  });

  it("builds a transit segment as one split", () => {
    const plan = planQuickSetup({
      ...base,
      segmentMode: "points",
      cuts: [300, 310],
      transitStarts: [300],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.segments[1]).toEqual({
      start: 300,
      length: 10,
      splits: [10],
      transit: true,
    });
    expect(plan.segments[2].transit).toBe(false);
  });

  it("refuses layouts that are empty or too big, without building them", () => {
    expect(planQuickSetup({ ...base, total: 0 }).ok).toBe(false);
    expect(planQuickSetup({ ...base, splitValue: 0 }).ok).toBe(false);
    expect(
      planQuickSetup({
        ...base,
        total: 1e9,
        segmentMode: "count",
        segmentValue: 1,
        splitValue: 0.1,
      }).ok,
    ).toBe(false);
    expect(
      planQuickSetup({ ...base, segmentMode: "count", segmentValue: 101 }).ok,
    ).toBe(false);
    expect(planQuickSetup({ ...base, total: Number.NaN }).ok).toBe(false);
  });

  it("puts a split shorter than the unit in when the distance is short", () => {
    expect(lengths({ total: 30 })).toEqual([[30]]);
  });
});

describe("leftoverExample", () => {
  it("describes each rule", () => {
    expect(leftoverExample(112.7, 50, "short", 10)).toEqual({
      pieces: 3,
      first: 50,
      last: 12.7,
      leftover: 12.7,
    });
    expect(leftoverExample(112.7, 50, "merge", 10)?.last).toBe(62.7);
    expect(leftoverExample(112.7, 50, "spread", 10)?.pieces).toBe(2);
    expect(leftoverExample(112.7, 0, "short", 10)).toBeNull();
  });
});

function form(mode: CourseForm["mode"], dists: string[][]): CourseForm {
  return {
    mode,
    segments: dists.map((ds) => ({
      ...makeDefaultSegment(),
      splits: ds.map((d) => ({ ...makeDefaultSplit(), distance: d })),
    })),
  } as CourseForm;
}

describe("buildQuickSetupSegments", () => {
  const plan = planQuickSetup({
    ...base,
    total: 212.7,
    segmentMode: "count",
    segmentValue: 2,
  });
  if (!plan.ok) throw new Error(plan.error);

  it("writes split lengths (folding a short leftover), sleep, and none after the last segment", () => {
    const segs = buildQuickSetupSegments(plan.segments, {
      mode: "distance",
      startAt: 400,
      sleep: "240",
      skipLastSleep: true,
    });
    expect(segs.map((s) => s.splits.map((sp) => sp.distance))).toEqual([
      ["50", "56.4"],
      ["50", "56.3"],
    ]);
    expect(segs.map((s) => s.sleep_time)).toEqual(["240", "0"]);
    expect(segs.map((s) => s.splitCount)).toEqual(["2", "2"]);
  });

  it("writes cumulative markers in target-distance mode, from where the plan ends", () => {
    const segs = buildQuickSetupSegments(plan.segments, {
      mode: "target_distance",
      startAt: 400,
      sleep: "",
      skipLastSleep: false,
    });
    expect(segs.flatMap((s) => s.splits.map((sp) => sp.distance))).toEqual([
      "450",
      "506.4",
      "556.4",
      "612.7",
    ]);
    expect(segs[1].sleep_time).toBe("0");
  });

  it("makes transit segments with their time", () => {
    const p = planQuickSetup({
      ...base,
      segmentMode: "points",
      cuts: [300, 310],
      transitStarts: [300],
    });
    if (!p.ok) throw new Error(p.error);
    const segs = buildQuickSetupSegments(p.segments, {
      mode: "distance",
      startAt: 0,
      sleep: "60",
      skipLastSleep: true,
      transitMinutes: { [transitKey(300)]: "90" },
    });
    expect(segs[1]).toMatchObject({
      nullified: true,
      fixed_elapsed_time: "90",
      sleep_time: "0",
      splitCount: "1",
    });
    expect(segs[0].nullified).toBe(false);
  });
});

describe("planEnd and planContents", () => {
  it("measures both modes", () => {
    expect(planEnd(form("distance", [["100", "100.25"], ["50"]]))).toBe(250.3);
    expect(planEnd(form("target_distance", [["100", "200"], ["400"]]))).toBe(
      400,
    );
    expect(planEnd(form("distance", [[""]]))).toBe(0);
  });

  it("counts what a replace would remove", () => {
    const f = form("distance", [["100", "50"]]);
    f.segments[0].name = "Day 1";
    f.segments[0].splits[1].name = "Town";
    f.segments[0].splits[1].rest_stop = {
      ...f.segments[0].splits[1].rest_stop,
      enabled: true,
    };
    expect(planContents(f)).toEqual({
      segments: 1,
      splits: 2,
      names: 2,
      stops: 1,
      hasDistances: true,
    });
    expect(planContents(form("distance", [[""]])).hasDistances).toBe(false);
  });
});

describe("collectRoutePoints", () => {
  // A straight line north, about 1.11 km per point.
  const track: GpxTrackPoint[] = Array.from({ length: 101 }, (_, i) => ({
    lat: 40 + i * 0.01,
    lon: -85,
    ele: 0,
    cumDist: i * 1.11,
  }));

  it("takes controls by track index and snaps nearby waypoints", () => {
    const points = collectRoutePoints(
      track,
      {
        coursePoints: [
          {
            name: "CP1",
            lat: 0,
            lon: 0,
            symbol: "food",
            description: "Control",
            cueTrackIndex: 50,
          },
          {
            name: "Left turn",
            lat: 0,
            lon: 0,
            symbol: "food",
            description: "Left",
            cueTrackIndex: 20,
          },
        ],
        waypoints: [
          { name: "Gas", lat: 40.2, lon: -85.001, symbol: "food" },
          { name: "Far away", lat: 40.2, lon: -84, symbol: "food" },
        ],
        pois: [{ name: "Start", lat: 40, lon: -85, symbol: "food" }],
      },
      "metric",
    );
    expect(points.map((p) => [p.name, p.kind, p.at])).toEqual([
      ["Gas", "waypoint", 22.2],
      ["CP1", "control", 55.5],
    ]);
  });

  it("is empty without a track", () => {
    expect(
      collectRoutePoints(
        null,
        { coursePoints: [], waypoints: [], pois: [] },
        "metric",
      ),
    ).toEqual([]);
  });
});

describe("sanitizeQuickSetupPrefs", () => {
  it("keeps good values and replaces bad ones", () => {
    expect(sanitizeQuickSetupPrefs(null)).toBeUndefined();
    expect(sanitizeQuickSetupPrefs([])).toBeUndefined();
    expect(
      sanitizeQuickSetupPrefs({
        segmentMode: "points",
        splitLengthKm: -4,
        leftover: "bogus",
        sleep: 240,
        segmentCount: 1e9,
        skipLastSleep: "yes",
      }),
    ).toEqual({
      ...DEFAULT_QUICK_SETUP_PREFS,
      segmentMode: "points",
      sleep: 240,
    });
  });
});

describe("defaultQuickSetupPrefs", () => {
  it("starts with round numbers in either unit", () => {
    const mi = defaultQuickSetupPrefs("imperial");
    expect(
      [mi.segmentLengthKm, mi.splitLengthKm, mi.foldUnderKm].map((km) =>
        kmToUnits(km, "imperial"),
      ),
    ).toEqual([250, 50, 10]);
    const km = defaultQuickSetupPrefs("metric");
    expect([km.segmentLengthKm, km.splitLengthKm, km.foldUnderKm]).toEqual([
      400, 80, 16,
    ]);
  });
});
