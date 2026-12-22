// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import {
  computeSplitProfile,
  courseAheadInCircle,
  parseGpx,
  placeOnTrack,
} from "./gpxParser";
import type { GpxTrackPoint } from "../types";

function makeTrack(points: Array<[number, number]>): GpxTrackPoint[] {
  return points.map(([cumDist, ele]) => ({
    lat: 0,
    lon: 0,
    ele,
    cumDist,
  }));
}

describe("computeSplitProfile grade extremes", () => {
  it("does not let a single elevation spike dominate min and max grade", () => {
    const track = makeTrack([
      [0.0, 100],
      [0.05, 100],
      [0.1, 100],
      [0.15, 180],
      [0.2, 100],
      [0.25, 100],
      [0.3, 100],
    ]);

    const profile = computeSplitProfile(track, 0, 0.3, "unknown");

    expect(profile.maxGradePct).toBeLessThan(30);
    expect(profile.minGradePct).toBeGreaterThan(-30);
  });

  it("still reports a steady climb as a real positive grade", () => {
    const track = makeTrack([
      [0.0, 100],
      [0.05, 104],
      [0.1, 108],
      [0.15, 112],
      [0.2, 116],
      [0.25, 120],
      [0.3, 124],
    ]);

    const profile = computeSplitProfile(track, 0, 0.3, "unknown");

    expect(profile.maxGradePct).toBeGreaterThan(6);
    expect(profile.maxGradePct).toBeLessThan(10);
    expect(profile.minGradePct).toBeGreaterThan(-1);
  });

  it("ignores a spike on the split's first point", () => {
    const track = makeTrack([
      [0.0, 180],
      [0.05, 100],
      [0.1, 100],
      [0.15, 100],
      [0.2, 100],
    ]);

    const profile = computeSplitProfile(track, 0, 0.2, "unknown");

    expect(profile.maxGradePct).toBeLessThan(5);
    expect(profile.minGradePct).toBeGreaterThan(-5);
  });

  it("keeps a short steep wall at its full grade", () => {
    // Flat, then 200 m at 20% sampled every 10 m, then flat again.
    const points: Array<[number, number]> = [];
    for (let m = 0; m <= 800; m += 10) {
      const ele = 100 + Math.min(Math.max(m - 300, 0), 200) * 0.2;
      points.push([m / 1000, ele]);
    }

    const profile = computeSplitProfile(makeTrack(points), 0, 0.8, "unknown");

    expect(profile.maxGradePct).toBeGreaterThan(19);
    expect(profile.maxGradePct).toBeLessThan(21);
  });
});

describe("parseGpx", () => {
  it("rejects GPX files with no track points", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk>
    <name>Empty</name>
    <trkseg />
  </trk>
</gpx>`;

    expect(() => parseGpx(xml)).toThrow("No track points found in GPX");
  });

  it("rejects GPX files whose track points have no valid coordinates", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk>
    <name>Invalid</name>
    <trkseg>
      <trkpt lat="" lon="" />
    </trkseg>
  </trk>
</gpx>`;

    expect(() => parseGpx(xml)).toThrow("No valid track points found in GPX");
  });

  it("rejects GPX files with only one usable track point", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test">
  <trk>
    <name>Single Point</name>
    <trkseg>
      <trkpt lat="41.7590300" lon="-87.6830900"><ele>184.3</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

    expect(() => parseGpx(xml)).toThrow(
      "At least two track points are required in GPX",
    );
  });
});

describe("placeOnTrack", () => {
  // Points due east along the equator, about 1.11 km apart.
  const track: GpxTrackPoint[] = [0, 1, 2, 3].map((i) => ({
    lat: 0,
    lon: i * 0.01,
    ele: 0,
    cumDist: i * 1.11,
  }));

  it("gives the course position and the distance off the route", () => {
    // 0.005° north of the third point: about 556 m off route.
    const place = placeOnTrack(track, 0.005, 0.02, 0, 10);
    expect(place?.km).toBeCloseTo(2.22, 2);
    expect(place?.offRouteM).toBeGreaterThan(540);
    expect(place?.offRouteM).toBeLessThan(570);
  });

  it("measures to the line between sparse track points", () => {
    // Halfway between the first two points, 100 m north of the line: about
    // 555 m from either point, but only 100 m off the route.
    const place = placeOnTrack(track, 0.0009, 0.005, 0, 10);
    expect(place?.km).toBeCloseTo(0.555, 2);
    expect(place?.offRouteM).toBeGreaterThan(95);
    expect(place?.offRouteM).toBeLessThan(105);
  });

  it("only considers the split's own stretch of track", () => {
    // The nearest point inside the range is its far end, part way along.
    expect(placeOnTrack(track, 0, 0.03, 0, 1.5)?.km).toBeCloseTo(1.5, 2);
    expect(placeOnTrack(track, 0, 0, 20, 30)).toBeNull();
  });
});

describe("courseAheadInCircle", () => {
  // About 111 m between points (0.001° of longitude on the equator).
  const STEP = 0.1112;
  const pt = (lon: number, i: number): GpxTrackPoint => ({
    lat: 0,
    lon,
    ele: 0,
    cumDist: i * STEP,
  });
  const east = Array.from({ length: 41 }, (_, i) => pt(i * 0.001, i));
  // Out 20 points east, then back west over the same road.
  const outAndBack = Array.from({ length: 41 }, (_, i) =>
    pt((i <= 20 ? i : 40 - i) * 0.001, i),
  );
  const at10 = { lat: 0, lon: 0.01 };

  it("runs from the split end to the last point inside the circle", () => {
    const { points, endKm } = courseAheadInCircle(east, 10 * STEP, at10, 500);
    // 4 steps is 445 m, inside; 5 steps is 556 m, outside.
    expect(endKm).toBeCloseTo(14 * STEP, 6);
    expect(points[0].cumDist).toBeCloseTo(10 * STEP, 6);
    expect(points[points.length - 1].lon).toBeCloseTo(0.014, 6);
  });

  it("is empty when nothing ahead is inside the circle", () => {
    // The course ends at the split end.
    expect(courseAheadInCircle(east, 40 * STEP, at10, 500).points).toEqual([]);
    // A circle around an earlier point that doesn't reach the split end.
    expect(
      courseAheadInCircle(east, 10 * STEP, { lat: 0, lon: 0 }, 300).points,
    ).toEqual([]);
  });

  it("keeps course that comes back into the circle within the scan", () => {
    // 600 m scans 1.8 km ahead (to index 26): the way back re-enters at
    // index 26, 445 m from the centre.
    const { endKm } = courseAheadInCircle(outAndBack, 10 * STEP, at10, 600);
    expect(endKm).toBeCloseTo(26 * STEP, 6);
  });

  it("ignores course that comes back after the scan", () => {
    // 300 m scans 1 km ahead (to index 19); the way back re-enters at 28.
    const { endKm } = courseAheadInCircle(outAndBack, 10 * STEP, at10, 300);
    expect(endKm).toBeCloseTo(12 * STEP, 6);
  });
});
