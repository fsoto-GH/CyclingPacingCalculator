import { describe, expect, it } from "vitest";
import type { GpxTrackPoint } from "../types";
import {
  computeSurfaceRoadStats,
  roadGroup,
  rwgpsTrackToGpx,
  surfaceClass,
  trackHasSurfaceData,
} from "./surfaceRoad";

/** One point per km; codes[i] applies to the km starting at point i. */
function track(
  codes: [number | undefined, number | undefined][],
): GpxTrackPoint[] {
  const pts: GpxTrackPoint[] = codes.map(([s, r], i) => {
    const p: GpxTrackPoint = { lat: 0, lon: i * 0.01, ele: 0, cumDist: i };
    if (s != null) p.surface = s;
    if (r != null) p.road = r;
    return p;
  });
  pts.push({ lat: 0, lon: codes.length * 0.01, ele: 0, cumDist: codes.length });
  return pts;
}

describe("surfaceClass", () => {
  it("sorts codes into paved, gravel, unpaved and unknown", () => {
    expect(surfaceClass(0)).toBe("paved");
    expect(surfaceClass(3)).toBe("paved");
    expect(surfaceClass(54)).toBe("paved"); // wood deck
    expect(surfaceClass(57)).toBe("gravel");
    expect(surfaceClass(59)).toBe("gravel");
    expect(surfaceClass(56)).toBe("unpaved");
    expect(surfaceClass(63)).toBe("unpaved");
    expect(surfaceClass(99)).toBe("unknown");
    expect(surfaceClass(95)).toBe("unknown");
    expect(surfaceClass(undefined)).toBe("unknown");
    expect(surfaceClass(30)).toBe("unknown"); // not in the table
  });
});

describe("roadGroup", () => {
  it("groups road types", () => {
    expect(roadGroup(1)).toBe("highway");
    expect(roadGroup(2)).toBe("highway");
    expect(roadGroup(4)).toBe("arterial");
    expect(roadGroup(6)).toBe("local");
    expect(roadGroup(15)).toBe("local");
    expect(roadGroup(28)).toBe("bike");
    expect(roadGroup(undefined)).toBe("unknown");
  });
});

describe("rwgpsTrackToGpx", () => {
  it("keeps S and R as surface and road", () => {
    const [a, b] = rwgpsTrackToGpx([
      { x: -90, y: 42, e: 300, d: 0, S: 59, R: 6 },
      { x: -90.1, y: 42.1, e: 310, d: 1500 },
    ]);
    expect(a).toEqual({
      lat: 42,
      lon: -90,
      ele: 300,
      cumDist: 0,
      surface: 59,
      road: 6,
    });
    expect(b).toEqual({ lat: 42.1, lon: -90.1, ele: 310, cumDist: 1.5 });
    expect(trackHasSurfaceData([a, b])).toBe(true);
    expect(trackHasSurfaceData([b])).toBe(false);
  });
});

describe("computeSurfaceRoadStats", () => {
  it("returns null for a track without codes", () => {
    const t = track([
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(computeSurfaceRoadStats(t, 0, 2)).toBeNull();
  });

  it("measures each class by distance", () => {
    const t = track([
      [0, 6],
      [59, 6],
      [59, 6],
      [56, 4],
      [0, 2],
    ]);
    const s = computeSurfaceRoadStats(t, 0, 5)!;
    expect(s.totalKm).toBeCloseTo(5);
    expect(s.surfaceKm.paved).toBeCloseTo(2);
    expect(s.surfaceKm.gravel).toBeCloseTo(2);
    expect(s.surfaceKm.unpaved).toBeCloseTo(1);
    expect(s.unpavedKm).toBeCloseTo(3);
    expect(s.unpavedPct).toBe(60);
    expect(s.gravelPct).toBe(40);
    expect(s.roadKm.local).toBeCloseTo(3);
    expect(s.roadKm.arterial).toBeCloseTo(1);
    expect(s.roadKm.highway).toBeCloseTo(1);
    expect(s.longestUnpaved).toEqual({ startKm: 1, endKm: 4 });
    expect(s.highwayStretches).toEqual([{ startKm: 4, endKm: 5 }]);
    expect(s.surfaceRuns.map((r) => r.cls)).toEqual([
      "paved",
      "gravel",
      "unpaved",
      "paved",
    ]);
  });

  it("clips pieces to the range", () => {
    const t = track([
      [0, 6],
      [59, 6],
      [0, 6],
    ]);
    const s = computeSurfaceRoadStats(t, 0.5, 1.5)!;
    expect(s.totalKm).toBeCloseTo(1);
    expect(s.surfaceKm.paved).toBeCloseTo(0.5);
    expect(s.surfaceKm.gravel).toBeCloseTo(0.5);
    expect(s.surfaceRuns[0].startKm).toBeCloseTo(0.5);
    expect(s.surfaceRuns[1].endKm).toBeCloseTo(1.5);
  });

  it("joins stretches across short breaks", () => {
    // Gravel, a 100 m paved bridge, gravel again.
    const t: GpxTrackPoint[] = [
      { lat: 0, lon: 0, ele: 0, cumDist: 0, surface: 59, road: 6 },
      { lat: 0, lon: 0, ele: 0, cumDist: 2, surface: 0, road: 6 },
      { lat: 0, lon: 0, ele: 0, cumDist: 2.1, surface: 59, road: 6 },
      { lat: 0, lon: 0, ele: 0, cumDist: 4, surface: 0, road: 6 },
      { lat: 0, lon: 0, ele: 0, cumDist: 5, surface: 0, road: 6 },
    ];
    const s = computeSurfaceRoadStats(t, 0, 5)!;
    expect(s.longestUnpaved).toEqual({ startKm: 0, endKm: 4 });
  });

  it("lists rough surfaces and road types", () => {
    const t = track([
      [68, 6], // sand
      [59, 15], // gravel track
      [0, 6],
    ]);
    const s = computeSurfaceRoadStats(t, 0, 3)!;
    expect(s.rough).toEqual([
      { name: "sand", km: 1 },
      { name: "track", km: 1 },
    ]);
  });

  it("returns null for an empty range", () => {
    const t = track([[0, 6]]);
    expect(computeSurfaceRoadStats(t, 1, 1)).toBeNull();
  });
});
