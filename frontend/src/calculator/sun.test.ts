import { describe, expect, it } from "vitest";
import SunCalc from "suncalc";
import {
  courseSunEvents,
  lightAt,
  lightChanges,
  lightRuns,
  type CoursePosition,
  type LightRun,
} from "./sun";

const MIN = 60_000;
const QUARTER = 15 * MIN;

/** Positions every 15 minutes from `startIso` for `hours`, moving lat/lon linearly. */
function ride(
  startIso: string,
  hours: number,
  from: [number, number],
  to: [number, number] = from,
): CoursePosition[] {
  const start = Date.parse(startIso);
  const n = (hours * 60) / 15;
  return Array.from({ length: n + 1 }, (_, i) => ({
    ms: start + i * QUARTER,
    lat: from[0] + ((to[0] - from[0]) * i) / n,
    lon: from[1] + ((to[1] - from[1]) * i) / n,
  }));
}

/** Local clock time ("6:33 PM") in a time zone. */
const clock = (ms: number, tz: string) =>
  new Date(ms).toLocaleTimeString("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
  });

describe("courseSunEvents", () => {
  it("finds the sunset and next sunrise at one place", () => {
    const dubuque: [number, number] = [42.5, -90.66];
    // Sat 10/3 8:00 AM CDT (after sunrise) to Sun 10/4 2:00 PM CDT.
    const ev = courseSunEvents(ride("2026-10-03T13:00:00Z", 30, dubuque));
    expect(ev.map((e) => e.type)).toEqual(["sunset", "sunrise"]);

    const sat = SunCalc.getTimes(new Date("2026-10-03T18:00:00Z"), ...dubuque);
    const sun = SunCalc.getTimes(new Date("2026-10-04T18:00:00Z"), ...dubuque);
    expect(ev[0].ms).toBe(sat.sunset.getTime());
    expect(ev[1].ms).toBe(sun.sunrise.getTime());
    expect(clock(ev[0].ms, "America/Chicago")).toMatch(/^6:\d\d PM$/);
    expect(clock(ev[1].ms, "America/Chicago")).toMatch(/^7:\d\d AM$/);
  });

  it("uses the rider's position when the course crosses a time zone", () => {
    // East from Iowa (Central) to Ohio (Eastern) along 41.5°N over 30 hours.
    const west: [number, number] = [41.5, -91.5];
    const east: [number, number] = [41.5, -82.5];
    const positions = ride("2026-10-03T13:00:00Z", 30, west, east);
    const ev = courseSunEvents(positions);
    expect(ev.map((e) => e.type)).toEqual(["sunset", "sunrise"]);

    // Each event matches the sun where the rider is at that moment.
    for (const e of ev) {
      const before = positions.filter((p) => p.ms <= e.ms);
      const at = before[before.length - 1];
      const t = SunCalc.getTimes(new Date(e.ms), at.lat, at.lon);
      expect(Math.abs(t[e.type].getTime() - e.ms)).toBeLessThan(2 * MIN);
    }

    // Further east, the sun sets earlier than it would have back west.
    const westSunset = SunCalc.getTimes(
      new Date("2026-10-03T18:00:00Z"),
      ...west,
    ).sunset.getTime();
    expect(westSunset - ev[0].ms).toBeGreaterThan(5 * MIN);

    // By sunrise the rider is in Ohio: about 7:30 AM Eastern, which would
    // read 6:30 AM on a Central clock. The instant is the same either way.
    expect(clock(ev[1].ms, "America/New_York")).toMatch(/^7:\d\d AM$/);
    expect(clock(ev[1].ms, "America/Chicago")).toMatch(/^6:\d\d AM$/);
  });

  it("finds a sunrise during a rest stop", () => {
    const here: [number, number] = [43.8, -91.25];
    // Ride until 11 PM CDT, sleep 9 hours, ride on from 8 AM CDT.
    const evening = ride("2026-10-03T22:00:00Z", 6, here);
    const morning = ride("2026-10-04T13:00:00Z", 3, here);
    const ev = courseSunEvents([...evening, ...morning]);
    expect(ev.map((e) => e.type)).toEqual(["sunset", "sunrise"]);
    expect(clock(ev[1].ms, "America/Chicago")).toMatch(/^7:\d\d AM$/);
  });

  it("catches a sunset just after UTC midnight", () => {
    // Coastal California: sunset about 6:45 PM PDT, about 01:45 UTC next day.
    const ev = courseSunEvents(ride("2026-10-03T23:00:00Z", 5, [36.6, -121.9]));
    expect(ev.map((e) => e.type)).toEqual(["sunset"]);
    expect(new Date(ev[0].ms).getUTCDate()).toBe(4);
    expect(clock(ev[0].ms, "America/Los_Angeles")).toMatch(/^6:\d\d PM$/);
  });

  it("keeps one event when positions straddle it", () => {
    // Fast eastward movement makes each position's sunset jump around.
    const ev = courseSunEvents(
      ride("2026-10-03T20:00:00Z", 8, [40, -100], [40, -80]),
    );
    expect(ev.filter((e) => e.type === "sunset")).toHaveLength(1);
  });

  it("adds nothing in polar day and handles empty input", () => {
    expect(
      courseSunEvents(ride("2026-06-20T00:00:00Z", 48, [78.2, 15.6])),
    ).toEqual([]);
    expect(courseSunEvents([])).toEqual([]);
    expect(courseSunEvents(ride("2026-10-03T12:00:00Z", 0, [42, -90]))).toEqual(
      [],
    );
  });
});

