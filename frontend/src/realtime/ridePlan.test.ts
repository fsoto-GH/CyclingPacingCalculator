import { describe, expect, it } from "vitest";
import cases from "./ridePlan.cases.json";
import { comparePlans, findPlace, lastLogged, placeOf } from "./ridePlan";
import type { RideCheckpoint, RideSnapshot } from "./types";

interface Compact {
  unit: string;
  cps: unknown[][];
}

function expand({ unit, cps }: Compact): RideSnapshot {
  return {
    schemaVersion: 1,
    unitSystem: unit as RideSnapshot["unitSystem"],
    courseTimezone: "America/Chicago",
    checkpoints: cps.map(
      ([kind, courseDistance, plannedArrival, plannedDeparture, stop]) =>
        ({
          kind,
          courseDistance,
          plannedArrival,
          plannedDeparture,
          name: `mile ${courseDistance}`,
          stop: stop ? { name: stop, address: "" } : null,
          intermediateStop: null,
        }) as unknown as RideCheckpoint,
    ),
  };
}

describe("plan changes, as the server judges them too", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(
      comparePlans(expand(c.old), expand(c.new), c.lastLogged, c.finished),
    ).toEqual({
      conflict: c.reason,
      passedTimesMoved: c.passedTimesMoved,
      upcomingGone: c.upcomingGone,
    });
  });
});

describe("findPlace", () => {
  const plan = expand({
    unit: "metric",
    cps: [
      ["start", 0],
      ["ride", 100],
      ["transit", 100],
      ["ride", 100.6],
      ["ride", 200],
      ["ride", 200],
    ],
  });
  const at = (kind: "start" | "ride" | "transit", km: number) => ({
    kind,
    km,
    name: "",
  });

  it("goes by distance and kind, whatever the number was", () => {
    expect(findPlace(plan, at("ride", 100), 4)).toBe(1);
    expect(findPlace(plan, at("transit", 100), 1)).toBe(2);
    expect(findPlace(plan, at("ride", 100.7), 0)).toBe(3);
  });

  it("tells two at one distance apart by their old number", () => {
    expect(findPlace(plan, at("ride", 200), 4)).toBe(4);
    expect(findPlace(plan, at("ride", 200), 5)).toBe(5);
  });

  it("is null more than a kilometre off, or for another kind", () => {
    expect(findPlace(plan, at("ride", 198.9), 4)).toBeNull();
    expect(findPlace(plan, at("transit", 200), 4)).toBeNull();
  });

  it("finds every checkpoint of its own plan", () => {
    plan.checkpoints.forEach((_, i) => {
      expect(findPlace(plan, placeOf(plan, i), i)).toBe(i);
    });
  });
});

it("lastLogged is the furthest with a time", () => {
  const time = "2026-06-20T12:00:00Z";
  expect(lastLogged({})).toBeNull();
  expect(
    lastLogged({
      0: { arrivedAt: null, departedAt: time },
      10: { arrivedAt: time, departedAt: null },
      2: { arrivedAt: time, departedAt: null },
      11: { arrivedAt: null, departedAt: null },
    }),
  ).toBe(10);
});
