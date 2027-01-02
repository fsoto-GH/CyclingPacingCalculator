import { describe, expect, it } from "vitest";
import { resultEta, type ResultEtaContext } from "./resultEta";
import { dayIndexInTimezone } from "../timeMath";
import type { WeekHours } from "./nearbyStops";
import type { DayHoursEntry } from "../types";

const nineToFive: DayHoursEntry = {
  mode: "hours",
  opens: "09:00",
  closes: "17:00",
};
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
    const eta = resultEta(
      { hours: week, onCourse: { km: 25, fromEndKm: -75 } },
      ctx,
    );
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
    const eta = resultEta(
      { hours: week, routeKm: 0 },
      { ...ctx, startIso: "2026-06-01T05:00:00Z" },
    );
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

  // A split ending in Eastern time with a stop back in Central (Chicago).
  const chicago = { lat: 41.88, lon: -87.63 };
  const eastern: ResultEtaContext = { ...ctx, tz: "America/New_York" };

  it("checks hours and shows the time in the place's own zone", () => {
    // 21:30 UTC: 4:30 PM in Chicago (open), 5:30 PM at the split end (closed).
    const at = {
      ...eastern,
      startIso: "2026-06-01T17:30:00Z",
      endIso: "2026-06-01T21:30:00Z",
    };
    const eta = resultEta({ hours: week, ...chicago }, at);
    expect(eta?.status).toBe("open");
    expect(eta?.time).toContain("4:30");
    expect(eta?.time).toContain("CDT");
  });

  it("uses the place's own weekday near midnight", () => {
    // Closed Sundays, open all day otherwise. 04:30 UTC Monday is still
    // Sunday 11:30 PM in Chicago (Monday 12:30 AM in New York).
    const sunday = dayIndexInTimezone("2026-05-31T12:00:00Z", "UTC");
    const hours = Array.from(
      { length: 7 },
      (_, i): DayHoursEntry =>
        i === sunday
          ? { mode: "closed", opens: "0:00", closes: "24:00" }
          : { mode: "24h", opens: "0:00", closes: "24:00" },
    ) as WeekHours;
    const at = {
      ...eastern,
      startIso: "2026-06-01T00:30:00Z",
      endIso: "2026-06-01T04:30:00Z",
    };
    expect(resultEta({ hours, ...chicago }, at)?.status).toBe("closed");
    expect(resultEta({ hours }, at)?.status).toBe("open");
  });

  it("falls back to the split's zone without coordinates", () => {
    const at = {
      ...eastern,
      startIso: "2026-06-01T17:30:00Z",
      endIso: "2026-06-01T21:30:00Z",
    };
    const eta = resultEta({ hours: week }, at);
    expect(eta?.status).toBe("closed");
    expect(eta?.time).toContain("EDT");
  });
});