describe("lightAt", () => {
  const dubuque: [number, number] = [42.5, -90.66];
  // Oct 3 at Dubuque: sunrise about 7:03 AM CDT, sunset about 6:42 PM CDT.
  it("tells day, dusk, dark and dawn apart", () => {
    expect(lightAt(Date.parse("2026-10-03T17:00:00Z"), ...dubuque)).toBe("day");
    expect(lightAt(Date.parse("2026-10-03T23:55:00Z"), ...dubuque)).toBe(
      "dusk",
    );
    expect(lightAt(Date.parse("2026-10-04T05:00:00Z"), ...dubuque)).toBe(
      "dark",
    );
    expect(lightAt(Date.parse("2026-10-04T11:50:00Z"), ...dubuque)).toBe(
      "dawn",
    );
  });
  it("handles polar day and night", () => {
    expect(lightAt(Date.parse("2026-06-21T00:00:00Z"), 78.2, 15.6)).toBe("day");
    expect(lightAt(Date.parse("2026-12-21T12:00:00Z"), 78.2, 15.6)).toBe(
      "dark",
    );
  });
});

describe("lightRuns", () => {
  // 100 km east from Dubuque, ridden 5 PM to 9 PM CDT on Oct 3.
  const startMs = Date.parse("2026-10-03T22:00:00Z");
  const endMs = startMs + 4 * 3_600_000;
  const eta = (km: number) => startMs + (km / 100) * (endMs - startMs);
  const pos = (km: number) => ({ lat: 42.5, lon: -90.66 + km * 0.0122 });

  it("splits the ride into day, dusk and dark, end to end", () => {
    const runs = lightRuns(0, 100, eta, pos);
    expect(runs.map((r) => r.light)).toEqual(["day", "dusk", "dark"]);
    expect(runs[0].startKm).toBe(0);
    expect(runs[runs.length - 1].endKm).toBe(100);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i].startKm).toBe(runs[i - 1].endKm);
    }
    // Sunset about 6:40 PM CDT, 1 h 40 min in: about 42 km.
    expect(runs[0].endKm).toBeGreaterThan(38);
    expect(runs[0].endKm).toBeLessThan(44);
    expect(runs[1].endMs).toBeGreaterThan(runs[1].startMs);
  });

  it("is empty without usable times or positions", () => {
    expect(lightRuns(0, 100, () => null, pos)).toEqual([]);
    expect(lightRuns(0, 100, eta, () => null)).toEqual([]);
    expect(lightRuns(5, 5, eta, pos)).toEqual([]);
  });
});

describe("lightChanges", () => {
  const run = (light: LightRun["light"], startKm: number): LightRun => ({
    light,
    startKm,
    endKm: startKm + 10,
    startMs: startKm * 60_000,
    endMs: (startKm + 10) * 60_000,
  });
  const names = (runs: LightRun[]) => lightChanges(runs).map((c) => c.light);

  it("leaves out twilight between day and night", () => {
    expect(names([run("day", 0), run("dusk", 10), run("dark", 20)])).toEqual([
      "day",
      "dark",
    ]);
    expect(names([run("dark", 0), run("dawn", 10), run("day", 20)])).toEqual([
      "dark",
      "day",
    ]);
  });

  it("keeps twilight at either end", () => {
    expect(names([run("day", 0), run("dusk", 10)])).toEqual(["day", "dusk"]);
    expect(names([run("dawn", 0), run("day", 10)])).toEqual(["dawn", "day"]);
  });

  it("joins runs from several splits and reports where each starts", () => {
    const c = lightChanges([
      run("day", 0),
      run("day", 10),
      run("dusk", 20),
      run("dark", 30),
      run("dark", 40),
    ]);
    expect(c).toEqual([
      { light: "day", atKm: 0, atMs: 0 },
      { light: "dark", atKm: 30, atMs: 30 * 60_000 },
    ]);
    expect(names([run("dark", 0)])).toEqual(["dark"]);
    expect(lightChanges([])).toEqual([]);
  });
});
