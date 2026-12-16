import { describe, expect, it } from "vitest";
import { resultEta, type ResultEtaContext } from "./resultEta";
import type { WeekHours } from "./nearbyStops";
import type { DayHoursEntry } from "../types";

const nineToFive: DayHoursEntry = { mode: "hours", opens: "09:00", closes: "17:00" };
const week = Array(7).fill(nineToFive) as WeekHours;

// Monday 1 June 2026: the split starts 08:00 UTC at km 0 and reaches its
// end, km 100, at 12:00.
const ctx: ResultEtaContext = {
  startIso: "2026-06-01T08:00:00Z",
  endIso: "2026-06-01T12:00:00Z",
  startKm: 0,
  endKm: 100,
  tz: "UTC",
  marginOpen: 15,
  marginClose: 7,
};

describe("resultEta", () => {
  it("times a place on the course at the split's pace", () => {
    const eta = resultEta({ hours: week, onCourse: { km: 25, fromEndKm: -75 } }, ctx);
    expect(eta?.iso).toBe("2026-06-01T09:00:00.000Z");
    expect(eta?.status).toBe("near-open");
  });

  it("uses the arrival at the end for a place off the course", () => {
    const eta = resultEta({ hours: week }, ctx);
    expect(eta?.iso).toBe("2026-06-01T12:00:00.000Z");
    expect(eta?.status).toBe("open");
    expect(eta?.statusWord).toBe("Open");
  });

  it("uses an along-route result's course position", () => {
    const eta = resultEta({ hours: week, routeKm: 0 }, { ...ctx, startIso: "2026-06-01T05:00:00Z" });
    expect(eta?.status).toBe("closed");
  });

  it("gives a time but no status when hours are unknown", () => {
    const eta = resultEta({ hours: null }, ctx);
    expect(eta?.time).toContain("12:00");
    expect(eta?.status).toBeNull();
  });

  it("gives nothing without usable times", () => {
    expect(resultEta({ hours: week }, { ...ctx, endIso: "bad" })).toBeNull();
  });
});
