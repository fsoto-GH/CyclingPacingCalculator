import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  CourseForm,
  DayHoursEntry,
  GpxTrackPoint,
  SegmentForm,
  SplitForm,
  SplitGpxProfile,
} from "../types";
import type {
  Checkin,
  RideCheckpoint,
  RideIntermediateStop,
  RideSnapshot,
  RideStop,
} from "../realtime/types";
import {
  cloneIntermediateRestStop,
  cloneRestStop,
  makeDefaultSegment,
  makeDefaultSplit,
} from "../defaults";
import { EXAMPLES } from "../examples";
import { serializeCourse } from "../serialization";
import { processCourse } from "./courseProcessor";
import { computeAllProfiles } from "./gpxParser";
import {
  buildRideSnapshot,
  checkinProblem,
  computeRideStatus,
  hasPlannedStop,
  inferCheckinInstant,
  ON_TIME_SEC,
  timeAdvice,
} from "./realtimeRide";
import { stopStatusAt } from "./openingHours";

const CHI = "America/Chicago";
const margins = { etaMarginOpen: 15, etaMarginClose: 7 };
const MIN = 60_000;

// ── Times ──
// The week of Mon 6 Jul 2026, in Chicago (CDT, UTC−5) unless an offset is given.
const DAY: Record<string, number> = {
  Mon: 6,
  Tue: 7,
  Wed: 8,
  Thu: 9,
  Fri: 10,
  Sat: 11,
  Sun: 12,
};
/** t("Fri 22:35") → UTC ISO. */
function t(text: string, utcOffsetH = -5): string {
  const [day, clock] = text.split(" ");
  const [h, m, s = 0] = clock.split(":").map(Number);
  return new Date(
    Date.UTC(2026, 6, DAY[day], h - utcOffsetH, m, s),
  ).toISOString();
}
const ms = (text: string) => Date.parse(t(text));

// ── Stops ──
const hours = (opens: string, closes: string): DayHoursEntry => ({
  mode: "hours",
  opens,
  closes,
});
const H24: DayHoursEntry = { mode: "24h", opens: "0:00", closes: "24:00" };
const CLOSED: DayHoursEntry = {
  mode: "closed",
  opens: "0:00",
  closes: "24:00",
};

function daily(entry: DayHoursEntry, name = "Shop"): RideStop {
  return {
    name,
    address: "",
    alt: "",
    sameHoursEveryDay: true,
    allDays: entry,
    perDay: Array.from({ length: 7 }, () => CLOSED),
  };
}
/** Hours by weekday, Monday first. */
function weekly(perDay: DayHoursEntry[]): RideStop {
  return { ...daily(CLOSED), sameHoursEveryDay: false, perDay };
}
const status = (stop: RideStop, iso: string | null, tz = CHI) =>
  stopStatusAt(stop, iso, tz, margins);

// ── Hand-built rides ──
function cp(
  name: string,
  mile: number,
  arrival: string | null,
  departure: string | null,
  extra: Partial<RideCheckpoint> = {},
): RideCheckpoint {
  return {
    kind: arrival ? "ride" : "start",
    segIdx: arrival ? 0 : null,
    splitIdx: arrival ? 0 : null,
    name,
    segmentName: null,
    distance: 0,
    courseDistance: mile,
    plannedArrival: arrival && t(arrival),
    plannedDeparture: departure && t(departure),
    adjustmentSec: 0,
    sleepSec: 0,
    timezone: CHI,
    stop: null,
    intermediateStop: null,
    ...extra,
  };
}
const at = (entry: DayHoursEntry, name?: string) => ({
  stop: daily(entry, name),
});
function via(
  name: string,
  mile: number | null,
  eta: string | null,
  entry: DayHoursEntry,
): { intermediateStop: RideIntermediateStop } {
  return {
    intermediateStop: {
      ...daily(entry, name),
      courseDistance: mile,
      plannedEta: eta && t(eta),
      timezone: CHI,
    },
  };
}
function ride(...checkpoints: RideCheckpoint[]): RideSnapshot {
  return {
    schemaVersion: 1,
    unitSystem: "imperial",
    courseTimezone: CHI,
    checkpoints,
  };
}
const arrived = (text: string): Checkin => ({
  arrivedAt: t(text),
  departedAt: null,
});
const left = (text: string): Checkin => ({
  arrivedAt: null,
  departedAt: t(text),
});
const run = (s: RideSnapshot, c: Record<number, Checkin>, now: string) =>
  computeRideStatus(s, c, ms(now), margins);

/** The night in the approved plan's mock-up: indexes 0–5. */
const night = ride(
  cp("Start", 0, null, "Fri 07:00"),
  cp("Manitowoc", 160, "Fri 19:20", "Fri 19:40", at(H24)),
  cp(
    "Green Bay",
    202,
    "Fri 22:35",
    "Fri 22:35",
    at(hours("06:00", "23:00"), "Kwik Trip"),
  ),
  cp(
    "Marinette",
    254,
    "Sat 00:50",
    "Sat 00:50",
    at(hours("06:00", "01:00"), "BP"),
  ),
  cp("Escanaba", 312, "Sat 06:40", "Sat 06:40", at(H24, "Shell")),
  cp("Finish", 400, "Sat 13:00", null),
);

// ── Forms ──
function split(overrides: Partial<SplitForm>): SplitForm {
  return { ...makeDefaultSplit(), timezone: CHI, ...overrides };
}
function segment(overrides: Partial<SegmentForm>): SegmentForm {
  return { ...makeDefaultSegment(), ...overrides };
}
/** 20 mph with no down time: 3 minutes a mile. Starts Fri 06:00 in Chicago. */
function course(
  segments: SegmentForm[],
  extra: Partial<CourseForm> = {},
): CourseForm {
  return {
    unitSystem: "imperial",
    mode: "distance",
    timezone: CHI,
    sub_split_mode: "hour",
    init_moving_speed: "20",
    min_moving_speed: "20",
    down_time_ratio: "0",
    split_delta: "0",
    start_time: "2026-07-10T06:00",
    segmentCount: String(segments.length),
    segments,
    ...extra,
  };
}
function snapshotOf(
  form: CourseForm,
  profiles: SplitGpxProfile[][] | null = null,
  track: GpxTrackPoint[] | null = null,
): RideSnapshot {
  return buildRideSnapshot(
    form,
    processCourse(serializeCourse(form, profiles)),
    profiles,
    track,
  );
}

// ════════════════════════════════════════════════════════════════════════════

