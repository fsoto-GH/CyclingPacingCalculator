import { describe, expect, it } from "vitest";
import type { PlanCourseSummary, RacePlanSummary } from "./api";
import { ride } from "./components/realtime/testRide";
import {
  copyName,
  daysUntil,
  filterPlans,
  groupPlans,
  NO_FILTERS,
  planFacts,
  planYears,
  rideText,
  searchPlans,
} from "./planList";

/** 11 PM on 1 January in Chicago, already the 2nd in UTC. */
const NOW = new Date("2027-01-02T05:00:00Z");

const course = (over: Partial<PlanCourseSummary> = {}): PlanCourseSummary => ({
  start_time: "2027-04-17T06:00",
  timezone: "America/Chicago",
  unit_system: "imperial",
  distance: 126.4,
  split_count: 4,
  gpx_file_name: null,
  rwgps_route_id: null,
  ...over,
});
const plan = (
  name: string,
  over: Partial<RacePlanSummary> = {},
): RacePlanSummary => ({
  id: name,
  user_id: "u1",
  name,
  is_public: false,
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-12-27T18:00:00Z",
  summary: course(),
  ride: null,
  ...over,
});
const on = (name: string, day: string, over: Partial<RacePlanSummary> = {}) =>
  plan(name, { summary: course({ start_time: `${day}T06:00` }), ...over });
const shape = (...args: Parameters<typeof groupPlans>) =>
  groupPlans(...args).map((g) => [g.title, g.plans.map((p) => p.name)]);

