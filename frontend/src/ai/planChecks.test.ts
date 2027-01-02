import { describe, expect, it } from "vitest";
import type {
  CourseForm,
  DayHoursEntry,
  GpxTrackPoint,
  IntermediateRestStopForm,
  RestStopForm,
  SegmentForm,
  SplitForm,
} from "../types";
import {
  cloneIntermediateRestStop,
  cloneRestStop,
  makeDefaultSegment,
  makeDefaultSplit,
} from "../defaults";
import { processCourse } from "../calculator/courseProcessor";
import { serializeCourse } from "../serialization";
import {
  buildPlanCheck,
  type CheckId,
  type Finding,
  type PlanCheck,
  type PlanCheckInput,
} from "./planChecks";
import { REVIEW_LIMIT_DEFAULTS } from "./reviewLimits";

const CHI = "America/Chicago";
const H24: DayHoursEntry = { mode: "24h", opens: "0:00", closes: "24:00" };
const CLOSED: DayHoursEntry = {
  mode: "closed",
  opens: "0:00",
  closes: "24:00",
};
const hours = (opens: string, closes: string): DayHoursEntry => ({
  mode: "hours",
  opens,
  closes,
});

const shop = (
  name: string,
  allDays: DayHoursEntry,
  extra: Partial<RestStopForm> = {},
): { rest_stop: RestStopForm } => ({
  rest_stop: {
    ...cloneRestStop(),
    enabled: true,
    name,
    address: "1 Main St",
    allDays,
    ...extra,
  },
});
const via = (
  name: string,
  distance: string,
  allDays: DayHoursEntry,
): { intermediate_stop: IntermediateRestStopForm } => ({
  intermediate_stop: {
    ...cloneIntermediateRestStop(),
    enabled: true,
    name,
    distance,
    allDays,
  },
});
const split = (
  distance: string,
  extra: Partial<SplitForm> = {},
): SplitForm => ({
  ...makeDefaultSplit(),
  distance,
  timezone: CHI,
  ...extra,
});
const segment = (
  splits: SplitForm[],
  extra: Partial<SegmentForm> = {},
): SegmentForm => ({ ...makeDefaultSegment(), splits, ...extra });
const transit = (minutes: string, extra: Partial<SegmentForm> = {}) =>
  segment([split("10")], {
    nullified: true,
    fixed_elapsed_time: minutes,
    ...extra,
  });

/** 20 mph, no down time: 3 minutes a mile. Starts Fri 10 Jul 06:00 in Chicago. */
const course = (
  segments: SegmentForm[],
  extra: Partial<CourseForm> = {},
): CourseForm => ({
  unitSystem: "imperial",
  mode: "distance",
  timezone: CHI,
  sub_split_mode: "hour",
  init_moving_speed: "20",
  min_moving_speed: "4",
  down_time_ratio: "0",
  split_delta: "0",
  start_time: "2026-07-10T06:00",
  segmentCount: String(segments.length),
  segments,
  ...extra,
});

/** Straight north from near Chicago. */
const track = (km: number): GpxTrackPoint[] => [
  { lat: 42.123, lon: -87.987, ele: 0, cumDist: 0 },
  { lat: 42.123 + km / 111, lon: -87.987, ele: 0, cumDist: km },
];

function check(
  form: CourseForm,
  extra: Partial<PlanCheckInput> = {},
): PlanCheck {
  return buildPlanCheck({
    form,
    // Not worked out when it's given: some of those plans can't be.
    result:
      extra.result === undefined
        ? processCourse(serializeCourse(form, null))
        : extra.result,
    errors: [],
    gpxProfiles: null,
    gpxTrack: null,
    routeLoading: false,
    margins: { etaMarginOpen: 15, etaMarginClose: 7 },
    limits: REVIEW_LIMIT_DEFAULTS,
    ...extra,
  });
}
const found = (c: PlanCheck, id: CheckId): Finding[] =>
  c.checks[id]?.findings ?? [];
const uncalculated = (form: CourseForm, extra: Partial<PlanCheckInput> = {}) =>
  check(form, { result: null, errors: ["Start time is missing."], ...extra });