describe("buildRideSnapshot", () => {
  // Two splits, 8 h sleep, a 90-minute ferry, then a last split.
  const mixed = course([
    segment({
      name: "Day 1",
      sleep_time: "480",
      splits: [
        split({ name: "A", distance: "40", adjustment_time: "30" }),
        split({
          name: "B",
          distance: "60",
          differentTimezone: true,
          timezone: "America/Detroit",
        }),
      ],
    }),
    segment({
      name: "Ferry",
      nullified: true,
      sleep_time: "60",
      fixed_elapsed_time: "90",
      splits: [
        split({
          distance: "10",
          differentTimezone: true,
          timezone: "America/Detroit",
          rest_stop: {
            ...cloneRestStop(),
            enabled: true,
            name: "Dock Cafe",
            address: "Pier 1",
          },
          intermediate_stop: {
            ...cloneIntermediateRestStop(),
            enabled: true,
            name: "Left over",
            distance: "5",
          },
        }),
      ],
    }),
    segment({ name: "Day 2", splits: [split({ name: "C", distance: "20" })] }),
  ]);

  it("times sleep, transit and stops from the plan", () => {
    const s = snapshotOf(mixed);
    expect(
      s.checkpoints.map((c) => [
        c.kind,
        c.name,
        c.plannedArrival,
        c.plannedDeparture,
      ]),
    ).toEqual([
      ["start", "Start", null, t("Fri 06:00")],
      ["ride", "A", t("Fri 08:00"), t("Fri 08:30")],
      ["ride", "B", t("Fri 11:30"), t("Fri 19:30")],
      // The ferry arrives at its end, not its start; an hour's sleep follows.
      ["transit", "Ferry", t("Fri 21:00"), t("Fri 22:00")],
      ["ride", "C", t("Fri 23:00"), null],
    ]);
    expect(s.checkpoints.map((c) => c.adjustmentSec)).toEqual([
      0, 1800, 0, 0, 0,
    ]);
    expect(s.checkpoints.map((c) => c.sleepSec)).toEqual([
      0, 0, 28800, 3600, 0,
    ]);
    expect(s.checkpoints.map((c) => c.courseDistance)).toEqual([
      0, 40, 100, 110, 130,
    ]);
    expect(s.checkpoints.map((c) => c.distance)).toEqual([0, 40, 60, 10, 20]);
    expect(s.checkpoints.map((c) => [c.segIdx, c.splitIdx])).toEqual([
      [null, null],
      [0, 0],
      [0, 1],
      [1, 0],
      [2, 0],
    ]);
    expect(s.checkpoints.map(hasPlannedStop)).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it("resolves time zones as the Race Sheet does", () => {
    expect(snapshotOf(mixed).checkpoints.map((c) => c.timezone)).toEqual([
      CHI,
      CHI,
      "America/Detroit",
      "America/Detroit",
      CHI,
    ]);
  });

  it("keeps a transit leg's stop but not its leftover intermediate stop", () => {
    const ferry = snapshotOf(mixed).checkpoints[3];
    expect(ferry.stop?.name).toBe("Dock Cafe");
    expect(ferry.intermediateStop).toBeNull();
  });

  it("leaves out stops that are switched off", () => {
    const s = snapshotOf(
      course([
        segment({
          splits: [
            split({
              distance: "20",
              rest_stop: { ...cloneRestStop(), name: "Hidden", enabled: false },
              intermediate_stop: {
                ...cloneIntermediateRestStop(),
                name: "Hidden too",
                distance: "5",
              },
            }),
          ],
        }),
      ]),
    );
    expect(s.checkpoints[1].stop).toBeNull();
    expect(s.checkpoints[1].intermediateStop).toBeNull();
  });

  it("copies a stop, so later edits to the plan don't reach the ride", () => {
    const form = course([
      segment({
        splits: [
          split({
            distance: "20",
            notes: "private",
            rest_stop: {
              ...cloneRestStop(),
              enabled: true,
              name: "Cafe",
              address: "1 Main St",
              alt: "https://example.com",
              allDays: hours("06:00", "20:00"),
              hoursCheckedAt: "2026-05-01T00:00:00.000Z",
              googlePlaceId: "abc",
              lat: 1,
              lon: 2,
            },
          }),
        ],
      }),
    ]);
    const s = snapshotOf(form);
    form.segments[0].splits[0].rest_stop.allDays.closes = "10:00";
    form.segments[0].splits[0].rest_stop.perDay[0].mode = "24h";
    expect(s.checkpoints[1].stop).toEqual({
      googlePlaceId: "abc",
      lat: 1,
      lon: 2,
      name: "Cafe",
      address: "1 Main St",
      alt: "https://example.com",
      sameHoursEveryDay: true,
      allDays: hours("06:00", "20:00"),
      perDay: Array.from({ length: 7 }, () => CLOSED),
      hoursCheckedAt: "2026-05-01T00:00:00.000Z",
    });
    expect(JSON.stringify(s)).not.toContain("private");
  });

  it("handles a negative adjustment", () => {
    const s = snapshotOf(
      course([
        segment({
          splits: [
            split({ distance: "20", adjustment_time: "-10" }),
            split({ distance: "20" }),
          ],
        }),
      ]),
    );
    const c = s.checkpoints[1];
    expect(c.plannedArrival).toBe(t("Fri 07:00"));
    expect(c.plannedDeparture).toBe(t("Fri 06:50"));
    expect(c.adjustmentSec).toBe(-600);
    expect(hasPlannedStop(c)).toBe(false);
  });

  const withVia = (distance: string, extra: Partial<CourseForm>) =>
    snapshotOf(
      course(
        [
          segment({
            splits: [
              split({ distance: "40" }),
              split({
                distance: extra.mode === "target_distance" ? "100" : "60",
                adjustment_time: "30",
                intermediate_stop: {
                  ...cloneIntermediateRestStop(),
                  enabled: true,
                  name: "Halfway",
                  distance,
                },
              }),
            ],
          }),
        ],
        extra,
      ),
    ).checkpoints[2];

  it("places an intermediate stop from its typed distance, with no route", () => {
    // 20 mi into the second split: 60 mi at 3 min a mile is 3 h after 6:00.
    const c = withVia("20", {});
    expect(c.intermediateStop?.courseDistance).toBeCloseTo(60, 9);
    expect(c.intermediateStop?.plannedEta).toBe(t("Fri 09:00"));
    expect(c.intermediateStop?.timezone).toBe(CHI);
  });

  it("does the same when distances are course markers", () => {
    const c = withVia("60", { mode: "target_distance" });
    expect(c.distance).toBe(60);
    expect(c.courseDistance).toBe(100);
    expect(c.intermediateStop?.courseDistance).toBeCloseTo(60, 9);
    expect(Date.parse(c.intermediateStop!.plannedEta!)).toBeCloseTo(
      ms("Fri 09:00"),
      -1,
    );
  });

  it("uses the plan's own unit for a metric plan", () => {
    const c = withVia("20", { unitSystem: "metric" });
    expect(c.courseDistance).toBe(100);
    expect(c.intermediateStop?.courseDistance).toBeCloseTo(60, 9);
  });

  it("names an unnamed split after its segment when it is the only one", () => {
    const s = snapshotOf(
      course([
        segment({ name: "Prologue", splits: [split({ distance: "20" })] }),
        segment({
          name: "Main",
          splits: [
            split({ distance: "20" }),
            split({ distance: "20", name: " Town " }),
          ],
        }),
      ]),
    );
    expect(s.checkpoints.map((c) => c.name)).toEqual([
      "Start",
      "Prologue",
      "Split 1",
      "Town",
    ]);
  });
});

describe("Mishigami example", () => {
  const form = EXAMPLES.find((e) => e.url_name === "mishigami-2025")!.form;

  /** The bundled route, read without a DOM parser. */
  function loadTrack(): GpxTrackPoint[] {
    const xml = readFileSync(
      new URL(
        "../../public/examples/Mishigami-2025_Official.gpx",
        import.meta.url,
      ),
      "utf8",
    );
    const rad = Math.PI / 180;
    const track: GpxTrackPoint[] = [];
    let cumDist = 0;
    for (const [, lat, lon] of xml.matchAll(
      /<trkpt lat="([-\d.]+)" lon="([-\d.]+)"/g,
    )) {
      const p = { lat: Number(lat), lon: Number(lon) };
      const prev = track[track.length - 1];
      if (prev) {
        const a =
          Math.sin(((p.lat - prev.lat) * rad) / 2) ** 2 +
          Math.cos(p.lat * rad) *
            Math.cos(prev.lat * rad) *
            Math.sin(((p.lon - prev.lon) * rad) / 2) ** 2;
        cumDist += 2 * 6371 * Math.asin(Math.sqrt(a));
      }
      track.push({ ...p, ele: 0, cumDist });
    }
    return track;
  }
  const track = loadTrack();
  const markers = form.segments.map((s) =>
    s.splits.map((x) => Number(x.distance)),
  );
  let previous = 0;
  const profiles = computeAllProfiles(
    track,
    "unknown",
    markers.map((seg) =>
      seg.map((m) => {
        const d = m - previous;
        previous = m;
        return d;
      }),
    ),
    "imperial",
  );
  const result = processCourse(serializeCourse(form, profiles));
  const snapshot = buildRideSnapshot(form, result, profiles, track);

  it("matches the calculator's times checkpoint for checkpoint", () => {
    const splits = result.segment_details.flatMap((seg) =>
      seg.split_details.map((sp) => ({
        arrival: seg.nullified ? sp.end_time : sp.adjustment_start,
        start: sp.start_time,
      })),
    );
    expect(snapshot.checkpoints).toHaveLength(splits.length + 1);
    expect(snapshot.checkpoints.slice(1).map((c) => c.plannedArrival)).toEqual(
      splits.map((s) => s.arrival),
    );
    expect(
      snapshot.checkpoints.slice(0, -1).map((c) => c.plannedDeparture),
    ).toEqual(splits.map((s) => s.start));
  });

  it("knows where on the route each checkpoint is", () => {
    const { checkpoints } = snapshot;
    const [first, last] = [checkpoints[0], checkpoints[checkpoints.length - 1]];
    expect([first.lat, first.lon]).toEqual([track[0].lat, track[0].lon]);
    const end = track[track.length - 1];
    expect(last.lat).toBeCloseTo(end.lat, 2);
    expect(last.lon).toBeCloseTo(end.lon, 2);
    expect(snapshot.checkpoints.every((c) => c.lat !== undefined)).toBe(true);
    // A plan without a route has no positions, rather than wrong ones.
    expect(
      buildRideSnapshot(form, result, null, null).checkpoints[1],
    ).not.toHaveProperty("lat");
  });

  it("matches times worked out by hand from the plan's speeds", () => {
    // 16.5 mph falling 0.25 a split to 15, 15% down time, 10 h sleep at St
    // Ignace, a 35 min ferry, 30 min at Beechwood, no down time on the last.
    const hand: [number, string, string | null][] = [
      [0, "", "2025-07-12T11:00:00.000Z"],
      [114.3, "2025-07-12T18:57:58.909Z", "2025-07-12T18:57:58.909Z"],
      [246.5, "2025-07-13T04:19:19.401Z", "2025-07-13T04:19:19.401Z"],
      [394.3, "2025-07-13T14:56:42.651Z", "2025-07-13T14:56:42.651Z"],
      [480.7, "2025-07-13T21:15:13.508Z", "2025-07-13T21:15:13.508Z"],
      [576.75, "2025-07-14T04:22:48.153Z", "2025-07-14T14:22:48.153Z"],
      [581.4, "2025-07-14T14:57:48.153Z", "2025-07-14T14:57:48.153Z"],
      [696.8, "2025-07-14T23:39:56.415Z", "2025-07-14T23:39:56.415Z"],
      [805.3, "2025-07-15T07:59:02.415Z", "2025-07-15T07:59:02.415Z"],
      [936.2, "2025-07-15T18:01:10.815Z", "2025-07-15T18:31:10.815Z"],
      [1036.2, "2025-07-16T02:11:10.815Z", "2025-07-16T02:11:10.815Z"],
      [1115.2, "2025-07-16T07:27:10.815Z", null],
    ];
    expect(snapshot.checkpoints).toHaveLength(hand.length);
    hand.forEach(([mile, arrival, departure], i) => {
      const c = snapshot.checkpoints[i];
      expect(c.courseDistance).toBeCloseTo(mile, 6);
      const nearTo = (iso: string | null, want: string) =>
        expect(Math.abs(Date.parse(iso!) - Date.parse(want))).toBeLessThan(20);
      if (arrival) nearTo(c.plannedArrival, arrival);
      if (departure) nearTo(c.plannedDeparture, departure);
      else expect(c.plannedDeparture).toBeNull();
    });
    expect(snapshot.checkpoints[6].kind).toBe("transit");
    expect(
      snapshot.checkpoints.filter(hasPlannedStop).map((c) => c.name),
    ).toEqual(["Blaney Park to St Ignace", "Manistee to Beechwood"]);
    expect(snapshot.checkpoints[5].sleepSec).toBe(36_000);
    expect(snapshot.checkpoints[9].adjustmentSec).toBe(1800);
  });

  it("carries zones and stops, and nothing from the route or fueling", () => {
    expect(snapshot.checkpoints.map((c) => c.timezone.split("/")[1])).toEqual([
      "Chicago",
      "Chicago",
      "Chicago",
      ...Array(8).fill("Detroit"),
      "Chicago",
    ]);
    expect(snapshot.checkpoints[11].stop).toBeNull();
    expect(snapshot.checkpoints[3].stop).toMatchObject({
      name: "bp",
      allDays: hours("06:00", "01:00"),
    });
    expect(JSON.stringify(snapshot).length).toBeLessThan(20_000);
  });

  it("snaps an intermediate stop to the real route", () => {
    const wanted = 180 * 1.60934;
    const p = track.find((x) => x.cumDist >= wanted)!;
    const edited: CourseForm = structuredClone(form);
    edited.segments[0].splits[1].intermediate_stop = {
      ...cloneIntermediateRestStop(),
      enabled: true,
      name: "Roadside",
      lat: p.lat,
      lon: p.lon,
    };
    const stop = buildRideSnapshot(edited, result, profiles, track)
      .checkpoints[2].intermediateStop!;
    expect(stop.courseDistance).toBeCloseTo(p.cumDist / 1.60934, 3);
    expect(stop.timezone).toBe(CHI);
    // 1.15 h of elapsed time per 16.25 mi, from mile 114.3.
    const hoursIn = ((stop.courseDistance! - 114.3) / 16.25) * 1.15;
    expect(
      Math.abs(
        Date.parse(stop.plannedEta!) -
          (Date.parse("2025-07-12T18:57:58.909Z") + hoursIn * 3_600_000),
      ),
    ).toBeLessThan(100);
  });

  it("stays on plan when every time is logged as planned", () => {
    const c: Record<number, Checkin> = {};
    snapshot.checkpoints.forEach((cp, i) => {
      if (i <= 4)
        c[i] = {
          arrivedAt: cp.plannedArrival,
          departedAt: cp.plannedDeparture,
        };
    });
    const s = computeRideStatus(
      snapshot,
      c,
      Date.parse(snapshot.checkpoints[4].plannedDeparture!),
      margins,
    );
    expect(s.delaySec).toBe(0);
    expect(s.pace).toBe("on-time");
    expect(s.checkpoints.map((x) => x.arrival)).toEqual(
      snapshot.checkpoints.map((x) => x.plannedArrival),
    );
    expect(s.warning).toBeNull();
    expect(s.moreAffected).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════

describe("computeRideStatus: delay and later times", () => {
  // Checkpoint 2 has a stop, 3 a 35-minute ferry and 8 h of sleep.
  const plain = ride(
    cp("Start", 0, null, "Fri 07:00"),
    cp("A", 50, "Fri 10:00", "Fri 10:00"),
    cp("B", 100, "Fri 13:00", "Fri 13:30"),
    cp("Ferry", 105, "Fri 14:05", "Fri 22:05", {
      kind: "transit",
      sleepSec: 28800,
    }),
    cp("Finish", 150, "Sat 01:05", null),
  );
  const times = (s: ReturnType<typeof run>) =>
    s.checkpoints.map((c) => [c.arrival, c.departure]);

  it("before the start, everything is as planned", () => {
    const s = run(plain, {}, "Fri 06:00");
    expect(s).toMatchObject({
      phase: "not-started",
      latestIdx: null,
      delaySec: null,
      pace: null,
      nextIdx: 0,
      overdue: false,
      warning: null,
      moreAffected: 0,
    });
    expect(times(s)).toEqual(
      plain.checkpoints.map((c) => [c.plannedArrival, c.plannedDeparture]),
    );
    expect(s.checkpoints.map((c) => c.state)).toEqual([
      "next",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
  });

  it("a late start moves everything once its time has passed", () => {
    const s = run(plain, {}, "Fri 07:20");
    expect(s).toMatchObject({
      phase: "not-started",
      delaySec: null,
      pace: null,
      overdue: true,
    });
    expect(s.checkpoints[0].departure).toBe(t("Fri 07:20"));
    expect(s.checkpoints[4].arrival).toBe(t("Sat 01:25"));
  });

  it("shifts later times by the delay; sleep and transit keep their length", () => {
    const s = run(
      plain,
      { 0: left("Fri 07:10"), 1: arrived("Fri 10:18") },
      "Fri 10:20",
    );
    expect(s).toMatchObject({
      phase: "riding",
      latestIdx: 1,
      delaySec: 18 * 60,
      pace: "behind",
      nextIdx: 2,
      overdue: false,
    });
    expect(times(s).slice(1)).toEqual([
      [t("Fri 10:18"), t("Fri 10:18")],
      [t("Fri 13:18"), t("Fri 13:48")],
      [t("Fri 14:23"), t("Fri 22:23")],
      [t("Sat 01:23"), null],
    ]);
    expect(s.checkpoints.map((c) => c.state)).toEqual([
      "logged",
      "logged",
      "next",
      "upcoming",
      "upcoming",
    ]);
    expect(s.checkpoints.map((c) => c.deltaSec)).toEqual([
      600,
      1080,
      null,
      null,
      null,
    ]);
  });

  it("works when ahead", () => {
    const s = run(plain, { 1: arrived("Fri 09:48") }, "Fri 09:50");
    expect(s.delaySec).toBe(-12 * 60);
    expect(s.pace).toBe("ahead");
    expect(s.checkpoints[2].arrival).toBe(t("Fri 12:48"));
  });

  it("a logged departure replaces the arrival as the delay", () => {
    const only = run(plain, { 2: arrived("Fri 13:20") }, "Fri 13:25");
    expect(only.delaySec).toBe(20 * 60);
    // Cut the 30-minute stop to 10: back on plan.
    const both = { arrivedAt: t("Fri 13:20"), departedAt: t("Fri 13:30") };
    const s = run(plain, { 2: both }, "Fri 13:31");
    expect(s.delaySec).toBe(0);
    expect(s.checkpoints[2].deltaSec).toBe(0);
    expect(s.phase).toBe("riding");
    expect(s.checkpoints[3].arrival).toBe(t("Fri 14:05"));
  });

  it("uses the furthest checkpoint logged and marks the gaps before it", () => {
    const s = run(
      plain,
      { 0: left("Fri 07:00"), 2: arrived("Fri 13:40") },
      "Fri 13:41",
    );
    expect(s.latestIdx).toBe(2);
    expect(s.checkpoints[1]).toEqual({
      idx: 1,
      state: "skipped",
      checkin: null,
      arrival: null,
      departure: null,
      deltaSec: null,
      stop: null,
      intermediateStop: null,
    });
    expect(s.delaySec).toBe(40 * 60);
  });

  it("filling in an earlier checkpoint later doesn't move the delay", () => {
    const base = { 2: arrived("Fri 13:40") };
    const filled = { ...base, 1: arrived("Fri 11:30") };
    expect(run(plain, filled, "Fri 13:41").delaySec).toBe(
      run(plain, base, "Fri 13:41").delaySec,
    );
  });

  it("clearing the latest log falls back to the one before", () => {
    const s = run(
      plain,
      { 1: arrived("Fri 10:05"), 2: { arrivedAt: null, departedAt: null } },
      "Fri 10:06",
    );
    expect(s.latestIdx).toBe(1);
    expect(s.delaySec).toBe(300);
  });

  it("on time is within five minutes either way", () => {
    expect(ON_TIME_SEC).toBe(300);
    const pace = (clock: string) =>
      run(plain, { 1: arrived(clock) }, "Fri 10:10").pace;
    expect(pace("Fri 09:54:59")).toBe("ahead");
    expect(pace("Fri 09:55")).toBe("on-time");
    expect(pace("Fri 10:05")).toBe("on-time");
    expect(pace("Fri 10:05:01")).toBe("behind");
  });

  it("is stopped only where a stop is planned", () => {
    expect(run(plain, { 2: arrived("Fri 13:00") }, "Fri 13:01").phase).toBe(
      "stopped",
    );
    expect(run(plain, { 1: arrived("Fri 10:00") }, "Fri 10:01").phase).toBe(
      "riding",
    );
    expect(run(plain, { 2: left("Fri 13:30") }, "Fri 13:31").phase).toBe(
      "riding",
    );
    expect(run(plain, { 0: left("Fri 07:00") }, "Fri 07:01").phase).toBe(
      "riding",
    );
  });

  it("staying past the planned departure doesn't move later times", () => {
    const s = run(plain, { 2: arrived("Fri 13:10") }, "Fri 14:00");
    expect(s.phase).toBe("stopped");
    expect(s.overdue).toBe(false);
    expect(s.checkpoints[2].departure).toBe(t("Fri 13:40"));
    expect(s.checkpoints[3].arrival).toBe(t("Fri 14:15"));
  });

  it("uses now once the next checkpoint's time has passed, keeping the headline", () => {
    // A was 10 min late, so B is due 13:10. It is 13:50 with nothing logged.
    const s = run(plain, { 1: arrived("Fri 10:10") }, "Fri 13:50");
    expect(s.overdue).toBe(true);
    expect(s.delaySec).toBe(600);
    expect(s.pace).toBe("behind");
    expect(times(s).slice(2)).toEqual([
      [t("Fri 13:50"), t("Fri 14:20")],
      [t("Fri 14:55"), t("Fri 22:55")],
      [t("Sat 01:55"), null],
    ]);
  });

  it("is finished once the finish is logged", () => {
    const s = run(
      plain,
      { 1: arrived("Fri 10:00"), 4: arrived("Sat 00:45") },
      "Sun 12:00",
    );
    expect(s).toMatchObject({
      phase: "arrived",
      latestIdx: 4,
      nextIdx: null,
      delaySec: -20 * 60,
      pace: "ahead",
      overdue: false,
      warning: null,
      moreAffected: 0,
    });
  });

  it("follows a plan that makes up time at a checkpoint", () => {
    // 10 minutes taken off at A: planned to leave before arriving.
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 09:50", { adjustmentSec: -600 }),
      cp("B", 100, "Fri 12:50", null),
    );
    const byArrival = run(s, { 1: arrived("Fri 10:00") }, "Fri 10:01");
    expect(byArrival).toMatchObject({ phase: "riding", delaySec: 0 });
    expect(byArrival.checkpoints[2].arrival).toBe(t("Fri 12:50"));
    const byDeparture = run(s, { 1: left("Fri 10:00") }, "Fri 10:01");
    expect(byDeparture.delaySec).toBe(600);
    expect(byDeparture.checkpoints[2].arrival).toBe(t("Fri 13:00"));
  });
});

describe("timeAdvice", () => {
  /** A at 10:00, B at 13:00, C at 16:00 the next day, with minutes of adjustment and sleep. */
  const plan = (b: number, c: number, { sleep = 0, finish = 0 } = {}) => {
    const after = (text: string, min: number) => ({
      plannedDeparture: new Date(ms(text) + min * MIN).toISOString(),
    });
    return ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 10:00"),
      cp("B", 100, "Fri 13:00", null, {
        ...after("Fri 13:00", b + sleep),
        adjustmentSec: b * 60,
        sleepSec: sleep * 60,
      }),
      cp("C", 150, "Sat 16:00", null, {
        ...after("Sat 16:00", c),
        adjustmentSec: c * 60,
      }),
      cp("Finish", 200, "Sat 19:00", null, { adjustmentSec: finish * 60 }),
    );
  };
  const advice = (s: RideSnapshot, c: Record<number, Checkin>, now: string) =>
    timeAdvice(s, run(s, c, now), ms(now));
  /** Riding on from A, logged at `text`. */
  const fromA = (s: RideSnapshot, text: string) =>
    advice(s, { 1: left(text) }, "Fri 10:40");
  const B = (minutes: number) => ({ idx: 2, minutes });
  const C = (minutes: number) => ({ idx: 3, minutes });

  it("lists the adjustment time ahead, in riding order", () => {
    expect(fromA(plan(10, 20), "Fri 10:06")).toEqual({
      behindMin: 6,
      ifLeavingNow: false,
      stops: [B(10), C(20)],
    });
    // Time the plan makes up is not time to cut.
    expect(fromA(plan(-10, 10), "Fri 10:07")?.stops).toEqual([C(10)]);
  });

  it("is only for a rider who is behind by more than counts as on time", () => {
    const s = plan(10, 20);
    expect(fromA(s, "Fri 09:40")).toBeNull();
    expect(fromA(s, "Fri 10:00")).toBeNull();
    expect(fromA(s, "Fri 10:05")).toBeNull();
    // Behind, and shown as 5 min.
    expect(fromA(s, "Fri 10:05:01")?.behindMin).toBe(5);
    expect(advice(s, {}, "Fri 07:20")).toBeNull();
    expect(advice(s, { 4: arrived("Sat 19:30") }, "Sat 19:31")).toBeNull();
  });

  it("counts minutes as they are shown, without seconds", () => {
    const s = plan(10, 20);
    s.checkpoints[1].plannedDeparture = t("Fri 10:00:50");
    // 17 min 20 s.
    expect(fromA(s, "Fri 10:18:10")?.behindMin).toBe(18);
  });

  it("offers what is left of the stop the rider is at, until they leave", () => {
    const s = plan(10, 20);
    const c = { 2: arrived("Fri 13:06") };
    expect(advice(s, c, "Fri 13:06")?.stops).toEqual([B(10), C(20)]);
    expect(advice(s, c, "Fri 13:09")?.stops).toEqual([B(7), C(20)]);
    expect(advice(s, c, "Fri 13:13")?.stops).toEqual([B(3), C(20)]);
    expect(advice(s, c, "Fri 13:16")).toEqual({
      behindMin: 6,
      ifLeavingNow: false,
      stops: [C(20)],
    });
    const gone = {
      2: { arrivedAt: t("Fri 13:06"), departedAt: t("Fri 13:16") },
    };
    expect(advice(s, gone, "Fri 13:17")).toEqual({
      behindMin: 6,
      ifLeavingNow: false,
      stops: [C(20)],
    });
  });

  it("adds the time stayed too long, as if leaving now", () => {
    const s = plan(30, 20);
    const c = { 2: arrived("Fri 13:18") };
    expect(advice(s, c, "Fri 13:48")).toMatchObject({
      behindMin: 18,
      ifLeavingNow: false,
    });
    // Planned to leave at 13:30.
    expect(advice(s, c, "Fri 13:58")).toEqual({
      behindMin: 28,
      ifLeavingNow: true,
      stops: [C(20)],
    });
    // On time or ahead on arrival, the stay alone can put them behind.
    const early = { 2: arrived("Fri 12:50") };
    expect(advice(s, early, "Fri 13:35")).toBeNull();
    expect(advice(s, early, "Fri 13:36")).toMatchObject({
      behindMin: 6,
      ifLeavingNow: true,
    });
  });

  it("never cuts into planned sleep", () => {
    const s = plan(30, 0, { sleep: 480 });
    const c = { 2: arrived("Fri 13:20") };
    expect(advice(s, c, "Fri 14:20")?.stops).toEqual([B(30)]);
    expect(advice(s, c, "Fri 21:30")?.stops).toEqual([B(20)]);
    expect(advice(s, c, "Fri 21:50")).toBeNull();
    // A plan that takes 10 minutes off the sleep has none to cut.
    expect(advice(plan(-10, 0, { sleep: 480 }), c, "Fri 14:20")).toBeNull();
  });

  it("is null with only sleep, a transit leg or the finish's adjustment ahead", () => {
    const s = plan(0, 0, { sleep: 480, finish: 30 });
    s.checkpoints[3].kind = "transit";
    expect(fromA(s, "Fri 10:20")).toBeNull();
  });

  it("is null once the next checkpoint is overdue", () => {
    const s = plan(10, 20);
    const c = { 1: left("Fri 10:20") };
    expect(advice(s, c, "Fri 13:20")).not.toBeNull();
    expect(advice(s, c, "Fri 13:21")).toBeNull();
  });

  it("is null for an old snapshot without the fields", () => {
    const s = plan(10, 20);
    for (const c of s.checkpoints) {
      delete (c as Partial<RideCheckpoint>).adjustmentSec;
      delete (c as Partial<RideCheckpoint>).sleepSec;
    }
    expect(fromA(s, "Fri 10:20")).toBeNull();
    expect(advice(s, { 2: arrived("Fri 13:20") }, "Fri 13:21")).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════════

describe("stopStatusAt", () => {
  const day = daily(hours("06:00", "22:00"));

  it("open, with time to spare", () => {
    expect(status(day, t("Fri 12:00"))).toEqual({
      state: "open",
      nearOpen: false,
      eta: t("Fri 12:00"),
      timezone: CHI,
      spareSec: 10 * 3600,
      closedForSec: null,
      opensInSec: null,
      closesAt: t("Fri 22:00"),
      opensAt: null,
    });
  });

  it("closing soon within the Near close margin", () => {
    expect(status(day, t("Fri 21:52")).state).toBe("open");
    expect(status(day, t("Fri 21:53"))).toMatchObject({
      state: "closing-soon",
      spareSec: 420,
    });
    expect(
      stopStatusAt(day, t("Fri 21:40"), CHI, {
        etaMarginOpen: 15,
        etaMarginClose: 30,
      }).state,
    ).toBe("closing-soon");
  });

  it("near open within the Near open margin, before and after the opening", () => {
    const near = (time: string, etaMarginOpen: number) =>
      stopStatusAt(day, t(time), CHI, { etaMarginOpen, etaMarginClose: 7 });
    expect(near("Fri 05:44", 15).nearOpen).toBe(false);
    expect(near("Fri 05:45", 15)).toMatchObject({
      state: "not-open-yet",
      nearOpen: true,
    });
    expect(near("Fri 06:15:40", 15)).toMatchObject({
      state: "open",
      nearOpen: true,
      opensAt: t("Fri 06:00"),
    });
    expect(near("Fri 06:16", 15)).toMatchObject({
      nearOpen: false,
      opensAt: null,
    });
    expect(near("Fri 05:15", 45).nearOpen).toBe(true);
    expect(near("Fri 05:59", 0).nearOpen).toBe(false);
  });

  it("closed at closing time and three minutes after", () => {
    expect(status(day, t("Fri 22:00"))).toMatchObject({
      state: "closed",
      closedForSec: 0,
    });
    expect(status(day, t("Fri 22:03"))).toEqual({
      state: "closed",
      nearOpen: false,
      eta: t("Fri 22:03"),
      timezone: CHI,
      spareSec: null,
      closedForSec: 180,
      opensInSec: 7 * 3600 + 57 * 60,
      closesAt: t("Fri 22:00"),
      opensAt: t("Sat 06:00"),
    });
  });

  it("not open yet when nearer to opening than to the last closing", () => {
    expect(status(day, t("Sat 05:40"))).toMatchObject({
      state: "not-open-yet",
      opensInSec: 20 * 60,
      closedForSec: 7 * 3600 + 40 * 60,
      closesAt: t("Fri 22:00"),
      opensAt: t("Sat 06:00"),
    });
    expect(status(day, t("Sat 06:00")).state).toBe("open");
  });

  it("Friday-night hours at 1 AM Saturday are Friday's", () => {
    const bar = weekly([
      CLOSED,
      CLOSED,
      CLOSED,
      CLOSED,
      hours("18:00", "02:00"),
      hours("10:00", "12:00"),
      CLOSED,
    ]);
    expect(status(bar, t("Sat 01:00"))).toMatchObject({
      state: "open",
      spareSec: 3600,
      closesAt: t("Sat 02:00"),
    });
    expect(status(bar, t("Sat 02:03"))).toMatchObject({
      state: "closed",
      closedForSec: 180,
      opensAt: t("Sat 10:00"),
    });
    // The same clock time a day earlier has no hours behind it.
    expect(status(bar, t("Fri 01:00")).state).toBe("closed");
  });

  it("closing at 24:00, 0:00 or 23:59 joins on to a midnight opening", () => {
    const thenAllDay = (closes: string) =>
      weekly([H24, H24, H24, H24, hours("06:00", closes), H24, CLOSED]);
    for (const closes of ["24:00", "0:00", "00:00", "23:59"])
      expect(status(thenAllDay(closes), t("Fri 23:55"))).toMatchObject({
        state: "open",
        closesAt: t("Sun 00:00"),
      });
    expect(
      status(daily(hours("06:00", "24:00")), t("Fri 23:55")),
    ).toMatchObject({
      state: "closing-soon",
      closesAt: t("Sat 00:00"),
    });
  });

  it("24 hours has no closing, however it is written", () => {
    for (const entry of [
      H24,
      hours("0:00", "24:00"),
      hours("00:00", "00:00"),
      hours("06:00", "06:00"),
      hours("00:00", "23:59"),
    ])
      for (const clock of ["Fri 00:00", "Fri 05:58", "Fri 06:00", "Fri 23:59"])
        expect(status(daily(entry), t(clock))).toMatchObject({
          state: "open",
          spareSec: null,
          closesAt: null,
        });
  });

  it("24 hours on weekdays does close at the weekend", () => {
    const s = weekly([H24, H24, H24, H24, H24, CLOSED, CLOSED]);
    expect(status(s, t("Mon 03:00"))).toMatchObject({
      state: "open",
      closesAt: t("Sat 00:00"),
      spareSec: (4 * 24 + 21) * 3600,
    });
  });

  it("looks as many days ahead and back as it takes", () => {
    const wednesdays = weekly([
      CLOSED,
      CLOSED,
      hours("10:00", "14:00"),
      CLOSED,
      CLOSED,
      CLOSED,
      CLOSED,
    ]);
    expect(status(wednesdays, t("Wed 15:00"))).toMatchObject({
      state: "closed",
      closedForSec: 3600,
      opensInSec: (6 * 24 + 19) * 3600,
    });
    expect(status(wednesdays, t("Tue 23:00"))).toMatchObject({
      state: "not-open-yet",
      opensInSec: 11 * 3600,
      closedForSec: (5 * 24 + 24 + 9) * 3600,
    });
    // More than 12 hours is just closed.
    expect(status(wednesdays, t("Tue 21:00")).state).toBe("closed");
  });

  it("finds a closing from an overnight run that began days before", () => {
    // Thursday runs 23 hours, to Fri 19:00, past Friday's short morning.
    const s = weekly([
      CLOSED,
      hours("06:00", "09:00"),
      CLOSED,
      hours("20:00", "19:00"),
      hours("08:00", "10:00"),
      CLOSED,
      CLOSED,
    ]);
    expect(status(s, t("Sun 12:00"))).toMatchObject({
      state: "closed",
      closesAt: t("Fri 19:00"),
      closedForSec: 41 * 3600,
    });
    expect(status(s, t("Sat 12:00")).closesAt).toBe(t("Fri 19:00"));
    // From Monday, Friday's own closing is the nearest one looked at first.
    expect(
      stopStatusAt(s, "2026-07-13T17:00:00.000Z", CHI, margins).closesAt,
    ).toBe(t("Fri 19:00"));
  });

  it("never opens", () => {
    for (const s of [
      daily(CLOSED),
      weekly(Array.from({ length: 7 }, () => CLOSED)),
    ])
      expect(status(s, t("Fri 12:00"))).toMatchObject({
        state: "closed",
        closedForSec: null,
        opensInSec: null,
        closesAt: null,
        opensAt: null,
      });
  });

  it("sameHoursEveryDay picks allDays, otherwise the weekday (Monday first)", () => {
    const s = weekly(
      Array.from({ length: 7 }, (_, i) =>
        hours("06:00", `${String(10 + i).padStart(2, "0")}:00`),
      ),
    );
    Object.keys(DAY).forEach((name, i) =>
      expect(status(s, t(`${name} 07:00`)).closesAt).toBe(
        t(`${name} ${10 + i}:00`),
      ),
    );
    expect(
      status(
        { ...s, sameHoursEveryDay: true, allDays: hours("06:00", "20:00") },
        t("Mon 07:00"),
      ).closesAt,
    ).toBe(t("Mon 20:00"));
  });

  it("reads hours in the stop's own time zone", () => {
    // 21:30 in Chicago is 22:30 in Detroit.
    const iso = t("Fri 21:30");
    expect(status(day, iso).state).toBe("open");
    expect(status(day, iso, "America/Detroit")).toMatchObject({
      state: "closed",
      closedForSec: 1800,
      closesAt: t("Fri 22:00", -4),
    });
  });

  it("gets opening and closing right on the days the clocks change", () => {
    // Sun 8 Mar 2026: 2:00 CST becomes 3:00 CDT. Opens 6:00 CDT = 11:00 UTC.
    expect(status(day, "2026-03-08T10:50:00.000Z")).toMatchObject({
      state: "not-open-yet",
      opensInSec: 600,
      opensAt: "2026-03-08T11:00:00.000Z",
      closesAt: "2026-03-08T04:00:00.000Z",
    });
    // Overnight across it: 18:00 CST to 4:00 CDT is nine real hours.
    const bar = daily(hours("18:00", "04:00"));
    expect(status(bar, "2026-03-08T00:00:00.000Z")).toMatchObject({
      state: "open",
      spareSec: 9 * 3600,
    });
    // Sun 1 Nov 2026: 2:00 CDT becomes 1:00 CST. 22:00 CST = 04:00 UTC.
    expect(status(day, "2026-11-02T03:00:00.000Z")).toMatchObject({
      state: "open",
      closesAt: "2026-11-02T04:00:00.000Z",
    });
    // 24 hours stays unbroken through a 25-hour day.
    expect(status(daily(H24), "2026-11-01T06:30:00.000Z").closesAt).toBeNull();
  });

  it("is unknown with no ETA or unreadable hours", () => {
    expect(status(day, null)).toMatchObject({ state: "unknown", eta: null });
    expect(status(daily(hours("", "22:00")), t("Fri 12:00"))).toMatchObject({
      state: "unknown",
      eta: t("Fri 12:00"),
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════

describe("closed stops ahead", () => {
  it("next stop still open, the one after closed by the delay", () => {
    const s = run(night, { 1: arrived("Fri 19:38") }, "Fri 19:39");
    expect(s.delaySec).toBe(18 * 60);
    const [, , greenBay, marinette, escanaba] = s.checkpoints;
    expect(greenBay.stop).toMatchObject({
      state: "closing-soon",
      plannedState: "open",
      spareSec: 420,
      changedByDelay: true,
    });
    expect(marinette.stop).toMatchObject({
      state: "closed",
      plannedState: "open",
      closedForSec: 480,
      changedByDelay: true,
      eta: t("Sat 01:08"),
    });
    expect(escanaba.stop).toMatchObject({
      state: "open",
      changedByDelay: false,
    });
    // Green Bay to Escanaba: 110 mi, 22:35 to 6:40.
    expect(s.warning).toMatchObject({
      kind: "stock-up",
      atStockUpNow: false,
      stockUpAt: { checkpointIdx: 2, where: "checkpoint", name: "Kwik Trip" },
      closed: [{ checkpointIdx: 3, name: "BP" }],
      nextOpen: { checkpointIdx: 4, name: "Shell" },
      distance: 110,
      durationSec: (8 * 60 + 5) * 60,
    });
    // Green Bay is affected too, but the warning names it.
    expect(s.moreAffected).toBe(0);
  });

  it("clearing the log removes the warning", () => {
    expect(run(night, {}, "Fri 06:59").warning).toBeNull();
  });

  it("at the open stop, says to stock up now", () => {
    const s = run(night, { 2: arrived("Fri 22:53") }, "Fri 22:54");
    expect(s.warning).toMatchObject({
      kind: "stock-up",
      atStockUpNow: true,
      stockUpAt: {
        checkpointIdx: 2,
        // Judged on being there now, not on the arrival.
        evaluation: {
          eta: t("Fri 22:54"),
          state: "closing-soon",
          spareSec: 360,
        },
      },
      closed: [{ checkpointIdx: 3 }],
      nextOpen: { checkpointIdx: 4 },
      distance: 110,
    });
  });

  it("stops saying it once the stop the rider is at has closed", () => {
    const s = run(night, { 2: arrived("Fri 22:53") }, "Fri 23:01");
    expect(s.checkpoints[2].stop).toMatchObject({
      state: "closed",
      closedForSec: 60,
    });
    expect(s.warning).toMatchObject({
      kind: "next-closed",
      stockUpAt: null,
      atStockUpNow: false,
      closed: [{ checkpointIdx: 3 }],
      nextOpen: { checkpointIdx: 4 },
      distance: 110,
    });
  });

  it("with no stop planned, an arrival means 'here' for 20 minutes only", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 10:00", at(H24)),
      cp("B", 100, "Fri 13:00", "Fri 13:00", at(hours("06:00", "13:10"))),
      cp("C", 150, "Fri 16:00", "Fri 16:00", at(H24)),
      cp("Finish", 200, "Fri 19:00", null),
    );
    const c = { 1: arrived("Fri 10:20") };
    expect(run(s, c, "Fri 10:40").warning).toMatchObject({
      kind: "stock-up",
      atStockUpNow: true,
      distance: 100,
      durationSec: 6 * 3600,
    });
    const later = run(s, c, "Fri 10:41");
    expect(later.checkpoints[1].stop).toBeNull();
    expect(later.warning).toMatchObject({
      kind: "next-closed",
      stockUpAt: null,
      nextOpen: { checkpointIdx: 3 },
      distance: 100,
    });
    // Leaving is final.
    expect(run(s, { 1: left("Fri 10:20") }, "Fri 10:21").warning?.kind).toBe(
      "next-closed",
    );
  });

  it("while stopped at a planned stop, stays 'here' until a departure", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 10:30", at(H24)),
      cp("B", 100, "Fri 13:30", "Fri 13:30", at(hours("06:00", "13:40"))),
      cp("C", 150, "Fri 16:30", null),
    );
    const w = run(s, { 1: arrived("Fri 10:20") }, "Fri 11:30").warning;
    expect(w).toMatchObject({ atStockUpNow: true, nextOpen: null });
    // Leaving A at 10:30 to the finish at 16:30 on plan.
    expect(w).toMatchObject({ distance: 100, durationSec: 6 * 3600 });
  });

  it("groups several closed in a row, including one already closed on plan", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 19:00", "Fri 19:00"),
      cp("B", 100, "Fri 20:00", "Fri 20:00", at(H24)),
      cp("C", 130, "Fri 21:00", "Fri 21:00", at(CLOSED)),
      cp("D", 160, "Fri 21:50", "Fri 21:50", at(hours("06:00", "22:00"))),
      cp("E", 190, "Fri 23:30", "Fri 23:30", at(hours("06:00", "23:45"))),
      cp("F", 240, "Sat 03:00", "Sat 03:00", at(H24)),
      cp("Finish", 300, "Sat 07:00", null),
    );
    const w = run(s, { 1: arrived("Fri 19:30") }, "Fri 19:31").warning!;
    expect(w.stockUpAt?.checkpointIdx).toBe(2);
    expect(
      w.closed.map((c) => [c.checkpointIdx, c.evaluation.changedByDelay]),
    ).toEqual([
      [3, false],
      [4, true],
      [5, true],
    ]);
    expect(w.nextOpen?.checkpointIdx).toBe(6);
    expect(w.distance).toBe(140);
    expect(w.durationSec).toBe(7 * 3600);
  });

  it("no open stop before the finish", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 19:00", "Fri 19:00", at(H24)),
      cp("B", 100, "Fri 21:50", "Fri 21:50", at(hours("06:00", "22:00"))),
      // The hotel at the finish isn't somewhere to stock up for the ride.
      cp("Finish", 150, "Sat 01:00", null, at(H24)),
    );
    expect(run(s, { 0: left("Fri 07:20") }, "Fri 07:21").warning).toMatchObject(
      {
        kind: "stock-up",
        stockUpAt: { checkpointIdx: 1 },
        closed: [{ checkpointIdx: 2 }],
        nextOpen: null,
        distance: 100,
        durationSec: 6 * 3600,
      },
    );
  });

  it("next stop closed, and none open before it", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 19:00"),
      cp("A", 40, "Fri 21:50", "Fri 21:50", at(hours("06:00", "22:00"))),
      cp("B", 92, "Sat 01:00", "Sat 01:00", at(H24)),
      cp("Finish", 150, "Sat 05:00", null),
    );
    expect(run(s, { 0: left("Fri 19:15") }, "Fri 20:00").warning).toMatchObject(
      {
        kind: "next-closed",
        stockUpAt: null,
        closed: [{ checkpointIdx: 1 }],
        nextOpen: { checkpointIdx: 2 },
        // From the start, the last known point.
        distance: 92,
        durationSec: 6 * 3600,
      },
    );
  });

  it("a closed stop on plan too isn't news", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 20:00", "Fri 20:00", at(H24)),
      cp("B", 100, "Fri 23:00", "Fri 23:00", at(hours("06:00", "22:00"))),
      cp("C", 150, "Sat 02:00", "Sat 02:00", at(CLOSED)),
      cp("Finish", 200, "Sat 05:00", null),
    );
    const r = run(s, { 0: left("Fri 07:30") }, "Fri 07:31");
    expect(r.checkpoints[2].stop).toMatchObject({
      state: "closed",
      plannedState: "closed",
      changedByDelay: false,
    });
    expect(r.warning).toBeNull();
    expect(r.moreAffected).toBe(0);
  });

  it("arriving before opening while ahead: a real wait counts, a short one doesn't", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 22:00"),
      cp("A", 50, "Sat 02:00", "Sat 02:00", at(H24)),
      cp("B", 100, "Sat 06:05", "Sat 06:05", at(hours("06:00", "22:00"))),
      cp("C", 150, "Sat 09:00", "Sat 09:00", at(H24)),
      cp("Finish", 200, "Sat 12:00", null),
    );
    const early = run(s, { 1: left("Sat 01:15") }, "Sat 01:16");
    expect(early.pace).toBe("ahead");
    expect(early.checkpoints[2].stop).toMatchObject({
      state: "not-open-yet",
      opensInSec: 40 * 60,
      changedByDelay: true,
    });
    expect(early.warning).toMatchObject({
      kind: "next-closed",
      closed: [{ checkpointIdx: 2 }],
      nextOpen: { checkpointIdx: 3 },
    });
    // 10 minutes early for the doors: within the Near open margin.
    const slightly = run(s, { 1: left("Sat 01:45") }, "Sat 01:46");
    expect(slightly.checkpoints[2].stop).toMatchObject({
      state: "not-open-yet",
      opensInSec: 600,
      changedByDelay: true,
    });
    expect(slightly.warning).toBeNull();
    expect(slightly.moreAffected).toBe(1);
  });

  it("a short wait is worth it just after closing too", () => {
    // Shut from 5:30 to 6:00 only. Reached at 5:35 it is "closed", nearer to
    // the closing, but opens in 25 minutes.
    const s = ride(
      cp("Start", 0, null, "Fri 22:00"),
      cp("A", 50, "Sat 05:15", "Sat 05:15", at(hours("06:00", "05:30"))),
      cp("Finish", 200, "Sat 12:00", null),
    );
    const c = { 0: left("Fri 22:20") };
    const at30 = computeRideStatus(s, c, ms("Fri 22:21"), {
      etaMarginOpen: 30,
      etaMarginClose: 7,
    });
    expect(at30.checkpoints[1].stop).toMatchObject({
      state: "closed",
      opensInSec: 1500,
    });
    expect(at30.warning).toBeNull();
    expect(run(s, c, "Fri 22:21").warning?.kind).toBe("next-closed");
  });

  it("while overstaying, warns as if leaving now but leaves the listed times", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("B", 100, "Fri 22:35", "Fri 22:55", at(H24)),
      cp("C", 150, "Sat 00:50", "Sat 00:50", at(hours("06:00", "01:30"))),
      cp("Finish", 250, "Sat 06:00", null),
    );
    const c = { 1: arrived("Fri 22:35") };
    expect(run(s, c, "Fri 22:55").warning).toBeNull();
    const r = run(s, c, "Fri 23:50");
    expect(r).toMatchObject({ phase: "stopped", delaySec: 0, overdue: false });
    expect(r.checkpoints[2].arrival).toBe(t("Sat 00:50"));
    expect(r.checkpoints[2].stop).toMatchObject({
      state: "open",
      changedByDelay: false,
    });
    // 1 h 55 min from B: 1:45.
    expect(r.warning).toMatchObject({
      kind: "stock-up",
      atStockUpNow: true,
      assumesLeavingNow: true,
      closed: [
        {
          checkpointIdx: 2,
          evaluation: { eta: t("Sat 01:45"), closedForSec: 900 },
        },
      ],
      nextOpen: null,
    });
    expect(
      run(night, { 1: arrived("Fri 19:38") }, "Fri 19:39").warning
        ?.assumesLeavingNow,
    ).toBe(false);
  });

  it("no longer takes the rider to be at a stop once the next is overdue", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("B", 100, "Fri 22:35", "Fri 22:55", at(H24)),
      cp("C", 150, "Sat 00:50", "Sat 00:50", at(hours("06:00", "00:50"))),
      cp("Finish", 250, "Sat 06:00", null),
    );
    const c = { 1: arrived("Fri 22:35") };
    expect(run(s, c, "Sat 00:50").phase).toBe("stopped");
    const r = run(s, c, "Sat 00:51");
    expect(r).toMatchObject({ phase: "riding", overdue: true, delaySec: 0 });
    expect(r.checkpoints[1].stop).toBeNull();
    expect(r.warning?.atStockUpNow ?? false).toBe(false);
  });

  it("a stop that opens before the rider leaves it isn't a closed one", () => {
    const shop = at(hours("06:00", "23:00"));
    const s = ride(
      cp("Start", 0, null, "Fri 12:00"),
      cp("A", 50, "Fri 20:00", "Fri 20:00", at(H24)),
      cp("Sleep", 100, "Fri 22:50", "Sat 06:42", { ...shop, sleepSec: 28320 }),
      cp("Finish", 150, "Sat 10:00", null),
    );
    const r = run(s, { 0: left("Fri 12:18") }, "Fri 12:19");
    expect(r.checkpoints[2]).toMatchObject({
      departure: t("Sat 07:00"),
      stop: {
        state: "closed",
        plannedState: "open",
        eta: t("Fri 23:08"),
        opensAt: t("Sat 06:00"),
        changedByDelay: false,
      },
    });
    expect(r.warning).toBeNull();
    expect(r.moreAffected).toBe(0);
    // Leaving before it opens is another matter.
    const quick = ride(
      ...s.checkpoints.map((c, i) =>
        i === 2 ? { ...c, plannedDeparture: t("Sat 05:00") } : c,
      ),
    );
    expect(
      run(quick, { 0: left("Fri 12:18") }, "Fri 12:19").warning,
    ).toMatchObject({
      stockUpAt: { checkpointIdx: 1 },
      closed: [{ checkpointIdx: 2 }],
    });
  });

  it("warns about a planned gap once the delay cost the stop before it", () => {
    const s = (gas: { intermediateStop?: RideIntermediateStop } = {}) =>
      ride(
        cp("Start", 0, null, "Fri 07:00"),
        cp("A", 50, "Fri 12:00", "Fri 12:00", at(H24)),
        cp("B", 100, "Fri 21:50", "Fri 21:50", at(hours("06:00", "22:00"))),
        cp("C", 150, "Sat 01:00", "Sat 01:00", { ...at(CLOSED), ...gas }),
        cp("D", 200, "Sat 04:00", "Sat 04:00", at(H24)),
        cp("Finish", 250, "Sat 07:00", null),
      );
    // B was shut by 22:20: C, closed on plan, now matters.
    expect(
      run(s(), { 2: left("Fri 22:20") }, "Fri 22:21").warning,
    ).toMatchObject({
      kind: "next-closed",
      closed: [{ checkpointIdx: 3, evaluation: { changedByDelay: false } }],
      nextOpen: { checkpointIdx: 4 },
      distance: 100,
    });
    // B was open on time.
    expect(run(s(), { 2: left("Fri 21:50") }, "Fri 21:51").warning).toBeNull();
    // An open stop on the road since then ends it, once passed (due 23:20).
    const gas = via("Gas", 110, "Fri 22:50", H24);
    const c = { 2: left("Fri 22:20") };
    expect(run(s(gas), c, "Fri 23:00").warning).toBeNull();
    const passed = run(s(gas), c, "Fri 23:55");
    expect(passed.checkpoints[3].intermediateStop).toBeNull();
    expect(passed.warning).toBeNull();
  });

  it("a long wait on plan is no worse when it becomes closed", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 22:00"),
      cp("A", 50, "Sat 03:00", "Sat 03:00", at(hours("06:00", "22:00"))),
      cp("Finish", 200, "Sat 12:00", null),
    );
    const r = run(s, { 0: left("Fri 20:30") }, "Fri 20:31");
    expect(r.checkpoints[1].stop).toMatchObject({
      state: "closed",
      plannedState: "not-open-yet",
      changedByDelay: false,
    });
    expect(r.warning).toBeNull();
  });

  it("a delay that lands after opening is an improvement", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 22:00"),
      cp("A", 50, "Sat 05:00", "Sat 05:00", at(hours("06:00", "22:00"))),
      cp("Finish", 200, "Sat 12:00", null),
    );
    const r = run(s, { 0: left("Fri 23:30") }, "Fri 23:31");
    expect(r.checkpoints[1].stop).toMatchObject({
      state: "open",
      changedByDelay: false,
    });
  });

  it("counts affected stops beyond the warning, and only warns about the next gap", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 12:00", "Fri 12:00", at(H24)),
      cp("B", 100, "Fri 15:00", "Fri 15:00", at(H24)),
      cp("C", 150, "Fri 17:50", "Fri 17:50", at(hours("06:00", "18:00"))),
      cp("D", 200, "Fri 20:00", "Fri 20:00", at(H24)),
      cp("E", 250, "Fri 22:55", "Fri 22:55", at(hours("06:00", "23:00"))),
      cp("Finish", 300, "Sat 02:00", null),
    );
    // C is two stops past the next: nothing to do about it yet.
    const early = run(s, { 0: left("Fri 07:20") }, "Fri 07:21");
    expect(early.warning).toBeNull();
    expect(early.moreAffected).toBe(2);
    const later = run(s, { 1: left("Fri 12:20") }, "Fri 12:21");
    expect(later.warning?.closed.map((c) => c.checkpointIdx)).toEqual([3]);
    expect(later.moreAffected).toBe(1);
  });

  it("the next stop may be past checkpoints that have none", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 12:00", "Fri 12:00"),
      cp("B", 100, "Fri 15:00", "Fri 15:00"),
      cp("C", 150, "Fri 17:00", "Fri 17:00", at(H24)),
      cp("D", 200, "Fri 19:50", "Fri 19:50", at(hours("06:00", "20:00"))),
      cp("Finish", 300, "Sat 02:00", null),
    );
    expect(run(s, { 0: left("Fri 07:20") }, "Fri 07:21").warning).toMatchObject(
      {
        stockUpAt: { checkpointIdx: 3 },
        closed: [{ checkpointIdx: 4 }],
        nextOpen: null,
      },
    );
  });

  it("when the next stop's time has passed unlogged, later stops are judged from now", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 12:00", "Fri 12:00", at(H24)),
      cp("B", 100, "Fri 15:00", "Fri 15:00", at(hours("06:00", "15:30"))),
      cp("Finish", 200, "Fri 20:00", null),
    );
    const c = { 0: left("Fri 07:00") };
    expect(run(s, c, "Fri 12:00").warning).toBeNull();
    const r = run(s, c, "Fri 12:40");
    expect(r).toMatchObject({ overdue: true, delaySec: 0, pace: "on-time" });
    expect(r.checkpoints[2].stop).toMatchObject({
      state: "closed",
      closedForSec: 600,
    });
    expect(r.warning).toMatchObject({
      kind: "stock-up",
      stockUpAt: { checkpointIdx: 1 },
      closed: [{ checkpointIdx: 2 }],
      nextOpen: null,
    });
  });
});

