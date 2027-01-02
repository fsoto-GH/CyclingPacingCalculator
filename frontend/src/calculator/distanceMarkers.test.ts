import { describe, expect, it } from "vitest";
import {
  KM_PER_MI,
  formatMarkerLabel,
  layoutDistanceMarkers,
  sampleRoute,
  visibleRuns,
} from "./distanceMarkers";
import type { LayoutInput, RouteSample } from "./distanceMarkers";

/**
 * A flat test world: lat/lon are plain screen units, 1 unit of lon = 1 km,
 * and the screen shows `pxPerKm` pixels per unit.
 */
function straightRoute(totalKm: number): RouteSample[] {
  const out: RouteSample[] = [];
  for (let km = 0; km <= totalKm + 1e-9; km += 0.05) {
    out.push({ km, lat: 0, lon: km });
  }
  return out;
}

function input(
  samples: RouteSample[],
  pxPerKm: number,
  overrides: Partial<LayoutInput> = {},
): LayoutInput {
  const total = samples[samples.length - 1].km;
  const locate = (km: number) => {
    const s =
      samples.find((p) => p.km >= km - 1e-9) ?? samples[samples.length - 1];
    return { lat: s.lat, lon: s.lon };
  };
  return {
    samples,
    rangeStartKm: 0,
    rangeEndKm: total,
    courseEndKm: total,
    unitSystem: "metric",
    pxPerKm,
    inView: () => true,
    project: (lat, lon) => ({ x: lon * pxPerKm, y: lat * pxPerKm }),
    locate,
    bearingAt: () => 90,
    ...overrides,
  };
}

describe("layoutDistanceMarkers", () => {
  it("picks the smallest nice step that clears 80px", () => {
    // 30 px/km: 2 km = 60px (too tight), 5 km = 150px
    const r = layoutDistanceMarkers(input(straightRoute(100), 30));
    expect(r.step).toBe(5);
    expect(r.labels[0].label).toBe("5 km");
    expect(r.labels.map((l) => l.km)).toContain(50);
  });

  it("uses sub-unit steps with one decimal when zoomed in", () => {
    // 1000 px/km: 0.1 km = 100px
    const r = layoutDistanceMarkers(input(straightRoute(2), 1000));
    expect(r.step).toBe(0.1);
    expect(r.labels[0].label).toBe("0.1 km");
  });

  it("counts imperial markers in round miles from the course start", () => {
    const r = layoutDistanceMarkers(
      input(straightRoute(100), 30, { unitSystem: "imperial" }),
    );
    // 2 mi = 96px clears 80px
    expect(r.step).toBe(2);
    expect(r.labels[0].km).toBeCloseTo(2 * KM_PER_MI);
    expect(r.labels[0].label).toBe("2 mi");
  });

  it("limits markers to the given range but keeps course-based values", () => {
    const r = layoutDistanceMarkers(
      input(straightRoute(100), 30, { rangeStartKm: 42, rangeEndKm: 61 }),
    );
    expect(r.labels.map((l) => l.label)).toEqual([
      "45 km",
      "50 km",
      "55 km",
      "60 km",
    ]);
  });

  it("only places markers where the route is in view", () => {
    const r = layoutDistanceMarkers(
      input(straightRoute(100), 30, {
        inView: (_la, lo) => lo >= 20 && lo <= 40,
      }),
    );
    const kms = r.labels.map((l) => l.km);
    expect(Math.min(...kms)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...kms)).toBeLessThanOrEqual(40);
  });

  it("grows the step when a winding route crowds labels on screen", () => {
    // Zig-zag: each km of route only moves 0.2 km across the screen.
    const samples = straightRoute(100).map((s) => ({ ...s, lon: s.km * 0.2 }));
    const r = layoutDistanceMarkers(input(samples, 30));
    // 5 km along the route is only 30px across; 20 km is 120px.
    expect(r.step).toBe(20);
  });

  it("drops labels that land on top of each other on an out-and-back", () => {
    // Out 50 km, back 50 km along the same line.
    const samples = straightRoute(100).map((s) => ({
      ...s,
      lon: s.km <= 50 ? s.km : 100 - s.km,
    }));
    const r = layoutDistanceMarkers(input(samples, 30));
    expect(r.step).toBe(5);
    // 55 km sits on 45 km, 60 on 40 … only the outbound labels survive.
    expect(r.labels.map((l) => l.label)).not.toContain("55 km");
    expect(r.labels.map((l) => l.label)).toContain("45 km");
  });

  it("drops a label when pins block every spot around it", () => {
    const r = layoutDistanceMarkers(
      input(straightRoute(100), 30, {
        avoid: [{ x1: 50 * 30 - 70, y1: -40, x2: 50 * 30 + 70, y2: 40 }],
      }),
    );
    expect(r.labels.map((l) => l.label)).not.toContain("50 km");
  });

  it("holds the previous step while the view stays close to the boundary", () => {
    // 85 px/km: 1 km = 85px fits, but a 2 km step from before is kept
    // unless 1 km clears 80px by the hysteresis margin (92px).
    const held = layoutDistanceMarkers(
      input(straightRoute(20), 85, { prevStep: 2 }),
    );
    expect(held.step).toBe(2);
    const fresh = layoutDistanceMarkers(input(straightRoute(20), 85));
    expect(fresh.step).toBe(1);
  });

  it("puts arrows between labels", () => {
    const r = layoutDistanceMarkers(input(straightRoute(20), 30));
    expect(r.arrows.length).toBeGreaterThan(0);
    expect(r.arrows[0].km).toBeCloseTo(2.5);
  });

  it("returns nothing when the route is out of view", () => {
    const r = layoutDistanceMarkers(
      input(straightRoute(20), 30, { inView: () => false }),
    );
    expect(r).toEqual({ step: null, labels: [], arrows: [] });
  });
});

describe("visibleRuns", () => {
  it("splits the route into separate in-view stretches", () => {
    const samples = straightRoute(10);
    const runs = visibleRuns(
      samples,
      (_la, lo) => (lo > 2 && lo < 3) || lo > 8,
    );
    expect(runs).toHaveLength(2);
    expect(runs[0][0]).toBeLessThanOrEqual(2.05);
    expect(runs[1][1]).toBeCloseTo(10);
  });
});

describe("sampleRoute", () => {
  it("thins the track and keeps points just outside the range", () => {
    const track = Array.from({ length: 1001 }, (_, i) => ({
      cumDist: i * 0.01,
      lat: 0,
      lon: i * 0.01,
    }));
    const s = sampleRoute(track, 2, 3);
    expect(s[0].km).toBeLessThan(2);
    expect(s[s.length - 1].km).toBeGreaterThan(3);
    expect(s.length).toBeLessThan(30);
  });
});

describe("formatMarkerLabel", () => {
  it("shows decimals only for sub-unit steps", () => {
    expect(formatMarkerLabel(12, 1, "imperial")).toBe("12 mi");
    expect(formatMarkerLabel(12.5, 0.5, "metric")).toBe("12.5 km");
    expect(formatMarkerLabel(1000, 100, "metric")).toBe("1,000 km");
  });
});

describe("label nudging", () => {
  it("moves a label below a pin instead of dropping it", () => {
    const r = layoutDistanceMarkers(
      input(straightRoute(100), 30, {
        avoid: [{ x1: 50 * 30 - 12, y1: -31, x2: 50 * 30 + 12, y2: 2 }],
      }),
    );
    const fifty = r.labels.find((l) => l.label === "50 km");
    expect(fifty).toBeDefined();
    expect(fifty!.dy).toBeGreaterThan(0);
  });
});
