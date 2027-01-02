// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { DayHoursEntry, RestStopForm } from "../types";
import type { PlaceDetailsResult } from "../api";
import { diffStopWithPlace } from "./stopPlaceDiff";
import { googlePlaceUrl } from "./stopResultFormat";

const hrs = (opens: string, closes: string): DayHoursEntry => ({
  mode: "hours",
  opens,
  closes,
});
const daily = hrs("06:00", "22:00");

function stop(over: Partial<RestStopForm> = {}): RestStopForm {
  return {
    enabled: true,
    name: "Shell",
    address: "1 Main St, St Ignace, MI",
    alt: googlePlaceUrl("old_id_123"),
    lat: 45.87,
    lon: -84.73,
    googlePlaceId: "old_id_123",
    sameHoursEveryDay: true,
    allDays: daily,
    perDay: [daily, daily, daily, daily, daily, daily, daily],
    ...over,
  };
}

function place(over: Partial<PlaceDetailsResult> = {}): PlaceDetailsResult {
  return {
    status: "found",
    place_id: "old_id_123",
    name: "Shell",
    address: "1 Main St, St Ignace, MI",
    lat: 45.87,
    lon: -84.73,
    hours: Array(7).fill(daily),
    raw_hours: null,
    business_status: "OPERATIONAL",
    ...over,
  };
}

describe("diffStopWithPlace", () => {
  it("finds nothing when Google agrees, with same-hours-every-day expanded to a week", () => {
    const d = diffStopWithPlace(stop(), place(), "imperial");
    expect(d).toEqual({
      gone: false,
      closedNotice: null,
      changes: [],
      quiet: {},
      hoursConfirmed: true,
    });
  });

  it("ignores case and spacing in names and addresses, and tiny moves", () => {
    const d = diffStopWithPlace(
      stop(),
      place({
        name: " shell ",
        address: "1  Main St, st ignace, MI",
        lat: 45.8702,
      }),
      "imperial",
    );
    expect(d.changes).toEqual([]);
  });

  it("offers each change with what to apply", () => {
    const sat = hrs("08:00", "18:00");
    const d = diffStopWithPlace(
      stop(),
      place({
        name: "Shell Express",
        lat: 45.872,
        hours: [daily, daily, daily, daily, daily, sat, daily],
      }),
      "metric",
    );
    expect(d.changes.map((c) => c.key)).toEqual(["name", "location", "hours"]);
    expect(d.changes[0].patch).toEqual({ name: "Shell Express" });
    expect(d.changes[1].now).toBe("Moved 222 m");
    expect(d.changes[2].saved).toBe("Mon–Sun: 6a–10p");
    expect(d.changes[2].now).toContain("Sat: 8a–6p");
    expect(d.changes[2].patch).toMatchObject({ sameHoursEveryDay: false });
  });

  it("keeps saved hours when Google has none, without confirming them", () => {
    const d = diffStopWithPlace(stop(), place({ hours: null }), "metric");
    expect(d.changes).toEqual([]);
    expect(d.hoursConfirmed).toBe(false);
  });

  it("doesn't confirm saved hours that differ from Google's", () => {
    const sat = hrs("08:00", "18:00");
    const d = diffStopWithPlace(
      stop(),
      place({ hours: [daily, daily, daily, daily, daily, sat, daily] }),
      "metric",
    );
    expect(d.hoursConfirmed).toBe(false);
  });

  it("keeps Google's new place ID quietly, moving the Alt URL only if it was Google's link", () => {
    expect(
      diffStopWithPlace(stop(), place({ place_id: "new_id_456" }), "metric")
        .quiet,
    ).toEqual({
      googlePlaceId: "new_id_456",
      alt: googlePlaceUrl("new_id_456"),
    });
    expect(
      diffStopWithPlace(
        stop({ alt: "https://mine.example" }),
        place({ place_id: "new_id_456" }),
        "metric",
      ).quiet,
    ).toEqual({
      googlePlaceId: "new_id_456",
    });
  });

  it("warns about closures and places Google no longer knows", () => {
    expect(
      diffStopWithPlace(
        stop(),
        place({ business_status: "CLOSED_PERMANENTLY" }),
        "metric",
      ).closedNotice,
    ).toMatch(/permanently/);
    const gone = diffStopWithPlace(
      stop(),
      { ...place(), status: "not_found" },
      "metric",
    );
    expect(gone.gone).toBe(true);
    expect(gone.changes).toEqual([]);
  });
});