describe("intermediate stops", () => {
  const base = (between: Partial<RideCheckpoint>) =>
    ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 20:00", "Fri 20:00", at(H24)),
      cp("B", 100, "Fri 22:50", "Fri 22:50", at(hours("06:00", "23:00"))),
      cp("C", 160, "Sat 02:00", "Sat 02:00", { ...at(H24), ...between }),
      cp("Finish", 200, "Sat 05:00", null),
    );
  const late = { 0: left("Fri 07:20") };

  it("an open one inside the gap ends it", () => {
    const w = run(
      base(via("Gas", 120, "Fri 23:50", H24)),
      late,
      "Fri 07:21",
    ).warning;
    expect(w).toMatchObject({
      stockUpAt: { checkpointIdx: 1 },
      nextOpen: { checkpointIdx: 3, where: "intermediate", name: "Gas" },
      distance: 70,
      durationSec: (3 * 60 + 50) * 60,
    });
  });

  it("can itself be the place to stock up, or the closed one", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 10:00", {
        ...via("Farm shop", 30, "Fri 09:00", H24),
        ...at(hours("06:00", "10:10")),
      }),
      cp(
        "B",
        100,
        "Fri 13:00",
        "Fri 13:00",
        via("Kiosk", 80, "Fri 12:00", hours("08:00", "12:05")),
      ),
      cp("Finish", 150, "Fri 16:00", null),
    );
    const w = run(s, late, "Fri 07:21").warning!;
    expect(w.stockUpAt).toMatchObject({
      where: "intermediate",
      name: "Farm shop",
    });
    expect(w.closed.map((c) => [c.checkpointIdx, c.where])).toEqual([
      [1, "checkpoint"],
      [2, "intermediate"],
    ]);
    expect(w).toMatchObject({
      nextOpen: null,
      distance: 120,
      durationSec: 7 * 3600,
    });
  });

  it("one that can't be placed is unknown and never counts as open", () => {
    const r = run(base(via("Somewhere", null, null, H24)), late, "Fri 07:21");
    expect(r.checkpoints[3].intermediateStop).toMatchObject({
      state: "unknown",
      plannedState: "unknown",
      changedByDelay: false,
      eta: null,
    });
    expect(r.warning?.nextOpen).toMatchObject({
      checkpointIdx: 3,
      where: "checkpoint",
    });
  });

  it("drops out once its time has passed, with ten minutes' grace or 15% of the time since the last log", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 10:00", {
        ...via("Farm shop", 30, "Fri 09:00", H24),
        ...at(hours("06:00", "10:10")),
      }),
      cp("Finish", 150, "Fri 16:00", null),
    );
    // Due 9:20. Left at 7:20, so by 9:41 the grace is 21 min 9 s.
    const before = run(s, late, "Fri 09:41");
    expect(before.checkpoints[1].intermediateStop?.eta).toBe(t("Fri 09:41"));
    expect(before.warning?.stockUpAt?.name).toBe("Farm shop");
    const after = run(s, late, "Fri 09:42");
    expect(after.checkpoints[1].intermediateStop).toBeNull();
    expect(after.checkpoints[1].arrival).toBe(t("Fri 10:20"));
    expect(after.warning).toMatchObject({
      kind: "next-closed",
      nextOpen: null,
    });
    // Soon after a log the grace is 10 minutes.
    const short = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", null, via("Kiosk", 5, "Fri 07:20", H24)),
    );
    const leftOnTime = { 0: left("Fri 07:00") };
    const kiosk = (now: string) =>
      run(short, leftOnTime, now).checkpoints[1].intermediateStop;
    expect(kiosk("Fri 07:30")?.eta).toBe(t("Fri 07:30"));
    expect(kiosk("Fri 07:31")).toBeNull();
  });

  it("drops out once the next checkpoint is overdue", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", null, via("Kiosk", 49, "Fri 09:58", H24)),
    );
    const c = { 0: left("Fri 07:00") };
    expect(run(s, c, "Fri 10:00").checkpoints[1].intermediateStop?.state).toBe(
      "open",
    );
    expect(run(s, c, "Fri 10:01").checkpoints[1].intermediateStop).toBeNull();
  });

  it("stays ahead while the rider is still at the checkpoint before it", () => {
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("A", 50, "Fri 10:00", "Fri 10:30"),
      cp(
        "B",
        100,
        "Fri 13:30",
        "Fri 13:30",
        via("Kiosk", 55, "Fri 10:50", H24),
      ),
      cp("Finish", 150, "Fri 16:00", null),
    );
    const r = run(s, { 1: arrived("Fri 10:00") }, "Fri 11:30");
    expect(r.phase).toBe("stopped");
    expect(r.checkpoints[2].intermediateStop).toMatchObject({
      state: "open",
      eta: t("Fri 11:30"),
    });
  });

  it("is judged no earlier than now while the rider is still at the checkpoint", () => {
    // B, open all night, with the next stop on the road shutting at 23:30.
    const s = ride(
      cp("Start", 0, null, "Fri 07:00"),
      cp("B", 100, "Fri 22:35", "Fri 22:55", at(H24)),
      cp("C", 150, "Sat 00:50", "Sat 00:50", {
        ...via("Gas", 110, "Fri 23:15", hours("06:00", "23:30")),
        ...at(hours("06:00", "00:55")),
      }),
      cp("D", 200, "Sat 03:00", "Sat 03:00", at(H24)),
      cp("Finish", 250, "Sat 06:00", null),
    );
    const r = run(s, { 1: arrived("Fri 22:41") }, "Fri 23:50");
    expect(r.checkpoints[2].intermediateStop).toMatchObject({
      state: "closed",
      eta: t("Fri 23:50"),
    });
    expect(r.warning).toMatchObject({
      kind: "stock-up",
      atStockUpNow: true,
      stockUpAt: { checkpointIdx: 1 },
      closed: [
        { checkpointIdx: 2, where: "intermediate" },
        { checkpointIdx: 2, where: "checkpoint" },
      ],
      nextOpen: { checkpointIdx: 3 },
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════

describe("inferCheckinInstant", () => {
  it("picks the date nearest the expected time, across midnight", () => {
    expect(inferCheckinInstant("00:20", CHI, t("Fri 23:50"))).toBe(
      t("Sat 00:20"),
    );
    expect(inferCheckinInstant("23:40", CHI, t("Sat 00:10"))).toBe(
      t("Fri 23:40"),
    );
    expect(inferCheckinInstant("9:05", CHI, t("Fri 08:00"))).toBe(
      t("Fri 09:05"),
    );
    expect(inferCheckinInstant("18:00", CHI, t("Sat 05:00"))).toBe(
      t("Fri 18:00"),
    );
  });

  it("reads the time in the checkpoint's zone", () => {
    // 23:50 in Chicago is already 0:50 on Saturday in Detroit.
    expect(
      inferCheckinInstant("00:55", "America/Detroit", t("Fri 23:50")),
    ).toBe(t("Sat 00:55", -4));
    expect(
      inferCheckinInstant("01:00", "Pacific/Auckland", t("Fri 08:00")),
    ).toBe("2026-07-10T13:00:00.000Z");
  });

  it("is right around the clock changes", () => {
    // Spring: 6:00 on 8 Mar is CDT although midnight was CST.
    expect(inferCheckinInstant("06:00", CHI, "2026-03-08T07:00:00.000Z")).toBe(
      "2026-03-08T11:00:00.000Z",
    );
    // 2:30 doesn't exist that night; it reads as 3:30 CDT.
    expect(inferCheckinInstant("02:30", CHI, "2026-03-08T08:00:00.000Z")).toBe(
      "2026-03-08T08:30:00.000Z",
    );
    // Autumn: 1:30 happens twice on 1 Nov. The nearer one wins.
    expect(inferCheckinInstant("01:30", CHI, "2026-11-01T06:20:00.000Z")).toBe(
      "2026-11-01T06:30:00.000Z",
    );
    expect(inferCheckinInstant("01:30", CHI, "2026-11-01T07:40:00.000Z")).toBe(
      "2026-11-01T07:30:00.000Z",
    );
  });

  it("refuses text that isn't a time", () => {
    expect(() => inferCheckinInstant("", CHI, t("Fri 08:00"))).toThrow(
      RangeError,
    );
    expect(() => inferCheckinInstant("9:75", CHI, t("Fri 08:00"))).toThrow(
      RangeError,
    );
  });
});

describe("checkinProblem", () => {
  const now = ms("Sat 08:00");
  const problem = (
    checkins: Record<number, Checkin>,
    idx: number,
    field: "arrivedAt" | "departedAt",
    value: string,
  ) => checkinProblem(night, checkins, idx, field, t(value), now);
  const logged = {
    1: { arrivedAt: t("Fri 19:38"), departedAt: t("Fri 19:55:40") },
    3: arrived("Sat 01:08"),
  };

  it("accepts a time in order", () => {
    expect(problem(logged, 2, "arrivedAt", "Fri 22:53")).toBeNull();
    expect(problem({}, 0, "departedAt", "Fri 07:00")).toBeNull();
  });

  it("warns about the future", () => {
    expect(problem({}, 5, "arrivedAt", "Sat 08:01")).toBe(
      "This time is in the future.",
    );
    expect(
      checkinProblem(night, {}, 5, "arrivedAt", t("Sat 08:00:30"), now),
    ).toBeNull();
  });

  it("warns about a time before the previous one logged", () => {
    expect(problem(logged, 2, "arrivedAt", "Fri 19:50")).toMatch(
      /^This is before the time logged at Manitowoc \(7:55\sPM\)\.$/,
    );
    // Typed times have no seconds, so the same minute is fine.
    expect(problem(logged, 2, "arrivedAt", "Fri 19:55")).toBeNull();
  });

  it("warns about a time after a later one, with the day when it differs", () => {
    expect(problem(logged, 2, "departedAt", "Sat 01:30")).toMatch(
      /^This is after the time logged at Marinette \(1:08\sAM\)\.$/,
    );
    expect(
      problem({ 1: left("Fri 19:55") }, 2, "arrivedAt", "Thu 22:53"),
    ).toMatch(/Manitowoc \(Fri 7:55\sPM\)/);
  });

  it("warns about leaving before arriving, from either field", () => {
    expect(
      problem({ 2: arrived("Fri 22:53") }, 2, "departedAt", "Fri 22:40"),
    ).toMatch(/^This is before you arrived here \(10:53\sPM\)\.$/);
    expect(
      problem({ 2: left("Fri 22:53") }, 2, "arrivedAt", "Fri 23:10"),
    ).toMatch(/^This is after you left here \(10:53\sPM\)\.$/);
  });

  it("warns about a time it can't read", () => {
    expect(checkinProblem(night, {}, 1, "arrivedAt", "nope", now)).toBe(
      "Enter a valid time.",
    );
  });
});

describe("random rides", () => {
  // Repeatable pseudo-random numbers.
  let seed = 20260710;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const int = (lo: number, hi: number) =>
    lo + Math.floor(rand() * (hi - lo + 1));
  const chance = (p: number) => rand() < p;
  const hhmm = (min: number) =>
    `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  const iso = (at: number) => new Date(at).toISOString();

  const entry = (): DayHoursEntry =>
    chance(0.15)
      ? CLOSED
      : chance(0.15)
        ? H24
        : hours(hhmm(int(0, 287) * 5), hhmm(int(0, 287) * 5));
  const place = (): RideStop =>
    chance(0.5) ? daily(entry()) : weekly(Array.from({ length: 7 }, entry));
  const zone = () => (chance(0.5) ? CHI : "America/Denver");

  // The slow way: read a wall clock at one instant and look the minute up.
  const clocks = new Map(
    [CHI, "America/Denver"].map((tz) => [
      tz,
      new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    ]),
  );
  const WEEK = Object.keys(DAY);
  const mins = (text: string) => {
    const [h, m] = text.split(":").map(Number);
    return h * 60 + m;
  };
  function isOpen(stop: RideStop, at: number, tz: string): boolean {
    const [, name, h, m] = /(\w{3}).*?(\d\d):(\d\d)/.exec(
      clocks.get(tz)!.format(at),
    )!;
    const today = WEEK.indexOf(name);
    const minute = Number(h) * 60 + Number(m);
    const on = (d: number) =>
      stop.sameHoursEveryDay ? stop.allDays : stop.perDay[d];
    const covers = (e: DayHoursEntry, at: number) => {
      if (e.mode === "closed") return false;
      const from = e.mode === "24h" ? 0 : mins(e.opens);
      let to = e.mode === "24h" ? 1440 : mins(e.closes);
      if (to <= from) to += 1440;
      return at >= from && at < to;
    };
    return (
      covers(on(today), minute) || covers(on((today + 6) % 7), minute + 1440)
    );
  }
  function usable(
    stop: RideStop,
    eta: number,
    leave: number,
    tz: string,
  ): boolean {
    for (
      let at = eta;
      at <= eta + margins.etaMarginOpen * MIN || at < leave;
      at += MIN
    )
      if (isOpen(stop, at, tz)) return true;
    return false;
  }

  it("never judges a stop before now, and agrees with a slow check on what is usable", () => {
    const seen = { warnings: 0, leavingNow: 0, here: 0, via: 0, nextOpen: 0 };
    for (let n = 0; n < 4000; n++) {
      let at = ms("Mon 06:00") + int(0, 4000) * MIN;
      const count = int(3, 7);
      const s = ride(
        ...Array.from({ length: count }, (_, i): RideCheckpoint => {
          const from = at;
          if (i) at += int(30, 400) * MIN;
          const arrival = at;
          if (i && chance(0.5))
            at += (chance(0.3) ? int(200, 600) : int(5, 60)) * MIN;
          return {
            ...cp(`P${i}`, i * 50, null, null),
            kind: i ? "ride" : "start",
            plannedArrival: i ? iso(arrival) : null,
            plannedDeparture: i < count - 1 ? iso(at) : null,
            timezone: zone(),
            stop: i && chance(0.8) ? place() : null,
            intermediateStop:
              i && chance(0.5)
                ? {
                    ...place(),
                    courseDistance: i * 50 - 25,
                    plannedEta: iso(
                      from + int(0, (arrival - from) / MIN) * MIN,
                    ),
                    timezone: zone(),
                  }
                : null,
          };
        }),
      );
      const c: Record<number, Checkin> = {};
      let now =
        Date.parse(s.checkpoints[0].plannedDeparture!) + int(-60, 60) * MIN;
      const latest = int(-1, count - 2);
      if (latest >= 0) {
        const planned = s.checkpoints[latest];
        const arrivedAt =
          Date.parse(planned.plannedArrival ?? planned.plannedDeparture!) +
          int(-120, 180) * MIN;
        const departs = latest === 0 || chance(0.4);
        now = arrivedAt + int(0, 40) * MIN;
        c[latest] = {
          arrivedAt: latest ? iso(arrivedAt) : null,
          departedAt: departs ? iso(now) : null,
        };
        now += int(0, chance(0.5) ? 30 : 500) * MIN;
      }

      const r = computeRideStatus(s, c, now, margins);
      const w = r.warning;
      const refs = w
        ? [w.stockUpAt, w.nextOpen, ...w.closed].filter((x) => x != null)
        : [];
      const etas = [
        ...r.checkpoints
          .slice((r.latestIdx ?? -1) + 1)
          .flatMap((x) => [x.arrival, x.stop?.eta, x.intermediateStop?.eta]),
        ...refs.map((x) => x!.evaluation.eta),
      ];
      for (const eta of etas)
        if (eta) expect(Date.parse(eta)).toBeGreaterThanOrEqual(now);
      if (!w) continue;

      seen.warnings++;
      if (w.assumesLeavingNow) seen.leavingNow++;
      if (w.atStockUpNow) seen.here++;
      if (w.nextOpen) seen.nextOpen++;
      for (const ref of refs) {
        const { checkpointIdx: i, where, evaluation } = ref!;
        const point = s.checkpoints[i];
        const eta = Date.parse(evaluation.eta!);
        const via = where === "intermediate";
        if (via) seen.via++;
        const leave = via
          ? eta
          : i === r.latestIdx
            ? Date.parse(r.checkpoints[i].departure!)
            : eta +
              Date.parse(point.plannedDeparture!) -
              Date.parse(point.plannedArrival!);
        const stop = via ? point.intermediateStop! : point.stop!;
        const tz = via ? point.intermediateStop!.timezone : point.timezone;
        expect(
          usable(stop, eta, leave, tz),
          `ride ${n}, checkpoint ${i} ${where}`,
        ).toBe(!w.closed.includes(ref!));
      }
    }
    // The check means little if these never came up.
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(10);
  });
});

describe("a long ride", () => {
  it("stays cheap to recalculate every minute", () => {
    const start = ms("Mon 06:00");
    const big: RideSnapshot = ride(
      ...Array.from({ length: 201 }, (_, i): RideCheckpoint => {
        const iso = new Date(start + i * 90 * MIN).toISOString();
        const eta = new Date(start + (i - 0.5) * 90 * MIN).toISOString();
        return {
          ...cp(`P${i}`, i * 15, null, null),
          kind: i ? "ride" : "start",
          plannedArrival: i ? iso : null,
          plannedDeparture: i < 200 ? iso : null,
          timezone: i % 2 ? CHI : "America/Denver",
          stop: i ? daily(hours("06:00", "22:00")) : null,
          intermediateStop: i
            ? {
                ...weekly(
                  Array.from({ length: 7 }, () => hours("18:00", "02:00")),
                ),
                courseDistance: i * 15 - 7,
                plannedEta: eta,
                timezone: CHI,
              }
            : null,
        };
      }),
    );
    const c = {
      0: {
        arrivedAt: null,
        departedAt: new Date(start + 30 * MIN).toISOString(),
      },
    };
    computeRideStatus(big, c, start + 31 * MIN, margins);
    const RealFormat = Intl.DateTimeFormat;
    let built = 0;
    let formatted = 0;
    const parts = RealFormat.prototype.formatToParts;
    RealFormat.prototype.formatToParts = function (...args) {
      formatted++;
      return parts.apply(this, args);
    };
    Intl.DateTimeFormat = new Proxy(RealFormat, {
      construct(target, args) {
        built++;
        return Reflect.construct(target, args);
      },
    });
    try {
      const s = computeRideStatus(big, c, start + 32 * MIN, margins);
      expect(s.checkpoints).toHaveLength(201);
    } finally {
      Intl.DateTimeFormat = RealFormat;
      RealFormat.prototype.formatToParts = parts;
    }
    // Everything slow is remembered from the first pass.
    expect(built).toBe(0);
    expect(formatted).toBe(0);
  });
});
