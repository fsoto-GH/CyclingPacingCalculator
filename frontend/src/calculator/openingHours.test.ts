import { describe, expect, it } from "vitest";
import type { DayHoursEntry } from "../types";
import {
  closedAllWeek,
  hoursEntryAt,
  stopEtaInfo,
  type StopHours,
} from "./openingHours";

const hours = (opens: string, closes: string): DayHoursEntry => ({
  mode: "hours",
  opens,
  closes,
});
const closed: DayHoursEntry = {
  mode: "closed",
  opens: "00:00",
  closes: "00:00",
};
const allDay: DayHoursEntry = { mode: "24h", opens: "00:00", closes: "00:00" };

const daily = (entry: DayHoursEntry): StopHours => ({
  sameHoursEveryDay: true,
  allDays: entry,
  perDay: Array(7).fill(entry),
});
/** Monday first; days left out are closed. */
const week = (days: Record<number, DayHoursEntry>): StopHours => ({
  sameHoursEveryDay: false,
  allDays: closed,
  perDay: Array.from({ length: 7 }, (_, i) => days[i] ?? closed),
});
const FRI = 4;
const SAT = 5;

/** 2026-07-10 is a Friday. */
const at = (day: number, time: string) => `2026-07-${day}T${time}:00Z`;
const info = (stop: StopHours, iso: string, tz = "UTC") => {
  const r = stopEtaInfo(stop, iso, tz);
  return r && [r.status, r.hoursLabel, r.nearDetail];
};

describe("stopEtaInfo after midnight", () => {
  const friLate = week({ [FRI]: hours("18:00", "02:00") });

  it("judges 1 AM Saturday by Friday's late hours", () => {
    expect(info(friLate, at(11, "01:00"))).toEqual([
      "open",
      "6:00 PM – 2:00 AM",
      null,
    ]);
  });

  it("does not take Saturday's late hours as open early that morning", () => {
    const satLate = week({ [SAT]: hours("18:00", "02:00") });
    expect(info(satLate, at(11, "01:00"))).toEqual([
      "closed",
      "6:00 PM – 2:00 AM",
      null,
    ]);
    expect(info(satLate, at(12, "01:00"))?.[0]).toBe("open");
  });

  it("prefers the hours still running over the day's own", () => {
    const stop = week({
      [FRI]: hours("18:00", "02:00"),
      [SAT]: hours("09:00", "17:00"),
    });
    expect(info(stop, at(11, "01:55"))).toEqual([
      "near-close",
      "6:00 PM – 2:00 AM",
      "5 min before closing",
    ]);
    expect(info(stop, at(11, "02:03"))).toEqual([
      "closed",
      "6:00 PM – 2:00 AM",
      "3 min after closing",
    ]);
    expect(info(stop, at(11, "03:00"))).toEqual([
      "closed",
      "9:00 AM – 5:00 PM",
      null,
    ]);
  });

  it("works across the week's end", () => {
    const sunLate = week({ 6: hours("20:00", "03:00") });
    expect(info(sunLate, at(13, "02:00"))?.[0]).toBe("open");
  });

  it("uses the stop's own time zone", () => {
    // 06:00 UTC Saturday is 1 AM in Chicago.
    expect(info(friLate, at(11, "06:00"), "America/Chicago")?.[0]).toBe("open");
    expect(info(friLate, at(11, "08:00"), "America/Chicago")?.[0]).toBe(
      "closed",
    );
  });
});

describe("stopEtaInfo around opening and closing", () => {
  const day = daily(hours("08:00", "20:00"));

  it.each([
    ["07:44", "closed", null],
    ["07:45", "near-open", "15 min before opening"],
    ["07:59", "near-open", "1 min before opening"],
    ["08:00", "near-open", "Arriving exactly at opening"],
    ["08:15", "near-open", "15 min after opening"],
    ["08:16", "open", null],
    ["19:52", "open", null],
    ["19:53", "near-close", "7 min before closing"],
    ["19:59", "near-close", "1 min before closing"],
    ["20:00", "closed", "Arriving exactly at closing"],
    ["20:07", "closed", "7 min after closing"],
    ["20:08", "closed", null],
  ])("at %s is %s", (time, status, detail) => {
    expect(info(day, at(10, time))).toEqual([
      status,
      "8:00 AM – 8:00 PM",
      detail,
    ]);
  });

  it("uses the rider's margins", () => {
    expect(stopEtaInfo(day, at(10, "19:35"), "UTC", 15, 30)?.status).toBe(
      "near-close",
    );
    expect(stopEtaInfo(day, at(10, "08:05"), "UTC", 0, 0)?.status).toBe("open");
  });
});

describe("stopEtaInfo across midnight", () => {
  it("is not near closing when the next day carries straight on", () => {
    const stop = week({
      [FRI]: hours("08:00", "23:59"),
      [SAT]: hours("00:00", "02:00"),
    });
    expect(info(stop, at(10, "23:55"))?.[0]).toBe("open");
    expect(info(stop, at(11, "00:05"))?.[0]).toBe("open");
    expect(info(stop, at(11, "01:55"))?.[0]).toBe("near-close");
  });

  it("is near closing when a 24-hour day is followed by a closed one", () => {
    expect(info(week({ [FRI]: allDay }), at(10, "23:55"))).toEqual([
      "near-close",
      "24 hours",
      "5 min before closing",
    ]);
  });

  it("shows the next day's hours when it opens just after midnight", () => {
    const stop = week({ [SAT]: hours("00:05", "10:00") });
    expect(info(stop, at(10, "23:55"))).toEqual([
      "near-open",
      "12:05 AM – 10:00 AM",
      "10 min before opening",
    ]);
  });

  it("handles a stop that never closes, or never opens", () => {
    expect(info(daily(allDay), at(10, "00:00"))).toEqual([
      "open",
      "24 hours",
      null,
    ]);
    expect(info(daily(closed), at(10, "12:00"))).toEqual([
      "closed",
      "Closed",
      null,
    ]);
  });

  it("has no status when the hours can't be read", () => {
    expect(info(daily(hours("", "20:00")), at(10, "12:00"))).toBeNull();
  });
});

describe("hoursEntryAt", () => {
  it("falls back to the arrival's own day", () => {
    const stop = week({ [SAT]: hours("09:00", "17:00") });
    expect(hoursEntryAt(stop, at(10, "12:00"), "UTC")).toBe(closed);
    expect(hoursEntryAt(stop, at(11, "20:00"), "UTC").opens).toBe("09:00");
  });
});

describe("closedAllWeek", () => {
  it("looks only at the hours in use", () => {
    expect(closedAllWeek(daily(closed))).toBe(true);
    expect(closedAllWeek({ ...daily(closed), allDays: allDay })).toBe(false);
    expect(closedAllWeek({ ...week({}), allDays: allDay })).toBe(true);
    expect(closedAllWeek(week({ [SAT]: hours("09:00", "17:00") }))).toBe(false);
  });
});