describe("stop_hours", () => {
  /** One stop reached Fri 09:00, left at once, and another split after it. */
  const at9 = (entry: DayHoursEntry, extra: Partial<SplitForm> = {}) =>
    found(
      check(
        course([
          segment([
            split("60", { ...shop("Shop", entry), ...extra }),
            split("10"),
          ]),
        ]),
      ),
      "stop_hours",
    );

  it("warns about a closed stop, with the hours for that arrival", () => {
    expect(at9(hours("6:00", "08:25"))).toEqual([
      {
        level: "warning",
        segment: 0,
        split: 0,
        stop: "Shop",
        state: "closed",
        eta: "Fri Jul 10 09:00 CDT",
        min_after_closing: 35,
        min_before_opening: 1260,
        hours: "06:00-08:25",
      },
    ]);
  });

  it("follows the rider's margins on both sides", () => {
    const state = (entry: DayHoursEntry) =>
      at9(entry).map((f) => [f.level, f.state]);
    expect(state(hours("06:00", "09:08"))).toEqual([]);
    expect(state(hours("06:00", "09:07"))).toEqual([["note", "near-close"]]);
    expect(state(hours("06:00", "09:00"))).toEqual([["warning", "closed"]]);
    expect(state(hours("09:16", "20:00"))).toEqual([["warning", "closed"]]);
    expect(state(hours("09:15", "20:00"))).toEqual([["note", "near-open"]]);
    expect(state(hours("08:45", "20:00"))).toEqual([["note", "near-open"]]);
    expect(state(hours("08:44", "20:00"))).toEqual([]);
    expect(at9(hours("09:15", "20:00"))[0].min_before_opening).toBe(15);
    expect(at9(hours("08:50", "20:00"))[0].min_after_opening).toBe(10);
    expect(at9(hours("06:00", "09:05"))[0].min_before_closing).toBe(5);
  });

  it("only notes a stop that opens before the rider leaves", () => {
    const entry = hours("09:30", "20:00");
    expect(at9(entry, { adjustment_time: "30" })[0].level).toBe("warning");
    expect(at9(entry, { adjustment_time: "31" })[0]).toMatchObject({
      level: "note",
      state: "closed",
      opens_before_leaving: true,
      leaves: "Fri Jul 10 09:31 CDT",
    });
  });

  it("judges an arrival after midnight by the evening's hours", () => {
    const night = (closes: string) =>
      found(
        check(
          course(
            [
              segment([
                split("60", shop("Bar", hours("18:00", closes))),
                split("5"),
              ]),
            ],
            {
              start_time: "2026-07-10T22:00",
            },
          ),
        ),
        "stop_hours",
      );
    expect(night("02:00")).toEqual([]);
    expect(night("00:30")[0]).toMatchObject({
      level: "warning",
      eta: "Sat Jul 11 01:00 CDT",
      min_after_closing: 30,
    });
  });

  it("uses the stop's own zone", () => {
    // 09:00 in Chicago is 10:00 in Detroit.
    const detroit = { differentTimezone: true, timezone: "America/Detroit" };
    expect(at9(hours("06:00", "09:30"), detroit)[0]).toMatchObject({
      level: "warning",
      eta: "Fri Jul 10 10:00 EDT",
      min_after_closing: 30,
    });
    expect(at9(hours("06:00", "10:30"), detroit)).toEqual([]);
  });

  it("covers stops along a split, after transit and at the finish", () => {
    const late = hours("20:00", "21:00");
    const c = check(
      course([
        segment([
          split("60", { ...via("Via", "20", late), ...shop("End", late) }),
        ]),
        segment([split("10", shop("Dock", late))], {
          nullified: true,
          fixed_elapsed_time: "60",
        }),
        segment([split("20", shop("Finish", late))]),
      ]),
    );
    expect(
      found(c, "stop_hours").map((f) => [
        f.segment,
        f.split,
        f.stop,
        f.intermediate,
      ]),
    ).toEqual([
      [0, 0, "Via", true],
      [0, 0, "End", undefined],
      [1, 0, "Dock", undefined],
      [2, 0, "Finish", undefined],
    ]);
    expect(c.warnings).toBe(4);
  });

  it("names stops with no usable hours in one note, not as closed", () => {
    const c = check(
      course([
        segment([
          split("20", shop("Never set", CLOSED)),
          split(
            "20",
            shop("Week closed", H24, {
              sameHoursEveryDay: false,
              perDay: Array(7).fill(CLOSED) as RestStopForm["perDay"],
            }),
          ),
          split("5"),
        ]),
      ]),
    );
    expect(found(c, "stop_hours")).toEqual([
      {
        level: "note",
        problem: "hours_not_set",
        stops: [
          { segment: 0, split: 0, stop: "Never set" },
          { segment: 0, split: 1, stop: "Week closed" },
        ],
      },
    ]);
  });

  it("says when a stop has hours but can't be timed", () => {
    const c = check(
      course([segment([split("60", via("Somewhere", "", H24))])]),
    );
    expect(found(c, "stop_hours")).toMatchObject([
      {
        level: "note",
        problem: "no_arrival_time",
        stops: [{ stop: "Somewhere" }],
      },
    ]);
  });

  it("is ok when every stop is open", () => {
    expect(
      check(course([segment([split("60", shop("Shop", H24))])])).checks
        .stop_hours,
    ).toEqual({ result: "ok" });
  });
});

