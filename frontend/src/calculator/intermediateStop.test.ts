import { describe, expect, it } from "vitest";
import type { GpxTrackPoint, IntermediateRestStopForm } from "../types";
import { cloneIntermediateRestStop } from "../defaults";
import {
  locateIntermediateStop,
  type IntermediateStopInput,
} from "./intermediateStop";

// Due east along 41°N from Chicago's side of Indiana (Central) into Ohio
// (Eastern), a point every km.
const track: GpxTrackPoint[] = Array.from({ length: 301 }, (_, i) => ({
  lat: 41,
  lon: -87.5 + i * 0.0119,
  ele: 0,
  cumDist: i,
}));

function stop(
  overrides: Partial<IntermediateRestStopForm>,
): IntermediateRestStopForm {
  return { ...cloneIntermediateRestStop(), enabled: true, ...overrides };
}

/** A 100 km split from km 50, ridden in 5 h: 3 min per km. */
function input(
  overrides: Partial<IntermediateStopInput>,
): IntermediateStopInput {
  return {
    stop: stop({ distance: "20" }),
    split: {
      start_time: "2026-07-10T12:00:00.000Z",
      adjustment_start: "2026-07-10T17:00:00.000Z",
      distance: 100,
    },
    profile: { startKm: 50, endKm: 150 },
    gpxTrack: null,
    mode: "distance",
    unitSystem: "metric",
    fallbackTimezone: "America/Denver",
    ...overrides,
  };
}

describe("locateIntermediateStop", () => {
  it("places a typed distance from the split start", () => {
    expect(locateIntermediateStop(input({}))).toEqual({
      km: 70,
      kmFromSplitStart: 20,
      distanceIntoSplit: 20,
      etaIso: "2026-07-10T13:00:00.000Z",
      timezone: "America/Denver",
    });
  });

  it("reads the distance as a course marker in target_distance mode", () => {
    const at = locateIntermediateStop(
      input({ mode: "target_distance", stop: stop({ distance: "70" }) }),
    );
    expect(at.km).toBe(70);
    expect(at.kmFromSplitStart).toBe(20);
    expect(at.etaIso).toBe("2026-07-10T13:00:00.000Z");
  });

  it("works in miles for an imperial plan", () => {
    // 100 mi in 5 h from km 160.934 (mile 100); the stop is 40 mi in: 2 h.
    const at = locateIntermediateStop(
      input({
        unitSystem: "imperial",
        profile: { startKm: 160.934, endKm: 321.868 },
        stop: stop({ distance: "40" }),
      }),
    );
    expect(at.km).toBeCloseTo(140 * 1.60934, 6);
    expect(at.distanceIntoSplit).toBeCloseTo(40, 6);
    expect(Date.parse(at.etaIso!)).toBeCloseTo(
      Date.parse("2026-07-10T14:00:00Z"),
      -1,
    );
  });

  it("snaps coordinates to the route, inside the split, over a typed distance", () => {
    const at = locateIntermediateStop(
      input({
        gpxTrack: track,
        stop: stop({ distance: "5", lat: 41.01, lon: track[90].lon }),
      }),
    );
    expect(at.km).toBe(90);
    expect(at.distanceIntoSplit).toBe(40);
    expect(at.etaIso).toBe("2026-07-10T14:00:00.000Z");
  });

  it("uses the stop's own time zone on the route", () => {
    const west = locateIntermediateStop(
      input({ gpxTrack: track, profile: { startKm: 0, endKm: 300 } }),
    );
    expect(west.timezone).toBe("America/Chicago");
    const east = locateIntermediateStop(
      input({
        gpxTrack: track,
        profile: { startKm: 0, endKm: 300 },
        stop: stop({ distance: "280" }),
      }),
    );
    expect(east.timezone).toBe("America/New_York");
  });

  it("keeps the ETA within the split when the distance is past its end", () => {
    const at = locateIntermediateStop(
      input({ stop: stop({ distance: "130" }) }),
    );
    expect(at.etaIso).toBe("2026-07-10T17:00:00.000Z");
    expect(at.distanceIntoSplit).toBe(100);
  });

  it("can't place a stop with coordinates only and no route", () => {
    const at = locateIntermediateStop(
      input({ stop: stop({ distance: "", lat: 41, lon: -87 }) }),
    );
    expect(at.km).toBeNull();
    expect(at.etaIso).toBeNull();
    expect(at.distanceIntoSplit).toBeNull();
  });

  it("gives nothing for a stop that is switched off or missing", () => {
    for (const s of [undefined, stop({ enabled: false, distance: "20" })])
      expect(locateIntermediateStop(input({ stop: s }))).toEqual({
        km: null,
        kmFromSplitStart: null,
        distanceIntoSplit: null,
        etaIso: null,
        timezone: "America/Denver",
      });
  });
});
