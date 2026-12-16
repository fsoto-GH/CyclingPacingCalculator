import { describe, expect, it } from "vitest";
import type { GpxTrackPoint } from "../types";
import { computeSurfaceRoadStats } from "./surfaceRoad";
import {
  DEFAULT_CUE_UNPAVED_MIN_KM,
  etaAtKm,
  cueShown,
  normalizeCueShow,
  normalizeCueUnpavedMinKm,
  surfaceCues,
} from "./courseCues";

// 20 km: 3 gravel, 2 paved, 1 dirt, 6 paved, 4 gravel + 1 dirt (with a 0.1 km
// paved bridge in between), 1 paved primary, 2 paved.
const pts: [number, number | undefined, number | undefined][] = [
  [0, 59, 6],
  [3, 1, 6],
  [5, 66, 6],
  [6, 1, 6],
  [12, 59, 6],
  [16, 1, 6],
  [16.1, 66, 6],
  [17.1, 1, 2],
  [18.1, 1, 6],
  [20, undefined, undefined],
];
const track: GpxTrackPoint[] = pts.map(([km, surface, road]) => ({
  lat: 0,
  lon: km / 100,
  ele: 0,
  cumDist: km,
  surface,
  road,
}));
const stats = computeSurfaceRoadStats(track, 0, 20)!;

describe("unpavedStretches", () => {
  it("joins across short breaks and counts the gravel", () => {
    expect(
      stats.unpavedStretches.map((r) => [r.startKm, r.endKm, r.gravelKm]),
    ).toEqual([
      [0, 3, 3],
      [5, 6, 0],
      [12, 17.1, 4],
    ]);
  });
});

describe("surfaceCues", () => {
  it("keeps unpaved stretches at the cut-off and every highway, in order", () => {
    const cues = surfaceCues(stats, DEFAULT_CUE_UNPAVED_MIN_KM);
    expect(cues.map((c) => [c.kind, c.startKm, c.endKm, c.gravelPct])).toEqual([
      ["unpaved", 0, 3, 100],
      ["unpaved", 12, 17.1, 78],
      ["highway", 17.1, 18.1, undefined],
    ]);
  });

  it("lists shorter stretches with a lower cut-off", () => {
    expect(
      surfaceCues(stats, 1).filter((c) => c.kind === "unpaved"),
    ).toHaveLength(3);
    expect(
      surfaceCues(stats, 3).filter((c) => c.kind === "unpaved"),
    ).toHaveLength(2);
  });
});

describe("etaAtKm", () => {
  const split = { startKm: 10, endKm: 30, startMs: 0, endMs: 3_600_000 };
  it("spreads the riding time evenly", () => {
    expect(etaAtKm(10, split)).toBe(0);
    expect(etaAtKm(15, split)).toBe(900_000);
    expect(etaAtKm(30, split)).toBe(3_600_000);
  });
  it("clamps to the split and rejects bad times", () => {
    expect(etaAtKm(40, split)).toBe(3_600_000);
    expect(etaAtKm(15, { ...split, endMs: NaN })).toBeNull();
    expect(etaAtKm(15, { ...split, endKm: 10 })).toBeNull();
  });
});

describe("settings", () => {
  it("keeps a cut-off in range", () => {
    expect(normalizeCueUnpavedMinKm(3)).toBe(3);
    expect(normalizeCueUnpavedMinKm(0)).toBeUndefined();
    expect(normalizeCueUnpavedMinKm(500)).toBeUndefined();
    expect(normalizeCueUnpavedMinKm("3")).toBeUndefined();
  });
  it("shows unpaved and hides highway by default", () => {
    expect(cueShown(undefined, "unpaved")).toBe(true);
    expect(cueShown(undefined, "highway")).toBe(false);
    expect(cueShown({ highway: true }, "highway")).toBe(true);
    expect(cueShown({ unpaved: false }, "unpaved")).toBe(false);
  });
  it("keeps known cue kinds with boolean values", () => {
    expect(normalizeCueShow({ unpaved: false, highway: true, x: 1 })).toEqual({
      unpaved: false,
      highway: true,
    });
    expect(normalizeCueShow({ unpaved: "no" })).toBeUndefined();
    expect(normalizeCueShow(null)).toBeUndefined();
  });
});