describe("distance", () => {
  const metric = (distances: string[], extra: Partial<CourseForm> = {}) =>
    course([segment(distances.map((d) => split(d)))], {
      unitSystem: "metric",
      ...extra,
    });
  const total = (km: string) =>
    found(check(metric([km]), { gpxTrack: track(200) }), "distance");

  it("notes a small difference and warns above 1%", () => {
    expect(total("200")).toEqual([]);
    expect(total("200.05")).toEqual([]);
    expect(total("199.95")).toEqual([]);
    expect(total("200.1")[0].level).toBe("note");
    expect(total("202")[0].level).toBe("note");
    expect(total("202.1")[0].level).toBe("warning");
    expect(total("198")[0]).toEqual({
      level: "note",
      problem: "plan_shorter_than_route",
      short_by: 2,
      planned: 198,
      route: 200,
      unit: "km",
    });
    expect(total("197.9")[0].level).toBe("warning");
  });

  it("points at the first split past the end", () => {
    const c = check(metric(["100", "120", "20"]), { gpxTrack: track(200) });
    expect(found(c, "distance")).toEqual([
      {
        level: "warning",
        problem: "plan_longer_than_route",
        segment: 0,
        split: 1,
        split_ends_at: 220,
        over_by: 40,
        planned: 240,
        route: 200,
        unit: "km",
      },
    ]);
  });

  it("reads target distances, also when they are out of order", () => {
    const mode = "target_distance" as const;
    expect(
      check(metric(["100", "200"], { mode }), { gpxTrack: track(200) }).checks
        .distance,
    ).toEqual({ result: "ok" });
    const c = uncalculated(metric(["1000", "200"], { mode }), {
      gpxTrack: track(200),
    });
    expect(found(c, "distance")).toMatchObject([
      { problem: "split_ends_past_route", split: 0, over_by: 800 },
    ]);
  });

  it("compares in miles for an imperial plan", () => {
    const c = check(course([segment([split("100")])]), {
      gpxTrack: track(160.934 * 1.1),
    });
    expect(found(c, "distance")).toMatchObject([
      { short_by: 10, planned: 100, route: 110, unit: "mi" },
    ]);
  });

  it("is skipped with no route, or a distance that can't be read", () => {
    expect(check(metric(["100"])).checks.distance).toEqual({
      result: "skipped",
      reason: "No route is loaded.",
    });
    expect(
      uncalculated(metric(["100", ""]), { gpxTrack: track(200) }).checks
        .distance?.result,
    ).toBe("skipped");
  });
});

