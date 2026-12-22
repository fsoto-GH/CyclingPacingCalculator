import { describe, expect, it } from "vitest";
import type { CourseForm } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { serializeCourse } from "../serialization";
import { processCourse } from "../calculator/courseProcessor";
import { buildPlanContext, fmtDuration, type AssistantSettings } from "./planContext";

const settings: AssistantSettings = {
  units: "imperial",
  etaMarginOpen: 15,
  etaMarginClose: 7,
  stopTypes: ["gas", "grocery"],
  stopRadiusM: 800,
  signedIn: true,
  enableServerFunctions: true,
  enableGooglePlaces: false,
  gpxLoaded: true,
};

/** Three riding segments of four splits each, with stops, coordinates and notes. */
function makeForm(): CourseForm {
  const segments = [0, 1, 2].map((si) => {
    const seg = makeDefaultSegment();
    seg.name = `Day ${si + 1}`;
    seg.sleep_time = si < 2 ? "240" : "";
    seg.splits = [0, 1, 2, 3].map((pi) => {
      const sp = makeDefaultSplit();
      sp.name = `Town ${si}${pi} → Town ${si}${pi + 1}`;
      sp.distance = String(40 + pi * 5);
      sp.down_time = pi === 0 ? "15" : "";
      sp.notes = "Refill bottles; check lights";
      sp.rest_stop = {
        ...sp.rest_stop,
        enabled: true,
        name: `Casey's ${si}${pi}`,
        address: "1 Main St",
        lat: 44.1,
        lon: -88.2,
      };
      return sp;
    });
    seg.splitCount = "4";
    return seg;
  });
  return {
    unitSystem: "imperial",
    mode: "distance",
    timezone: "America/Chicago",
    sub_split_mode: "hour",
    init_moving_speed: "16",
    min_moving_speed: "12",
    down_time_ratio: "0.1",
    split_delta: "-0.2",
    start_time: "2026-07-10T06:00",
    segmentCount: "3",
    segments,
  };
}

function allKeys(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(x)) x.forEach((v) => allKeys(v, out));
  else if (x && typeof x === "object") {
    for (const [k, v] of Object.entries(x)) {
      out.add(k);
      allKeys(v, out);
    }
  }
  return out;
}

describe("buildPlanContext", () => {
  const form = makeForm();
  const detail = processCourse(serializeCourse(form, []));
  const ctx = buildPlanContext(form, detail, settings);
  const text = JSON.stringify(ctx);

  it("leaves out coordinates, GPX data, hours and nutrition", () => {
    const keys = allKeys(ctx);
    for (const banned of [
      "lat",
      "lon",
      "nutrition",
      "perDay",
      "allDays",
      "sub_splits",
      "intermediate_stop",
      "googlePlaceId",
      "address",
    ]) {
      expect(keys.has(banned)).toBe(false);
    }
  });

  it("stays compact for a 3-segment plan", () => {
    expect(text.length).toBeLessThan(8000);
  });

  it("includes calculated times and the values as the form holds them", () => {
    const seg = (ctx.segments as Record<string, unknown>[])[0];
    const split = (seg.splits as Record<string, unknown>[])[1];
    expect(split.i).toBe(1);
    expect(split.down_time).toBe("");
    expect(split.rest_stop).toBe("Casey's 01 (enabled)");
    expect(typeof split.arrive).toBe("string");
    expect(split.down_used_min).toBeGreaterThan(0);
    expect((ctx.totals as Record<string, unknown>).finish).toMatch(/^\w{3} \w{3} \d+ \d{2}:\d{2}$/);
    expect(ctx.settings).toEqual(settings);
  });

  it("works before the first calculation", () => {
    const c = buildPlanContext(form, null, settings);
    expect(c.totals).toBeNull();
    const split = ((c.segments as Record<string, unknown>[])[0].splits as Record<string, unknown>[])[0];
    expect(split.arrive).toBeUndefined();
  });

  it("summarises a transit segment without its splits", () => {
    const f = makeForm();
    const ferry = makeDefaultSegment();
    ferry.nullified = true;
    ferry.name = "Ferry";
    ferry.fixed_elapsed_time = "90";
    ferry.splits = [{ ...makeDefaultSplit(), distance: "12" }];
    f.segments.splice(1, 0, ferry);
    const c = buildPlanContext(f, null, settings);
    expect((c.segments as Record<string, unknown>[])[1]).toMatchObject({
      i: 1,
      transit: true,
      fixed_elapsed_time: "90",
    });
  });
});

describe("fmtDuration", () => {
  it("formats hours as XhMM", () => {
    expect(fmtDuration(12.0833333)).toBe("12h05");
    expect(fmtDuration(null)).toBeNull();
  });
});
