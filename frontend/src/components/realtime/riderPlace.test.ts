// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { GpxTrackPoint } from "../../types";
import type { RideLeg, RidePin } from "./rideMapLeg";
import {
  directionsUrl,
  riderPlace,
  shortDistance,
  targetText,
  type Fix,
} from "./riderPlace";

const KM = 1 / 110.574; // degrees of latitude

/** A point for each position given, in km north and east of 40, -87. */
function route(points: [north: number, east: number][]): GpxTrackPoint[] {
  const kx = 111.32 * Math.cos((40 * Math.PI) / 180);
  let cumDist = 0;
  return points.map(([n, e], i) => {
    if (i > 0)
      cumDist += Math.hypot(n - points[i - 1][0], e - points[i - 1][1]);
    return { lat: 40 + n * KM, lon: -87 + e / kx, ele: 0, cumDist };
  });
}
const fixAt = (north: number, east = 0, accuracyM = 10): Fix => {
  const [p] = route([[north, east]]);
  return { lat: p.lat, lon: p.lon, accuracyM, at: 0 };
};
const pin = (
  role: RidePin["role"],
  name: string,
  north: number,
  east = 0,
): RidePin => {
  const [p] = route([[north, east]]);
  return { role, name, at: [p.lat, p.lon] };
};

/** North for 30 km; the leg ends at 20 km, with a stop on the way at 10. */
const north = route(Array.from({ length: 31 }, (_, i) => [i, 0]));
const leg = (over: Partial<RideLeg> = {}): RideLeg => ({
  from: 0,
  to: 1,
  pins: [
    pin("from", "Start", 0),
    pin("to", "Green Bay", 20),
    pin("way", "Oconto Bar", 10),
  ],
  transit: false,
  wayKm: 10,
  line: { points: [], startKm: 0, endKm: 20 },
  ...over,
});
const texts = (fix: Fix, l = leg(), track: GpxTrackPoint[] | null = north) =>
  riderPlace(fix, l, track, null).targets.map((t) => targetText(t, "metric"));

it("says how far it is to each place along the route", () => {
  expect(texts(fixAt(6))).toEqual(["4 km to Oconto Bar", "14 km to Green Bay"]);
});

it("says when a place has just been passed, then drops the stop on the way", () => {
  expect(texts(fixAt(10.5))).toEqual([
    "500 m past Oconto Bar",
    "9.5 km to Green Bay",
  ]);
  expect(texts(fixAt(12))).toEqual(["8 km to Green Bay"]);
  // Also the checkpoint itself, which ends the leg.
  expect(texts(fixAt(20.4))).toEqual(["400 m past Green Bay"]);
});

it("keeps the next place in view, with the route up to it", () => {
  const before = riderPlace(fixAt(6), leg(), north, null);
  expect(before.next.pin.name).toBe("Oconto Bar");
  expect(before.ahead[0][0]).toBeCloseTo(40 + 6 * KM, 4);
  expect(before.ahead[before.ahead.length - 1][0]).toBeCloseTo(40 + 10 * KM, 4);
  // A stop just passed may have been missed in the dark.
  const nameAt = (km: number) =>
    riderPlace(fixAt(km), leg(), north, null).next.pin.name;
  expect(nameAt(10.5)).toBe("Oconto Bar");
  expect(nameAt(12)).toBe("Green Bay");
});

it("adds the rest stop once it's near", () => {
  const withStop = leg({
    pins: [...leg().pins, pin("stop", "Kwik Trip", 20.2, 0.2)],
  });
  expect(texts(fixAt(15), withStop)).toEqual(["5 km to Green Bay"]);
  const close = riderPlace(fixAt(19.5), withStop, north, null);
  expect(close.targets.map((t) => targetText(t, "metric"))).toEqual([
    "500 m to Green Bay",
    "Kwik Trip: 730 m N",
  ]);
  expect(close.next.pin.name).toBe("Kwik Trip");
});

it("gives the straight line and direction off the route, or without one", () => {
  const off = riderPlace(fixAt(15, 2), leg(), north, null);
  expect(off.km).toBeNull();
  expect(off.offRouteM).toBeCloseTo(2000, -2);
  // Not the stop on the way, which is well behind.
  expect(texts(fixAt(15, 5))).toEqual(["Green Bay: 7.1 km NW"]);
  const pinsOnly = leg({ line: null, wayKm: null });
  expect(texts(fixAt(15), pinsOnly, null)).toContain("Green Bay: 5 km N");
  // A rough position isn't proof of being off the route.
  expect(riderPlace(fixAt(15, 0.3, 400), leg(), north, null).km).not.toBeNull();
});

it("says you're there, rather than a distance GPS can't tell", () => {
  expect(texts(fixAt(19.98))).toEqual(["You're at Green Bay"]);
});

it("tells two passes of the same road apart by where the rider should be", () => {
  // Out 10 km and back again.
  const outAndBack = route([
    ...Array.from({ length: 11 }, (_, i): [number, number] => [i, 0]),
    ...Array.from({ length: 10 }, (_, i): [number, number] => [9 - i, 0]),
  ]);
  const l = leg({ pins: [pin("from", "Start", 0), pin("to", "Home", 0)] });
  const at = (expected: number | null) =>
    riderPlace(fixAt(4), l, outAndBack, expected).km!;
  expect(at(3)).toBeCloseTo(4, 1);
  expect(at(17)).toBeCloseTo(16, 1);
  // No idea: the first time.
  expect(at(null)).toBeCloseTo(4, 1);
});

it("doesn't say past while riding up to a turnaround", () => {
  // The checkpoint is at the turn, and the route goes back the same way.
  const turn = route([
    ...Array.from({ length: 11 }, (_, i): [number, number] => [i, 0]),
    ...Array.from({ length: 10 }, (_, i): [number, number] => [9 - i, 0]),
  ]);
  const l = leg({
    pins: [pin("from", "Start", 0), pin("to", "Turn", 10)],
    line: { points: [], startKm: 0, endKm: 10 },
  });
  expect(texts(fixAt(9.5), l, turn)).toEqual(["500 m to Turn"]);
});

it("words distances in steps", () => {
  expect(shortDistance(107, "imperial")).toBe("350 ft");
  expect(shortDistance(643, "imperial")).toBe("0.4 mi");
  expect(shortDistance(107, "metric")).toBe("110 m");
});

it("opens directions to the place, by its Google listing if it has one", () => {
  const p = {
    ...pin("stop", "Shell", 0),
    at: [43.1, -87.2] as [number, number],
  };
  expect(directionsUrl(p)).toBe(
    "https://www.google.com/maps/dir/?api=1&destination=43.1,-87.2&travelmode=bicycling",
  );
  const stop = { googlePlaceId: "abc" } as RidePin["stop"];
  expect(directionsUrl({ ...p, stop })).toContain("&destination_place_id=abc&");
});