describe("open_stop_gaps", () => {
  const gaps = (segments: SegmentForm[], extra: Partial<CourseForm> = {}) =>
    found(check(course(segments, extra)), "open_stop_gaps");
  const open = (name: string) => shop(name, H24);

  it("notes above the first limit and warns above the second", () => {
    // 3 minutes a mile, so 60 mi is 3 h and 120 mi is 6 h.
    const level = (mi: string) =>
      gaps([segment([split(mi, open("A")), split("1")])]).map((f) => f.level);
    expect(level("59")).toEqual([]);
    expect(level("60")).toEqual([]);
    expect(level("61")).toEqual(["note"]);
    expect(level("120")).toEqual(["note"]);
    expect(level("121")).toEqual(["warning"]);
  });

  it("uses the rider's own limits", () => {
    const form = course([segment([split("30", open("A")), split("1")])]);
    const limits = {
      ...REVIEW_LIMIT_DEFAULTS,
      gapNoteHours: 1,
      gapWarnHours: 1.4,
    };
    expect(found(check(form, { limits }), "open_stop_gaps")[0].level).toBe(
      "warning",
    );
  });

  it("measures from leaving to reaching, up to the finish", () => {
    const splits = [
      split("40", { ...open("A"), adjustment_time: "60" }),
      split("80", open("Finish shop")),
    ];
    expect(gaps([segment(splits)])).toEqual([
      {
        level: "note",
        duration: "4h00",
        distance: 80,
        unit: "mi",
        from: {
          segment: 0,
          split: 0,
          stop: "A",
          leaves: "Fri Jul 10 09:00 CDT",
        },
        to: { at: "finish", arrives: "Fri Jul 10 13:00 CDT" },
      },
    ]);
  });

  it("ends at a stop along the split", () => {
    const s = split("100", via("Halfway", "50", H24));
    expect(gaps([segment([s])])).toEqual([]);
    const late = split("100", via("Late", "80", H24));
    expect(gaps([segment([late])])).toMatchObject([
      {
        duration: "4h00",
        to: {
          stop: "Late",
          intermediate: true,
          arrives: "Fri Jul 10 10:00 CDT",
        },
      },
    ]);
  });

  it("doesn't end at closed, unset or untimed stops, and names them", () => {
    const f = gaps([
      segment([
        split("40", {
          ...shop("Shut", hours("20:00", "21:00")),
          ...via("Lost", "", H24),
        }),
        split("40", shop("No hours", CLOSED)),
        split("10"),
      ]),
    ]);
    expect(f).toMatchObject([
      {
        duration: "4h30",
        closed_stops: ["Shut"],
        hours_not_set: ["No hours"],
        no_arrival_time: ["Lost"],
      },
    ]);
    expect(f[0]).not.toHaveProperty("no_stops_planned");
  });

  it("ends at a stop that opens within the margin or before leaving", () => {
    // Reached at 08:00.
    const reach = (entry: DayHoursEntry, adjustment = "") =>
      gaps([
        segment([
          split("40", { ...shop("A", entry), adjustment_time: adjustment }),
          split("40"),
        ]),
      ]);
    expect(reach(hours("08:15", "20:00"))).toEqual([]);
    expect(reach(hours("08:16", "20:00"))).toMatchObject([
      { closed_stops: ["A"] },
    ]);
    expect(reach(hours("08:16", "20:00"), "20")).toEqual([]);
  });

  it("takes out sleep, and counts transit but shows it", () => {
    const f = gaps([
      segment([split("40")], { sleep_time: "480" }),
      transit("90", { sleep_time: "60" }),
      segment([split("10", open("Finish shop"))]),
    ]);
    expect(f).toMatchObject([
      {
        level: "note",
        duration: "4h00",
        sleep_not_counted: "9h00",
        transit_included: "1h30",
      },
    ]);
    // The finish has a stop, so the plan isn't without any.
    expect(f[0]).not.toHaveProperty("no_stops_planned");
  });

  it("starts after the sleep when the rider sleeps at an open stop", () => {
    expect(
      gaps([
        segment([split("40", open("Hotel"))], { sleep_time: "480" }),
        segment([split("59")]),
      ]),
    ).toEqual([]);
  });

  it("gives one finding when no stops are planned", () => {
    expect(gaps([segment([split("60"), split("70")])])).toMatchObject([
      {
        level: "warning",
        no_stops_planned: true,
        from: { at: "start" },
        to: { at: "finish" },
      },
    ]);
    expect(gaps([segment([split("20")])])).toEqual([]);
  });
});

