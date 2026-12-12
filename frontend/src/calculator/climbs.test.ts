import { describe, expect, it } from "vitest";
import type { GpxTrackPoint } from "../types";
import {
  climbCategory,
  climbLabel,
  climbListed,
  climbsBetween,
  detectClimbs,
  normalizeClimbMinCat,
  normalizeClimbSteepPct,
  type Climb,
} from "./climbs";

/**
 * A track from [km, elevation m] corners, a point every 10 m, straight lines
 * between corners. `surface` codes the whole track when given.
 */
function profile(
  corners: [number, number][],
  surface?: number,
): GpxTrackPoint[] {
  const pts: GpxTrackPoint[] = [];
  const end = corners[corners.length - 1][0];
  for (let m = 0; m <= end * 1000 + 1e-6; m += 10) {
    const km = m / 1000;
    let i = 0;
    while (i < corners.length - 2 && corners[i + 1][0] < km) i++;
    const [k0, e0] = corners[i];
    const [k1, e1] = corners[i + 1];
    const t = k1 > k0 ? (km - k0) / (k1 - k0) : 0;
    pts.push({
      lat: 0,
      lon: km / 100,
      ele: e0 + t * (e1 - e0),
      cumDist: km,
      surface,
    });
  }
  return pts;
}

const near = (a: number, b: number, tol: number) =>
  expect(Math.abs(a - b)).toBeLessThan(tol);

describe("detectClimbs", () => {
  it("finds a steady climb with its length, gain and category", () => {
    // Flat 2 km, then 2 km at 5% (100 m), then flat.
    const c = detectClimbs(
      profile([
        [0, 200],
        [2, 200],
        [4, 300],
        [6, 300],
      ]),
    );
    expect(c).toHaveLength(1);
    near(c[0].startKm, 2, 0.15);
    near(c[0].endKm, 4, 0.15);
    near(c[0].gainM, 100, 8);
    near(c[0].avgPct, 5, 0.6);
    // 2,000 m × 5% = 10,000: Cat 4.
    expect(c[0].cat).toBe("4");
    expect(c[0].unpavedPct).toBeNull();
  });

  it("joins a climb across a short dip but not a long descent", () => {
    // 1.5 km at 6%, a 5 m dip, 1.5 km at 6%: one climb.
    const joined = detectClimbs(
      profile([
        [0, 0],
        [1.5, 90],
        [1.6, 85],
        [3.1, 175],
        [4, 175],
      ]),
    );
    expect(joined).toHaveLength(1);
    near(joined[0].gainM, 175, 10);

    // Same, but dropping 60 m between: two climbs.
    const split = detectClimbs(
      profile([
        [0, 0],
        [1.5, 90],
        [2.5, 30],
        [4, 120],
        [5, 120],
      ]),
    );
    expect(split).toHaveLength(2);
  });

  it("ignores gentle grades, short rises and flat ground", () => {
    expect(
      detectClimbs(
        profile([
          [0, 0],
          [5, 100],
        ]),
      ),
    ).toHaveLength(0); // 2%
    expect(
      detectClimbs(
        profile([
          [0, 0],
          [0.3, 30],
          [1, 30],
        ]),
      ),
    ).toHaveLength(0); // 300 m
    expect(
      detectClimbs(
        profile([
          [0, 50],
          [10, 50],
        ]),
      ),
    ).toHaveLength(0);
  });

  it("finds the steepest 100 m inside a climb", () => {
    // 1 km at 4%, 200 m at 15%, 1 km at 4%.
    const c = detectClimbs(
      profile([
        [0, 0],
        [1, 40],
        [1.2, 70],
        [2.2, 110],
        [3, 110],
      ]),
    );
    expect(c).toHaveLength(1);
    // Smoothing softens the wall a little.
    expect(c[0].maxPct).toBeGreaterThan(11);
    expect(c[0].maxPct).toBeLessThan(15.5);
  });

  it("measures how much of a climb is unpaved", () => {
    const c = detectClimbs(
      profile(
        [
          [0, 0],
          [2, 120],
          [3, 120],
        ],
        59,
      ),
    );
    expect(c[0].unpavedPct).toBe(100);
  });

  it("gives a climb crossing a split end to the split it starts in", () => {
    const track = profile([
      [0, 0],
      [1, 0],
      [3, 120],
      [4, 120],
    ]);
    expect(climbsBetween(track, 0, 2)).toHaveLength(1);
    expect(climbsBetween(track, 2, 4)).toHaveLength(0);
    // Worked out once per track.
    expect(climbsBetween(track, 0, 4)[0]).toBe(climbsBetween(track, 0, 2)[0]);
  });
});

describe("categories", () => {
  it("rates by length × average grade", () => {
    expect(climbCategory(7_999)).toBeNull();
    expect(climbCategory(8_000)).toBe("4");
    expect(climbCategory(16_000)).toBe("3");
    expect(climbCategory(32_000)).toBe("2");
    expect(climbCategory(64_000)).toBe("1");
    expect(climbCategory(80_000)).toBe("HC");
  });
});

describe("climbListed", () => {
  const climb = (cat: Climb["cat"], maxPct: number) =>
    ({ cat, maxPct }) as Climb;

  it("lists Cat 4 and harder, plus short climbs with a 12% pitch, by default", () => {
    expect(climbListed(climb("4", 6), undefined)).toBe(true);
    expect(climbListed(climb(null, 12), undefined)).toBe(true);
    expect(climbListed(climb(null, 11.9), undefined)).toBe(false);
    expect(climbLabel(climb(null, 12))).toBe("Steep");
    expect(climbLabel(climb("HC", 12))).toBe("HC");
    expect(climbLabel(climb("3", 12))).toBe("Cat 3");
  });

  it("follows the rider's settings", () => {
    expect(climbListed(climb("4", 6), { minCat: "3" })).toBe(false);
    expect(climbListed(climb("2", 6), { minCat: "3" })).toBe(true);
    expect(climbListed(climb(null, 9), { steepPct: 8 })).toBe(true);
    expect(climbListed(climb(null, 20), { steepPct: null })).toBe(false);
    expect(climbListed(climb(null, 3), { minCat: "all" })).toBe(true);
  });

  it("keeps only valid stored settings", () => {
    expect(normalizeClimbMinCat("3")).toBe("3");
    expect(normalizeClimbMinCat("5")).toBeUndefined();
    expect(normalizeClimbSteepPct(null)).toBeNull();
    expect(normalizeClimbSteepPct(8)).toBe(8);
    expect(normalizeClimbSteepPct(2)).toBeUndefined();
    expect(normalizeClimbSteepPct("8")).toBeUndefined();
  });
});
