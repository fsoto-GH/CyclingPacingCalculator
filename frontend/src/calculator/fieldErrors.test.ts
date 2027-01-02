import { describe, it, expect } from "vitest";
import {
  checkFormConsistency,
  computeFieldErrors,
  isNumeric,
  isValidDayHoursEntry,
  isValidHttpUrl,
} from "./fieldErrors";
import type { CourseForm, SegmentForm, SplitForm } from "../types";
import { makeDefaultDayHours } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { EXAMPLES } from "../examples";

function split(overrides: Partial<SplitForm> = {}): SplitForm {
  return { ...makeDefaultSplit(), distance: "50", ...overrides };
}

function segment(overrides: Partial<SegmentForm> = {}): SegmentForm {
  const splits = overrides.splits ?? [split()];
  return {
    ...makeDefaultSegment(),
    splitCount: String(splits.length),
    ...overrides,
    splits,
  };
}

function course(overrides: Partial<CourseForm> = {}): CourseForm {
  const segments = overrides.segments ?? [segment()];
  return {
    unitSystem: "imperial",
    mode: "distance",
    timezone: "America/Chicago",
    sub_split_mode: "hour",
    sub_split_count: "1",
    sub_split_distance: "",
    last_sub_split_threshold: "20",
    sub_split_distances: "",
    init_moving_speed: "18",
    min_moving_speed: "15",
    down_time_ratio: "0.1",
    split_delta: "0",
    start_time: "2026-06-01T06:00",
    segmentCount: String(segments.length),
    ...overrides,
    segments,
  };
}

function withStop<K extends "rest_stop" | "intermediate_stop">(
  key: K,
  patch: Partial<SplitForm[K]>,
): Partial<SplitForm> {
  const base = makeDefaultSplit()[key];
  return {
    [key]: {
      ...base,
      enabled: true,
      name: "Store",
      address: "1 Main St",
      lat: 1,
      lon: 1,
      ...patch,
    },
  } as Partial<SplitForm>;
}

describe("helpers", () => {
  it("isNumeric accepts plain numbers only", () => {
    for (const ok of ["15", " 15 ", "-0.5", ".5", "2.", "1e3", "0"])
      expect(isNumeric(ok), ok).toBe(true);
    for (const bad of [
      "",
      " ",
      "15 min",
      "1,5",
      "abc",
      "Infinity",
      "--1",
      "+1",
    ])
      expect(isNumeric(bad), bad).toBe(false);
  });

  it("isValidHttpUrl", () => {
    expect(isValidHttpUrl("https://example.com")).toBe(true);
    expect(isValidHttpUrl("ftp://example.com")).toBe(false);
    expect(isValidHttpUrl("example.com")).toBe(false);
  });

  it("isValidDayHoursEntry accepts every time the UI can hold", () => {
    expect(isValidDayHoursEntry(makeDefaultDayHours())).toBe(true);
    expect(
      isValidDayHoursEntry({ ...makeDefaultDayHours(), mode: "hours" }),
    ).toBe(true); // "0:00" – "24:00"
    expect(
      isValidDayHoursEntry({ mode: "hours", opens: "09:00", closes: "21:30" }),
    ).toBe(true);
    expect(
      isValidDayHoursEntry({ mode: "hours", opens: "9:00", closes: "00:00" }),
    ).toBe(true);
    expect(
      isValidDayHoursEntry({ mode: "hours", opens: "", closes: "21:00" }),
    ).toBe(false);
    expect(
      isValidDayHoursEntry({ mode: "hours", opens: "24:00", closes: "21:00" }),
    ).toBe(false);
    expect(
      isValidDayHoursEntry({ mode: "hours", opens: "09:00", closes: "25:00" }),
    ).toBe(false);
  });
});