describe("sleep", () => {
  const sleep = (segments: SegmentForm[]) =>
    found(check(course(segments)), "sleep");
  const ride = (mi: string, sleep_time = "", extra: Partial<SplitForm> = {}) =>
    segment([split(mi, extra)], { sleep_time });

  it("warns above the limit only", () => {
    // 480 mi is 24 h.
    expect(sleep([ride("479")])).toEqual([]);
    expect(sleep([ride("480")])).toEqual([]);
    expect(sleep([ride("481")])).toEqual([
      {
        level: "warning",
        without_sleep: "24h03",
        from: { at: "start", when: "Fri Jul 10 06:00 CDT" },
        to: { at: "finish", when: "Sat Jul 11 06:03 CDT" },
      },
    ]);
  });

  it("restarts after 90 minutes of sleep but not after a nap", () => {
    expect(sleep([ride("300", "90"), ride("300")])).toEqual([]);
    expect(sleep([ride("300", "89"), ride("300")])).toMatchObject([
      { without_sleep: "31h29", naps: [{ segment: 0, min: 89 }] },
    ]);
  });

  it("ignores sleep after the finish", () => {
    expect(sleep([ride("300"), ride("300", "480")])).toHaveLength(1);
  });

  it("runs through transit, but counts sleep after it", () => {
    expect(sleep([ride("300"), transit("600"), ride("100")])).toMatchObject([
      { without_sleep: "30h00", transit: [{ segment: 1, duration: "10h00" }] },
    ]);
    expect(
      sleep([ride("300"), transit("60", { sleep_time: "120" }), ride("300")]),
    ).toEqual([]);
  });

  it("runs up to when the rider lies down, longest stretch first", () => {
    const f = sleep([
      ride("470", "480", { adjustment_time: "60" }),
      ride("600", "480"),
      ride("10"),
    ]);
    expect(f.map((x) => [x.without_sleep, x.from, x.to])).toMatchObject([
      ["30h00", { at: "sleep", segment: 0 }, { at: "sleep", segment: 1 }],
      ["24h30", { at: "start" }, { at: "sleep", segment: 0 }],
    ]);
  });

  it("lists stops of 90 minutes or more", () => {
    const stops = (extra: Partial<SplitForm>) =>
      sleep([segment([split("300", extra), split("300")])])[0].long_stops;
    expect(stops({ adjustment_time: "89" })).toBeUndefined();
    expect(stops({ adjustment_time: "90" })).toEqual([
      { segment: 0, split: 0, duration: "1h30" },
    ]);
    expect(stops({ down_time: "60", adjustment_time: "30" })).toHaveLength(1);
    // Down time from the ratio is spread along the split.
    const form = course([segment([split("300"), split("300")])], {
      down_time_ratio: "0.2",
    });
    expect(found(check(form), "sleep")[0].long_stops).toBeUndefined();
  });
});

describe("night", () => {
  const night = (segments: SegmentForm[], extra: Partial<CourseForm> = {}) =>
    found(check(course(segments, extra), { gpxTrack: track(3000) }), "night");
  const evening = { start_time: "2026-07-10T18:00" };
  /** Minutes in "7h31". */
  const min = (text: unknown) => {
    const [h, m] = String(text).split("h").map(Number);
    return h * 60 + m;
  };

  it("finds the dark part of a ride through the night", () => {
    const f = night([segment([split("100"), split("180")])], evening);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      level: "note",
      from: { segment: 0, split: 0 },
      to: { segment: 0, split: 1 },
    });
    const { when } = f[0].from as { when: string };
    expect(when).toMatch(/^Fri Jul 10 2[01]:\d\d CDT$/);
    expect((f[0].to as { when: string }).when).toMatch(
      /^Sat Jul 11 0[45]:\d\d CDT$/,
    );
    expect(min(f[0].riding_in_dark)).toBeGreaterThan(6 * 60);
    expect(min(f[0].riding_in_dark)).toBeLessThan(8 * 60 + 30);
  });

  it("finds nothing in daylight", () => {
    expect(night([segment([split("100")])])).toEqual([]);
  });

  it("joins stretches under 6 hours apart", () => {
    // Dark from about 21:10. Stops at 22:00 and rides on in the dark.
    const stopped = (adjustment_time: string) =>
      night(
        [segment([split("80", { adjustment_time }), split("20")])],
        evening,
      );
    const joined = stopped("300");
    expect(joined).toHaveLength(1);
    // The stop itself isn't time ridden.
    expect(min(joined[0].riding_in_dark)).toBeLessThan(2.5 * 60);
    expect(stopped("359")).toHaveLength(1);
    expect(stopped("360")).toHaveLength(2);
  });

  it("keeps two nights apart when the day between them is short", () => {
    // Around 65° N in December the sun is up for under 4 hours.
    const north = track(6000).map((p) => ({ ...p, lat: 65.5 }));
    const form = course([segment([split("500")])], {
      start_time: "2026-12-20T18:00",
      min_moving_speed: "20",
    });
    expect(found(check(form, { gpxTrack: north }), "night")).toHaveLength(2);
  });

  it("leaves out transit", () => {
    expect(
      night([segment([split("40")]), transit("540"), segment([split("5")])], {
        start_time: "2026-07-10T18:30",
      }),
    ).toEqual([]);
  });

  it("is skipped with no route", () => {
    expect(check(course([segment([split("100")])])).checks.night?.result).toBe(
      "skipped",
    );
  });
});

