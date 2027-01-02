import { describe, expect, it } from "vitest";
import type { CourseForm } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { serializeCourse } from "../serialization";
import { processCourse } from "../calculator/courseProcessor";
import {
  buildPlanContext,
  fmtDuration,
  type AssistantSettings,
} from "./planContext";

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
  enableRealtime: false,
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
    expect((ctx.totals as Record<string, unknown>).finish).toMatch(
      /^\w{3} \w{3} \d+ \d{2}:\d{2} \S+$/,
    );
    expect(ctx.settings).toEqual(settings);
  });

  it("says whether Realtime is on and the plan has a ride", () => {
    expect(ctx.settings).toMatchObject({ enableRealtime: false });
    expect(JSON.stringify(ctx.settings)).not.toContain("planRide");
    const on = buildPlanContext(form, null, {
      ...settings,
      enableRealtime: true,
      planRide: "in_progress",
    });
    expect(on.settings).toMatchObject({
      enableRealtime: true,
      planRide: "in_progress",
    });
  });

  it("works before the first calculation", () => {
    const c = buildPlanContext(form, null, settings);
    expect(c.totals).toBeNull();
    const split = (
      (c.segments as Record<string, unknown>[])[0].splits as Record<
        string,
        unknown
      >[]
    )[0];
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

describe("time zones in the plan summary", () => {
  it("labels every time with its zone, so a segment end and the next start agree", async () => {
    const { EXAMPLES } = await import("../examples");
    const entry = EXAMPLES.find((e) => e.url_name === "mishigami-2025");
    expect(entry).toBeDefined();
    const form = (entry as unknown as { form: CourseForm }).form;
    const detail = processCourse(serializeCourse(form, []));
    const ctx = buildPlanContext(form, detail, settings) as {
      segments: Array<{ start?: string; end?: string }>;
    };
    const whenRe = /^\w{3} \w{3} \d{1,2} \d{2}:\d{2} \S+$/;
    for (const seg of ctx.segments) {
      expect(seg.start).toMatch(whenRe);
      expect(seg.end).toMatch(whenRe);
    }
    // With no sleep in between, a segment starts at the same moment, labelled the
    // same way, as the previous one ends (e.g. riding into the Mackinac ferry).
    let compared = 0;
    for (let i = 1; i < ctx.segments.length; i++) {
      if (Number(form.segments[i - 1].sleep_time) > 0) continue;
      expect(ctx.segments[i].start).toBe(ctx.segments[i - 1].end);
      compared++;
    }
    expect(compared).toBeGreaterThan(0);
  });
});
