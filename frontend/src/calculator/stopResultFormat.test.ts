// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { DayHoursEntry } from "../types";
import type { NearbyAmenity, WeekHours } from "./nearbyStops";
import {
  applyAmenityAsStop,
  formatHoursCompact,
  googlePlaceUrl,
  groupWeekHours,
  needsHoursConfirm,
  replacedStopName,
  scoutMapsUrl,
  stopWeek,
} from "./stopResultFormat";

vi.mock("./geocode", () => ({
  reverseGeocode: vi.fn(async () => "Mackinaw City, MI"),
}));

const open = (opens: string, closes: string): DayHoursEntry => ({
  mode: "hours",
  opens,
  closes,
});
const allDay: DayHoursEntry = { mode: "24h", opens: "00:00", closes: "00:00" };
const week = (...d: DayHoursEntry[]) => d as WeekHours;

function amenity(over: Partial<NearbyAmenity> = {}): NearbyAmenity {
  return {
    id: 1,
    name: "Shell",
    amenity: "fuel",
    distanceM: 300,
    lat: 45.8,
    lon: -84.7,
    address: "1 Main St, St Ignace, MI",
    streetLine: "1 Main St",
    hasLocality: true,
    hours: null,
    rawHours: null,
    placeId: null,
    source: "osm",
    ...over,
  };
}

describe("groupWeekHours", () => {
  it("joins runs of equal days and keeps lone days apart", () => {
    const a = open("06:00", "21:00");
    const b = open("06:00", "22:00");
    expect(
      groupWeekHours(week(a, a, a, a, b, b, a)).map((g) => g.label),
    ).toEqual(["Mon–Thu", "Fri–Sat", "Sun"]);
  });
});

describe("formatHoursCompact", () => {
  it("groups equal days with en dashes", () => {
    const wk = open("08:00", "21:00");
    const we = open("09:30", "18:00");
    expect(formatHoursCompact(week(wk, wk, wk, wk, wk, we, we))).toBe(
      "Mon–Fri: 8a–9p · Sat–Sun: 9:30a–6p",
    );
  });
  it("says 24/7 when open all week", () => {
    expect(
      formatHoursCompact(
        week(allDay, allDay, allDay, allDay, allDay, allDay, allDay),
      ),
    ).toBe("24/7");
  });
});

describe("needsHoursConfirm", () => {
  it("asks only for stop types that keep hours", () => {
    expect(needsHoursConfirm(amenity())).toBe(true);
    expect(needsHoursConfirm(amenity({ amenity: "drinking_water" }))).toBe(
      false,
    );
    expect(
      needsHoursConfirm(
        amenity({
          hours: week(allDay, allDay, allDay, allDay, allDay, allDay, allDay),
        }),
      ),
    ).toBe(false);
  });
});

describe("applyAmenityAsStop", () => {
  it("applies a complete address right away", () => {
    const apply = vi.fn();
    applyAmenityAsStop(amenity({ placeId: "abc" }), null, apply);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][0]).toMatchObject({
      name: "Shell",
      address: "1 Main St, St Ignace, MI",
      googlePlaceId: "abc",
      sameHoursEveryDay: true,
      allDays: { mode: "closed" },
    });
    expect(apply.mock.calls[0][0].alt).toContain("query_place_id=abc");
  });
  it("looks up the town when only the street is known", async () => {
    const apply = vi.fn();
    applyAmenityAsStop(amenity({ hasLocality: false }), null, apply);
    expect(apply).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(apply.mock.calls[0][0].address).toBe("1 Main St, Mackinaw City, MI");
  });
  it("takes water as open all day", () => {
    const apply = vi.fn();
    applyAmenityAsStop(
      amenity({ amenity: "drinking_water", streetLine: "", address: "" }),
      null,
      apply,
    );
    expect(apply.mock.calls[0][0]).toMatchObject({
      allDays: { mode: "24h" },
      address: "45.800000, -84.700000",
    });
  });
  it.each([
    [
      "the replaced stop's Google link",
      { googlePlaceId: "old", alt: googlePlaceUrl("old") },
    ],
    [
      "a Google link left from an earlier stop",
      { alt: googlePlaceUrl("older") },
    ],
  ])("clears %s when the result isn't from Google", (_, current) => {
    const apply = vi.fn();
    applyAmenityAsStop(amenity(), current, apply);
    expect(apply.mock.calls[0][0].alt).toBe("");
    expect(apply.mock.calls[0][0].googlePlaceId).toBeUndefined();
  });
  it("keeps an Alt URL the rider entered when the result isn't from Google", () => {
    const apply = vi.fn();
    applyAmenityAsStop(
      amenity(),
      { googlePlaceId: "old", alt: "https://example.com" },
      apply,
    );
    expect(apply.mock.calls[0][0]).not.toHaveProperty("alt");
  });
});

describe("scoutMapsUrl", () => {
  it("prefers the text query, then the stop types", () => {
    expect(scoutMapsUrl(" 24 hour gas ", ["fuel"], 1, 2)).toBe(
      "https://www.google.com/maps/search/24%20hour%20gas/@1,2,14z",
    );
    expect(scoutMapsUrl(null, ["fuel", "fast_food"], 1, 2)).toBe(
      "https://www.google.com/maps/search/fuel+fast+food/@1,2,14z",
    );
  });
});

describe("stopWeek", () => {
  it("expands same-hours-every-day so a stop reads like a search result", () => {
    const daily = open("06:00", "22:00");
    const other = open("09:00", "17:00");
    const perDay = week(other, other, other, other, other, other, other);
    expect(
      formatHoursCompact(
        stopWeek({ sameHoursEveryDay: true, allDays: daily, perDay }),
      ),
    ).toBe("Mon–Sun: 6a–10p");
    expect(
      formatHoursCompact(
        stopWeek({ sameHoursEveryDay: false, allDays: daily, perDay }),
      ),
    ).toBe("Mon–Sun: 9a–5p");
    expect(
      formatHoursCompact(
        stopWeek({ sameHoursEveryDay: true, allDays: allDay, perDay }),
      ),
    ).toBe("24/7");
  });
});

describe("replacedStopName", () => {
  const place = {
    id: 1,
    name: "Casey's",
    amenity: "fuel",
    distanceM: 100,
    lat: 43.03,
    lon: -87.91,
    address: "",
    streetLine: "",
    hasLocality: false,
    hours: null,
    rawHours: null,
    placeId: "g1",
    source: "google",
  } as NearbyAmenity;
  const stop = {
    enabled: true,
    name: "Kwik Trip",
    googlePlaceId: "g2",
    lat: 43.1,
    lon: -87.9,
  };

  it("names the stop a different place would replace", () => {
    expect(replacedStopName(stop, place)).toBe("Kwik Trip");
  });

  it("is null when nothing is set", () => {
    expect(replacedStopName(null, place)).toBeNull();
    expect(replacedStopName({ ...stop, enabled: false }, place)).toBeNull();
    expect(replacedStopName({ enabled: true, name: " " }, place)).toBeNull();
  });

  it("is null when the place is already the stop", () => {
    expect(
      replacedStopName({ ...stop, googlePlaceId: "g1" }, place),
    ).toBeNull();
    expect(
      replacedStopName(
        { ...stop, googlePlaceId: null, lat: 43.03, lon: -87.91 },
        place,
      ),
    ).toBeNull();
  });

  it("falls back to the address for a stop with no name", () => {
    expect(
      replacedStopName({ ...stop, name: "", address: "43.1, -87.9" }, place),
    ).toBe("43.1, -87.9");
  });
});