describe("unlikely_values", () => {
  const metric = (
    segments: SegmentForm[],
    extra: Partial<CourseForm> = {},
  ): CourseForm => course(segments, { unitSystem: "metric", ...extra });
  const problems = (form: CourseForm) =>
    found(check(form), "unlikely_values").map((f) => f.problem);
  const one = (extra: Partial<SplitForm>, seg: Partial<SegmentForm> = {}) =>
    problems(metric([segment([split("50", extra), split("50")], seg)]));

  it("checks speeds between 8 and 45 km/h", () => {
    const speed = (v: string) =>
      problems(metric([segment([split("50")])], { init_moving_speed: v }));
    expect(speed("45")).toEqual([]);
    expect(speed("45.1")).toEqual(["speed_too_high"]);
    expect(speed("8")).toEqual([]);
    expect(speed("7.9")).toEqual(["speed_too_low"]);
  });

  it("converts and reports imperial values", () => {
    const f = (v: string) =>
      found(
        check(course([segment([split("50")])], { init_moving_speed: v })),
        "unlikely_values",
      );
    expect(f("27.9")).toEqual([]);
    expect(f("28")).toEqual([
      {
        level: "warning",
        problem: "speed_too_high",
        limit: 27.96,
        unit: "mph",
        segment: 0,
        split: 0,
        value: 28,
      },
    ]);
    expect(problems(course([segment([split("149")])]))).toEqual([]);
    expect(problems(course([segment([split("149.2")])]))).toEqual([
      "long_split",
    ]);
    expect(
      problems(course([segment([split("5")])], { split_delta: "-3.1" })),
    ).toEqual([]);
    expect(
      problems(course([segment([split("5")])], { split_delta: "-3.2" })),
    ).toEqual(["large_speed_delta"]);
  });

  it("checks down time, adjustment and sleep", () => {
    expect(one({ down_time: "180" })).toEqual([]);
    expect(one({ down_time: "181" })).toEqual(["long_down_time"]);
    expect(one({ adjustment_time: "180" })).toEqual([]);
    expect(one({ adjustment_time: "181" })).toEqual(["large_adjustment"]);
    expect(one({ adjustment_time: "-181", down_time: "180" })).toEqual([
      "large_adjustment",
      "adjustment_cuts_moving_time",
    ]);
    expect(one({ adjustment_time: "-20", down_time: "20" })).toEqual([]);
    expect(one({ adjustment_time: "-21", down_time: "20" })).toEqual([
      "adjustment_cuts_moving_time",
    ]);
    const sleep = (sleep_time: string) => one({}, { sleep_time });
    expect(["", "0", "15", "720"].flatMap(sleep)).toEqual([]);
    expect(["1", "8", "14"].map(sleep)).toEqual(
      Array(3).fill(["very_short_sleep"]),
    );
    expect(sleep("721")).toEqual(["long_sleep"]);
  });

  it("checks the ratio, speed delta, split length and transit", () => {
    expect(one({}, { down_time_ratio: "0.5" })).toEqual([]);
    expect(one({}, { down_time_ratio: "0.51" })).toEqual([
      "high_down_time_ratio",
    ]);
    expect(one({}, { split_delta: "-5" })).toEqual([]);
    expect(one({}, { split_delta: "-5.1" })).toEqual(["large_speed_delta"]);
    expect(problems(metric([segment([split("240")])]))).toEqual([]);
    expect(problems(metric([segment([split("240.1")])]))).toEqual([
      "long_split",
    ]);
    expect(problems(metric([transit("2880"), segment([split("5")])]))).toEqual(
      [],
    );
    expect(problems(metric([transit("2881"), segment([split("5")])]))).toEqual([
      "long_transit",
    ]);
  });

  it("measures splits between target distances", () => {
    const mode = "target_distance" as const;
    expect(
      problems(metric([segment([split("200"), split("400")])], { mode })),
    ).toEqual([]);
    const c = check(
      metric([segment([split("200")]), segment([split("450")])], { mode }),
    );
    expect(found(c, "unlikely_values")).toMatchObject([
      { segment: 1, split: 0, value: 250 },
    ]);
  });

  it("groups places with the same problem", () => {
    const splits = Array.from({ length: 10 }, () => split("50"));
    const same = check(metric([segment(splits)], { init_moving_speed: "50" }));
    expect(found(same, "unlikely_values")).toMatchObject([
      { problem: "speed_too_high", value: 50, more_at: 2 },
    ]);
    expect((found(same, "unlikely_values")[0].at as unknown[])[1]).toEqual({
      segment: 0,
      split: 1,
    });
    const fading = check(
      metric([segment(splits)], {
        init_moving_speed: "46",
        split_delta: "-0.5",
      }),
    );
    expect(found(fading, "unlikely_values")[0].at).toEqual([
      { segment: 0, split: 0, value: 46 },
      { segment: 0, split: 1, value: 45.5 },
    ]);
  });
});