describe("groupPlans", () => {
  const plans = [
    on("Old", "2025-07-12"),
    on("Later", "2027-07-10"),
    on("Finished", "2027-01-01", {
      ride: ride({ finished_at: "2027-01-01T20:00:00Z" }),
    }),
    on("Today", "2027-01-01"),
    on("Riding", "2026-12-31", { ride: ride({ logged_count: 3 }) }),
    on("Sooner", "2027-04-17", { ride: ride({ logged_count: 0 }) }),
    plan("Undated", { summary: null }),
  ];

  it("puts the ride under way first, then the next start, then the latest past", () => {
    expect(shape(plans, "date", true, NOW)).toEqual([
      ["Riding now", ["Riding"]],
      ["Upcoming", ["Today", "Sooner", "Later"]],
      ["Past", ["Finished", "Old"]],
      ["No date", ["Undated"]],
    ]);
  });

  it("goes by date alone when Realtime is off", () => {
    expect(shape(plans, "date", false, NOW)[0]).toEqual([
      "Upcoming",
      ["Finished", "Today", "Sooner", "Later"],
    ]);
  });

  it("is one list by name or last edit", () => {
    const some = [
      plan("Ride 10", { updated_at: "2026-12-01T00:00:00Z" }),
      plan("ride 2", { updated_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(shape(some, "name", true, NOW)).toEqual([
      [null, ["ride 2", "Ride 10"]],
    ]);
    expect(shape(some, "edited", true, NOW)).toEqual([
      [null, ["Ride 10", "ride 2"]],
    ]);
    expect(shape([], "name", true, NOW)).toEqual([]);
  });
});

it("counts days by the plan's own calendar", () => {
  expect(daysUntil(on("a", "2027-01-01"), NOW)).toBe(0);
  const utc = plan("b", {
    summary: course({ start_time: "2027-01-02T06:00", timezone: "UTC" }),
  });
  expect(daysUntil(utc, NOW)).toBe(0);
  const odd = plan("c", { summary: course({ timezone: "Not/AZone" }) });
  expect(daysUntil(odd, NOW)).toBeTypeOf("number");
  expect(
    daysUntil(plan("d", { summary: course({ start_time: "soon" }) }), NOW),
  ).toBeNull();
});

it("says how long, how many splits and when", () => {
  const facts = (day: string) => planFacts(on("a", day), "date", NOW);
  expect(facts("2027-01-01")).toBe("126 mi · 4 splits · today");
  expect(facts("2027-01-02")).toBe("126 mi · 4 splits · tomorrow");
  expect(facts("2027-01-10")).toBe("126 mi · 4 splits · in 9 days");
  expect(facts("2027-04-17")).toBe("126 mi · 4 splits · in 15 weeks");
  expect(facts("2028-07-10")).toBe("126 mi · 4 splits · Jul 2028");
  expect(facts("2026-06-07")).toBe("126 mi · 4 splits · Jun 2026");
  const km = course({
    unit_system: "metric",
    distance: 1799.6,
    split_count: 1,
    start_time: null,
  });
  expect(planFacts(plan("b", { summary: km }), "edited", NOW)).toBe(
    "1,800 km · 1 split · edited Dec 27, 2026",
  );
  expect(planFacts(plan("c", { summary: null }), "date", NOW)).toBe("");
});

it("words a ride as its own card does", () => {
  expect(rideText(ride({ logged_count: 3 }))).toBe("Ride in progress · 2 of 4");
  expect(rideText(ride({ logged_count: 0 }))).toBe("Ride not started");
  expect(rideText(ride({ finished_at: "2026-06-02T00:00:00Z" }))).toBe(
    "Ride finished",
  );
});

it("searches names and descriptions, for every word", () => {
  const plans = [
    plan("Mishigami", { description: "Around Lake Michigan" }),
    plan("Door County"),
  ];
  const found = (q: string) => searchPlans(plans, q).map((p) => p.name);
  expect(found("  ")).toHaveLength(2);
  expect(found("LAKE mishi")).toEqual(["Mishigami"]);
  expect(found("lake door")).toEqual([]);
});

describe("pinned plans", () => {
  const plans = [
    on("Later", "2027-07-10", { is_pinned: true }),
    on("Old", "2025-07-12", { is_pinned: true }),
    on("Sooner", "2027-04-17"),
    on("Riding", "2026-12-31", {
      ride: ride({ logged_count: 3 }),
      is_pinned: true,
    }),
  ];

  it("come first, in the order of the list, and only once", () => {
    expect(shape(plans, "date", true, NOW)).toEqual([
      ["Pinned", ["Riding", "Later", "Old"]],
      ["Upcoming", ["Sooner"]],
    ]);
    expect(shape(plans, "name", true, NOW)).toEqual([
      ["Pinned", ["Later", "Old", "Riding"]],
      ["Other plans", ["Sooner"]],
    ]);
  });
});

describe("filterPlans", () => {
  const plans = [
    on("Next", "2027-04-17", { is_public: true }),
    on("Waiting", "2027-07-10", { ride: ride({ logged_count: 0 }) }),
    on("Riding", "2026-12-31", { ride: ride({ logged_count: 3 }) }),
    on("Done", "2026-06-14", {
      ride: ride({ finished_at: "2026-06-15T00:00:00Z" }),
    }),
    on("Never ridden", "2026-05-01", { is_public: true }),
    plan("Undated", { summary: null }),
  ];
  const found = (over: Partial<typeof NO_FILTERS>, withRides = true) =>
    filterPlans(plans, { ...NO_FILTERS, ...over }, withRides, NOW).map(
      (p) => p.name,
    );

  it("lets everything through until one is set", () => {
    expect(found({})).toHaveLength(plans.length);
  });

  it("goes by status, with the same split as the list's groups", () => {
    expect(found({ status: "upcoming" })).toEqual(["Next", "Waiting"]);
    expect(found({ status: "past" })).toEqual(["Done", "Never ridden"]);
    expect(found({ status: "riding" })).toEqual(["Riding"]);
    expect(found({ status: "pending" })).toEqual(["Waiting"]);
    expect(found({ status: "finished" })).toEqual(["Done"]);
    expect(found({ status: "past" }, false)).toContain("Riding");
  });

  it("combines status, year and access", () => {
    expect(found({ year: "2026" })).toEqual(["Riding", "Done", "Never ridden"]);
    expect(found({ access: "public" })).toEqual(["Next", "Never ridden"]);
    expect(found({ access: "private", year: "2026", status: "past" })).toEqual([
      "Done",
    ]);
  });

  it("offers the years there are, latest first", () => {
    expect(planYears(plans)).toEqual(["2027", "2026"]);
  });
});

it("names copies without piling up", () => {
  expect(copyName("A", ["A"])).toBe("A (copy)");
  expect(copyName("A (copy)", ["A", "A (copy)"])).toBe("A (copy 2)");
  expect(copyName("x".repeat(255), [])).toHaveLength(255);
});