describe("computeFieldErrors", () => {
  it("returns no errors for a valid course", () => {
    expect(computeFieldErrors(course())).toEqual({});
  });

  it.each(EXAMPLES.map((ex) => [ex.name, ex.form] as const))(
    "returns no errors for example %s",
    (_name, form) => {
      expect(computeFieldErrors(form)).toEqual({});
    },
  );

  // 1. split down time
  it("checks split down time is a number ≥ 0", () => {
    const f = (down_time: string) =>
      computeFieldErrors(
        course({
          segments: [
            segment({
              include_end_down_time: true,
              splits: [split({ down_time })],
            }),
          ],
        }),
      )["seg0-split0-down-time"];
    expect(f("")).toBeUndefined();
    expect(f("10")).toBeUndefined();
    expect(f("0")).toBeUndefined();
    expect(f("-5")).toBe("Must be ≥ 0");
    expect(f("10 min")).toBe("Must be ≥ 0");
  });

  it("skips the last split's down time when end down time is excluded", () => {
    const e = computeFieldErrors(
      course({
        segments: [
          segment({
            include_end_down_time: false,
            splits: [split({ down_time: "-5" }), split({ down_time: "-5" })],
          }),
        ],
      }),
    );
    expect(e["seg0-split0-down-time"]).toBe("Must be ≥ 0");
    expect(e["seg0-split1-down-time"]).toBeUndefined();
  });

  // 2. split adjustment time
  it("checks split adjustment time is a number, negative allowed", () => {
    const f = (adjustment_time: string) =>
      computeFieldErrors(
        course({
          segments: [segment({ splits: [split({ adjustment_time })] })],
        }),
      )["seg0-split0-adj-time"];
    expect(f("")).toBeUndefined();
    expect(f("-15")).toBeUndefined();
    expect(f("30")).toBeUndefined();
    expect(f("abc")).toBe("Must be a number");
  });

  // 3. segment speed delta
  it("checks segment speed delta override is a number", () => {
    const f = (split_delta: string) =>
      computeFieldErrors(course({ segments: [segment({ split_delta })] }))[
        "seg0-split-delta"
      ];
    expect(f("")).toBeUndefined();
    expect(f("-0.2")).toBeUndefined();
    expect(f("x")).toBe("Must be a number");
  });

  // 4. loose parsing
  it("rejects numbers with trailing text or comma decimals", () => {
    const e = computeFieldErrors(
      course({
        init_moving_speed: "18 mph",
        min_moving_speed: "1,5",
        down_time_ratio: "0.1x",
        split_delta: "0 ",
        segments: [
          segment({
            sleep_time: "60 min",
            splits: [split({ distance: "50mi", moving_speed: "17kph" })],
          }),
        ],
      }),
    );
    expect(e["course-init-speed"]).toBe("Must be > 0");
    expect(e["course-min-speed"]).toBe("Must be > 0");
    expect(e["course-dtr"]).toBe("Must be between 0 and 1");
    expect(e["course-split-delta"]).toBeUndefined(); // whitespace is fine
    expect(e["seg0-sleep-time"]).toBe("Must be non-negative");
    expect(e["seg0-split0-distance"]).toBe("Must be > 0");
    expect(e["seg0-split0-moving-speed"]).toBe("Must be > 0");
  });

  it("keeps blank optional fields as inherit", () => {
    const e = computeFieldErrors(
      course({
        segments: [
          segment({
            down_time_ratio: "",
            split_delta: "",
            moving_speed: "",
            min_moving_speed: "",
            sleep_time: "",
            splits: [
              split({ moving_speed: "", down_time: "", adjustment_time: "" }),
            ],
          }),
        ],
      }),
    );
    expect(e).toEqual({});
  });

  // 5. rest stop / intermediate stop hours
  it("checks rest stop and intermediate stop hours", () => {
    const bad = { mode: "hours" as const, opens: "", closes: "21:00" };
    const e = computeFieldErrors(
      course({
        segments: [
          segment({
            splits: [
              split({
                ...withStop("rest_stop", {
                  sameHoursEveryDay: true,
                  allDays: bad,
                }),
              }),
              split({
                ...withStop("intermediate_stop", {
                  distance: "10",
                  sameHoursEveryDay: false,
                  perDay: [
                    makeDefaultDayHours(),
                    makeDefaultDayHours(),
                    bad,
                    makeDefaultDayHours(),
                    makeDefaultDayHours(),
                    makeDefaultDayHours(),
                    makeDefaultDayHours(),
                  ],
                }),
              }),
            ],
          }),
        ],
      }),
    );
    expect(e["seg0-split0-rs-hours"]).toBe("Provide valid open hours");
    expect(e["seg0-split1-interm-rs-hours"]).toBe("Provide valid open hours");
  });

  it("shows an intermediate stop's location problems on its address", () => {
    const errors = (patch: Partial<SplitForm["intermediate_stop"]>) =>
      computeFieldErrors(
        course({
          segments: [
            segment({
              splits: [
                split({
                  distance: "50",
                  ...withStop("intermediate_stop", patch),
                }),
              ],
            }),
          ],
        }),
      );
    const address = "seg0-split0-interm-rs-address";
    const nowhere = { lat: undefined, lon: undefined, distance: "" };

    expect(errors({})).toEqual({});
    expect(errors({ ...nowhere, address: "" })).toEqual({
      [address]: "Required",
    });
    expect(errors(nowhere)).toEqual({
      [address]: expect.stringContaining(
        "No map location for this address yet",
      ),
    });
    expect(errors({ distance: "0.000" })).toEqual({
      [address]: expect.stringContaining("at the start of the split"),
    });
    expect(errors({ distance: "50.5" })).toEqual({
      [address]: expect.stringContaining(
        "past the end of the split (50.00 mi)",
      ),
    });
  });

  it("accepts default stop hours and 24:00 closing", () => {
    const e = computeFieldErrors(
      course({
        segments: [
          segment({
            splits: [
              split(withStop("rest_stop", {})),
              split(
                withStop("rest_stop", {
                  sameHoursEveryDay: true,
                  allDays: { mode: "hours", opens: "6:00", closes: "24:00" },
                }),
              ),
            ],
          }),
        ],
      }),
    );
    expect(e).toEqual({});
  });

  // 6. course-level sub-split defaults, split fields only when overriding
  it("validates course sub-split defaults", () => {
    expect(
      computeFieldErrors(
        course({ sub_split_mode: "even", sub_split_count: "0" }),
      ),
    ).toEqual({ "course-ss-count": "Must be ≥ 1" });
    expect(
      computeFieldErrors(
        course({ sub_split_mode: "even", sub_split_count: "2.5" }),
      ),
    ).toEqual({ "course-ss-count": "Must be a whole number" });
    expect(
      computeFieldErrors(
        course({
          sub_split_mode: "fixed",
          sub_split_distance: "",
          last_sub_split_threshold: "abc",
        }),
      ),
    ).toEqual({
      "course-ss-distance": "Must be > 0",
      "course-ss-threshold": "Must be > 0",
    });
    expect(
      computeFieldErrors(
        course({ sub_split_mode: "custom", sub_split_distances: "10, x" }),
      ),
    ).toEqual({
      "course-ss-distances": "Must be a comma-separated list of numbers",
    });
    // Fields for other modes are ignored.
    expect(
      computeFieldErrors(
        course({ sub_split_mode: "hour", sub_split_count: "" }),
      ),
    ).toEqual({});
  });

  it("uses serializeCourse's fallbacks for missing course sub-split fields", () => {
    const f = course({ sub_split_mode: "fixed" });
    delete f.sub_split_distance;
    delete f.last_sub_split_threshold;
    expect(computeFieldErrors(f)).toEqual({
      "course-ss-distance": "Must be > 0",
    });
  });

  it("ignores stale sub-split fields on splits that inherit", () => {
    const stale = split({
      sub_split_override: false,
      sub_split_mode: "even",
      sub_split_count: "",
    });
    expect(
      computeFieldErrors(course({ segments: [segment({ splits: [stale] })] })),
    ).toEqual({});
    const overriding = { ...stale, sub_split_override: true };
    expect(
      computeFieldErrors(
        course({ segments: [segment({ splits: [overriding] })] }),
      ),
    ).toEqual({ "seg0-split0-ss-count": "Must be ≥ 1" });
  });

  // 7. custom sub-split distances
  it("checks custom sub-split distances are > 0 and fit the split", () => {
    const f = (sub_split_distances: string, distance = "50") =>
      computeFieldErrors(
        course({
          segments: [
            segment({
              splits: [
                split({
                  distance,
                  sub_split_override: true,
                  sub_split_mode: "custom",
                  sub_split_distances,
                }),
              ],
            }),
          ],
        }),
      )["seg0-split0-ss-distances"];
    expect(f("10, 20, 20")).toBeUndefined();
    expect(f("10, 20")).toBeUndefined();
    expect(f("10, 0")).toBe("Each distance must be > 0");
    expect(f("10, -5")).toBe("Each distance must be > 0");
    expect(f("30, 30")).toBe(
      "Total (60) must not exceed the split distance (50.00 mi)",
    );
  });

  it("measures custom sub-splits against split length in Target Distance mode", () => {
    const custom = (sub_split_distances: string) =>
      split({
        distance: "100",
        sub_split_override: true,
        sub_split_mode: "custom",
        sub_split_distances,
      });
    const e = computeFieldErrors(
      course({
        mode: "target_distance",
        segments: [
          segment({ splits: [split({ distance: "60" })] }),
          // 100 − 60 = 40 long, measured across the segment boundary
          segment({ splits: [custom("20, 25")] }),
        ],
      }),
    );
    expect(e["seg1-split0-ss-distances"]).toBe(
      "Total (45) must not exceed the split distance (40.00 mi)",
    );
    const ok = computeFieldErrors(
      course({
        mode: "target_distance",
        segments: [
          segment({ splits: [split({ distance: "60" })] }),
          segment({ splits: [custom("20, 20")] }),
        ],
      }),
    );
    expect(ok).toEqual({});
  });

  it("checks course custom sub-splits against inheriting splits", () => {
    const e = computeFieldErrors(
      course({
        sub_split_mode: "custom",
        sub_split_distances: "30, 30",
        segments: [
          segment({
            splits: [split({ distance: "100" }), split({ distance: "40" })],
          }),
        ],
      }),
    );
    expect(e).toEqual({
      "course-ss-distances": "Total (60) exceeds Segment 1, Split 2 (40.00 mi)",
    });
  });

  // 8. transit segments: overrides are dropped by serializeSegment
  it("ignores override fields on transit segments", () => {
    const e = computeFieldErrors(
      course({
        segments: [
          segment(),
          segment({
            nullified: true,
            fixed_elapsed_time: "120",
            down_time_ratio: "5",
            split_delta: "x",
            moving_speed: "-1",
            splits: [
              split({
                distance: "30",
                down_time: "-5",
                adjustment_time: "x",
                sub_split_override: true,
                sub_split_mode: "even",
                sub_split_count: "",
              }),
            ],
          }),
        ],
      }),
    );
    expect(e).toEqual({});
  });

  // 10. wording
  it("says 'increasing' for Target Distance order errors", () => {
    const e = computeFieldErrors(
      course({
        mode: "target_distance",
        segments: [
          segment({
            splits: [split({ distance: "50" }), split({ distance: "50" })],
          }),
        ],
      }),
    );
    expect(e["seg0-split1-distance"]).toBe(
      "Must be > 50 (increasing in Target Distance mode)",
    );
  });

  // 11. start time and timezone
  it("checks start time and timezone", () => {
    expect(computeFieldErrors(course({ start_time: "" }))).toEqual({
      "course-start-time": "Required",
    });
    expect(
      computeFieldErrors(course({ start_time: "2026-02-30T06:00" })),
    ).toEqual({
      "course-start-time": "Invalid date",
    });
    expect(computeFieldErrors(course({ start_time: "tomorrow" }))).toEqual({
      "course-start-time": "Invalid date",
    });
    expect(
      computeFieldErrors(course({ start_time: "2026-06-01T06:00:00" })),
    ).toEqual({});
    expect(computeFieldErrors(course({ timezone: "" }))).toEqual({
      "course-tz": "Required",
    });
    expect(computeFieldErrors(course({ timezone: "Mars/Olympus" }))).toEqual({
      "course-tz": "Unknown timezone",
    });
  });
});

// 9. consistency
describe("checkFormConsistency", () => {
  it("is empty for a consistent form", () => {
    expect(checkFormConsistency(course())).toEqual([]);
  });

  it("flags count mismatches", () => {
    const f = course({
      segmentCount: "3",
      segments: [segment({ splitCount: "2" })],
    });
    expect(checkFormConsistency(f)).toEqual([
      "segmentCount is 3 but there are 1 segments.",
      "Segment 1: splitCount is 2 but there are 1 splits.",
    ]);
  });

  it("skips counts that are mid-edit", () => {
    const f = course({
      segmentCount: "",
      segments: [segment({ splitCount: "" })],
    });
    expect(checkFormConsistency(f)).toEqual([]);
  });
});