describe("statuses", () => {
  const form = course([
    segment(
      [
        split("50", { moving_speed: "40", down_time: "200" }),
        split("50", { down_time: "200" }),
      ],
      {
        sleep_time: "8",
      },
    ),
  ]);

  it("does nothing while the route loads", () => {
    expect(check(form, { routeLoading: true })).toEqual({
      status: "route_loading",
      limits: REVIEW_LIMIT_DEFAULTS,
      warnings: 0,
      notes: 0,
      checks: {},
    });
  });

  it("still checks distance and typed values when it can't calculate", () => {
    const c = uncalculated(form, { gpxTrack: track(160.934) });
    expect(c.status).toBe("not_calculated");
    expect(c.errors).toEqual(["Start time is missing."]);
    expect(c.checks.distance).toEqual({ result: "ok" });
    expect(found(c, "unlikely_values")).toMatchObject([
      { problem: "speed_too_high", split: 0, value: 40 },
      // The last split's down time isn't used.
      { problem: "long_down_time", split: 0, value: 200 },
      { problem: "very_short_sleep", segment: 0, value: 8 },
    ]);
    expect(c.checks.unlikely_values?.reason).toBeDefined();
    for (const id of [
      "stop_hours",
      "open_stop_gaps",
      "sleep",
      "night",
    ] as const)
      expect(c.checks[id]).toMatchObject({
        result: "skipped",
        reason: expect.any(String),
      });
  });

  it("keeps a long list of errors short", () => {
    const errors = Array.from(
      { length: 50 },
      (_, i) => `Error ${i} ${"x".repeat(500)}`,
    );
    const c = uncalculated(form, { errors });
    expect(c.errors).toHaveLength(13);
    expect(c.errors?.[12]).toBe("38 more");
  });
});

