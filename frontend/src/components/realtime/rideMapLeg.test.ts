// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { RideSnapshot } from "../../realtime/types";
import type { GpxTrackPoint } from "../../types";
import { rideLeg } from "./rideMapLeg";
import { snapshot } from "./testRide";

const MI = 1.60934;

/** Straight north from `lat`, a point each km. */
const track = (lat = 40): GpxTrackPoint[] =>
  Array.from({ length: 520 }, (_, km) => ({
    lat: lat + km / 111,
    lon: -87,
    ele: 0,
    cumDist: km,
  }));

/** The test ride, its checkpoints placed on that route. */
const placed: RideSnapshot = {
  ...snapshot,
  checkpoints: snapshot.checkpoints.map((cp) => ({
    ...cp,
    lat: 40 + (cp.courseDistance * MI) / 111,
    lon: -87,
  })),
};
const riding = (latestIdx: number) => ({ latestIdx, nextIdx: latestIdx + 1 });

it("draws the route from the last checkpoint to the next", () => {
  const leg = rideLeg(placed, riding(1), track())!;
  expect([leg.from, leg.to, leg.transit]).toEqual([1, 2, false]);
  expect(leg.line!.startKm).toBeCloseTo(160 * MI);
  expect(leg.line!.endKm).toBeCloseTo(202 * MI);
  const { points } = leg.line!;
  expect(points[0]).toEqual(leg.pins[0].at);
  expect(points[points.length - 1]).toEqual(leg.pins[1].at);
  // Only that leg: about 68 km, a point each.
  expect(points.length).toBeGreaterThan(65);
  expect(points.length).toBeLessThan(75);
});

it("shows the first leg before the start, and nothing after the finish", () => {
  const leg = rideLeg(placed, { latestIdx: null, nextIdx: 0 }, track())!;
  expect([leg.from, leg.to]).toEqual([0, 1]);
  expect(rideLeg(placed, { latestIdx: 4, nextIdx: null }, track())).toBeNull();
});

it.each([
  ["no route", null],
  ["another route", track(50)],
])("shows only pins with %s loaded", (_, other) => {
  const leg = rideLeg(placed, riding(1), other)!;
  expect(leg.line).toBeNull();
  expect(leg.pins.map((p) => p.name)).toEqual(["Manitowoc", "Green Bay"]);
});

it("shows no map for a plan without a route", () => {
  expect(rideLeg(snapshot, riding(1), track())).toBeNull();
});

it("places stops by their own coordinates, or by distance along the route", () => {
  // Marinette's intermediate stop has a distance only, its rest stop neither.
  const leg = rideLeg(placed, riding(2), track())!;
  expect(leg.pins.map((p) => p.role)).toEqual(["from", "to", "way"]);
  expect(leg.pins[2].at[0]).toBeCloseTo(40 + (230 * MI) / 111);
  // That takes the route.
  expect(rideLeg(placed, riding(2), null)!.pins).toHaveLength(2);

  const own = structuredClone(placed);
  Object.assign(own.checkpoints[3].stop!, { lat: 43, lon: -87.1 });
  Object.assign(own.checkpoints[3].intermediateStop!, { lat: 42, lon: -87.2 });
  expect(rideLeg(own, riding(2), null)!.pins.slice(2)).toMatchObject([
    { role: "stop", name: "Shell", at: [43, -87.1] },
    { role: "way", name: "Oconto Bar", at: [42, -87.2] },
  ]);
});

it("marks a transit leg", () => {
  const ferry = structuredClone(placed);
  ferry.checkpoints[2].kind = "transit";
  expect(rideLeg(ferry, riding(1), track())!.transit).toBe(true);
});