describe("size and privacy", () => {
  /** 100 splits with something wrong nearly everywhere. */
  function troubled(): CourseForm {
    const segments = Array.from({ length: 20 }, (_, i) =>
      segment(
        Array.from({ length: 5 }, (_, j) =>
          split("70", {
            moving_speed: j % 2 ? "4.2" : String(29 + i / 10),
            down_time: String(200 + j),
            adjustment_time: String(j === 3 ? -300 : 200 + i),
            ...shop(
              `Stop ${i}-${j} ${"long name ".repeat(12)}`,
              j === 4 ? CLOSED : j === 2 ? H24 : hours("03:17", "03:19"),
            ),
            ...via(
              `Via ${i}-${j} ${"long name ".repeat(12)}`,
              "30",
              hours("04:17", "04:19"),
            ),
          }),
        ),
        {
          include_end_down_time: true,
          sleep_time: i % 4 === 3 ? "800" : "8",
          down_time_ratio: "0.6",
          split_delta: "-6",
        },
      ),
    );
    return course(segments);
  }

  it("cuts each check to 12 findings, warnings first, and counts them all", () => {
    const c = check(troubled(), { gpxTrack: track(5000) });
    const hoursCheck = c.checks.stop_hours!;
    // Fewer than 12 only when the whole result would be too long.
    expect(hoursCheck.findings!.length).toBeLessThanOrEqual(12);
    expect(hoursCheck.more).toBeGreaterThan(50);
    expect(hoursCheck.findings!.every((f) => f.level === "warning")).toBe(true);
    const total = Object.values(c.checks).reduce(
      (n, r) => n + (r.findings?.length ?? 0) + (r.more ?? 0),
      0,
    );
    expect(c.warnings + c.notes).toBe(total);
  });

  it("shows exactly 12 when there is room", () => {
    const shut = shop("Shut", hours("03:17", "03:19"));
    const plan = (n: number) =>
      check(
        course([
          segment([
            ...Array.from({ length: n }, () => split("5", shut)),
            split("5"),
          ]),
        ]),
      ).checks.stop_hours!;
    expect(plan(12).findings).toHaveLength(12);
    expect(plan(12).more).toBeUndefined();
    expect(plan(15).findings).toHaveLength(12);
    expect(plan(15).more).toBe(3);
  });

  it("puts warnings before notes that come earlier in the ride", () => {
    const c = check(
      course([
        segment([
          split("60", shop("Near", hours("06:00", "09:05"))),
          split("20", shop("Shut", hours("20:00", "21:00"))),
          split("5"),
        ]),
      ]),
    );
    expect(found(c, "stop_hours").map((f) => f.stop)).toEqual(["Shut", "Near"]);
  });

  it("stays small for a 100-split plan full of problems", () => {
    const c = check(troubled(), { gpxTrack: track(5000) });
    for (const id of [
      "stop_hours",
      "distance",
      "open_stop_gaps",
      "sleep",
      "night",
      "unlikely_values",
    ] as const)
      expect(c.checks[id]?.result, id).toBe("issues");
    expect(JSON.stringify(c).length).toBeLessThan(12_000);
  });

  it("never includes places, links or the hours of stops that are fine", () => {
    const secret = {
      address: "987 Secret Ave",
      alt: "https://example.com/hidden",
      lat: 42.98765,
      lon: -87.12345,
      googlePlaceId: "ChIJsecret",
    };
    const c = check(
      course([
        segment([
          split("20", {
            ...shop("Fine", hours("05:23", "22:47"), secret),
            intermediate_stop: {
              ...via("Also fine", "10", hours("05:29", "22:41"))
                .intermediate_stop,
              ...secret,
            },
          }),
          split("20", shop("Shut", hours("19:31", "21:37"), secret)),
          split(
            "20",
            shop(
              "Unset",
              { ...CLOSED, opens: "07:53", closes: "20:59" },
              secret,
            ),
          ),
          split("20", shop("", hours("19:33", "21:39"), secret)),
          split("400"),
        ]),
      ]),
      { gpxTrack: track(5000) },
    );
    const text = JSON.stringify(c);
    expect(text).toContain("19:31-21:37");
    expect(text).toContain("(unnamed)");
    expect(found(c, "night").length).toBeGreaterThan(0);
    for (const hidden of [
      "987",
      "Secret",
      "example.com",
      "ChIJ",
      "42.98",
      "87.12",
      "42.123",
      "87.987",
      '"lat"',
      '"lon"',
      "05:23",
      "22:47",
      "05:29",
      "22:41",
      "07:53",
      "20:59",
      "5:23 AM",
      "10:47 PM",
    ])
      expect(text, hidden).not.toContain(hidden);
    expect(text).not.toContain("Also fine");
  });
});
