/**
 * The plan review behind the assistant's read-only check_plan tool: finds
 * likely problems in the plan as it is now, for the assistant to explain.
 *
 * Privacy: no coordinates, addresses, place ids or links are ever included,
 * and opening hours only for a stop that is closed or near its hours when the
 * rider arrives. `segment` and `split` are 0-based.
 */
import type {
  CourseDetail,
  CourseForm,
  DayHoursEntry,
  GpxTrackPoint,
  SplitGpxProfile,
} from "../types";
import type { RideCheckpoint, RideSnapshot, RideStop } from "../realtime/types";
import { kmPerUnit } from "../calculator/intermediateStop";
import { MIN_MS, parseMs, toIso } from "../calculator/localTime";
import {
  closedAllWeek,
  hoursEntryAt,
  stopEtaInfo,
  stopStatusAt,
  type StopTiming,
} from "../calculator/openingHours";
import {
  buildRideSnapshot,
  NO_USE,
  severity,
} from "../calculator/realtimeRide";
import { ROUTE_TOLERANCE, routeDistances } from "../calculator/routeDistance";
import { interpolateLatLon } from "../calculator/gpxParser";
import { lightAlong, lightAt } from "../calculator/sun";
import { isValidStopHours, toNumber } from "../calculator/validators";
import { fmtDuration, fmtWhen } from "./planContext";
import { MIN_SLEEP_MIN, type ReviewLimits } from "./reviewLimits";

export interface PlanCheckInput {
  form: CourseForm;
  /** Calculated just now from this same form, or null when it can't be. */
  result: CourseDetail | null;
  /** Why it can't be calculated. */
  errors: string[];
  gpxProfiles: SplitGpxProfile[][] | null;
  gpxTrack: GpxTrackPoint[] | null;
  routeLoading: boolean;
  margins: { etaMarginOpen: number; etaMarginClose: number };
  limits: ReviewLimits;
}

export type CheckId =
  | "stop_hours"
  | "distance"
  | "open_stop_gaps"
  | "sleep"
  | "night"
  | "unlikely_values";

export interface Finding {
  level: "warning" | "note";
  /** 0-based. */
  segment?: number;
  /** 0-based. */
  split?: number;
  stop?: string;
  /** The stop is partway along the split, not at its end. */
  intermediate?: true;
  [detail: string]: unknown;
}

export interface CheckResult {
  result: "ok" | "issues" | "skipped";
  reason?: string;
  findings?: Finding[];
  /** Findings left out. */
  more?: number;
}

export interface PlanCheck {
  status: "checked" | "not_calculated" | "route_loading";
  errors?: string[];
  limits: ReviewLimits;
  warnings: number;
  notes: number;
  checks: Partial<Record<CheckId, CheckResult>>;
}

/** Most findings per check. */
const MAX_FINDINGS = 12;
/** Longest result, as JSON. Only a plan full of problems gets near it. */
const MAX_CHARS = 11_500;
/** Longest list inside a finding. */
const MAX_LISTED = 4;
/** Longest list of places one unlikely value was found at. */
const MAX_POSITIONS = 8;
const MAX_ERRORS = 12;
const MAX_NAME = 40;
const MAX_ERROR = 200;

/** A stop this long may have been meant for sleep. */
const LONG_STOP_MIN = 90;
/** Dark stretches further apart than this are different nights. */
const SAME_NIGHT_MS = 6 * 3_600_000;
const LIGHT_SAMPLE_MS = 15 * MIN_MS;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `a > b`, ignoring floating-point dust. */
const over = (a: number, b: number) => a - b > 1e-6;

/** Whole minutes, as durations are shown, so "3h00" is never over 3 hours. */
const wholeMinutes = (ms: number) => Math.round(ms / MIN_MS);

const duration = (ms: number) => fmtDuration(ms / 3_600_000);

/** `key` with the first items, and how many were left out. Nothing when empty. */
function listed(
  key: string,
  items: unknown[],
  max = MAX_LISTED,
): Record<string, unknown> {
  if (items.length === 0) return {};
  return {
    [key]: items.slice(0, max),
    ...(items.length > max ? { [`more_${key}`]: items.length - max } : {}),
  };
}

const skipped = (reason: string): CheckResult => ({
  result: "skipped",
  reason,
});

// ── Stops ───────────────────────────────────────────────────────────────────

interface PlanStop {
  cpIdx: number;
  segment: number;
  split: number;
  intermediate: boolean;
  name: string;
  stop: RideStop;
  timezone: string;
  eta: string | null;
  departureMs: number | null;
  courseDistance: number | null;
  timing: StopTiming;
  hoursSet: boolean;
  /** The rider can buy something here. Null when that isn't known. */
  usable: boolean | null;
}

/** Every stop that is on, in riding order, judged at its planned arrival. */
function planStops(
  snapshot: RideSnapshot,
  margins: PlanCheckInput["margins"],
): PlanStop[] {
  const judge = (
    cp: RideCheckpoint,
    cpIdx: number,
    intermediate: boolean,
  ): PlanStop | null => {
    const via = intermediate ? cp.intermediateStop : null;
    const stop = intermediate ? via : cp.stop;
    if (!stop || cp.segIdx == null || cp.splitIdx == null) return null;
    const timezone = via?.timezone ?? cp.timezone;
    const eta = via ? via.plannedEta : cp.plannedArrival;
    const departureMs = via ? null : parseMs(cp.plannedDeparture);
    const timing = stopStatusAt(stop, eta, timezone, margins);
    const hoursSet =
      !closedAllWeek(stop) &&
      (timing.eta ? timing.state !== "unknown" : isValidStopHours(stop));
    const useless = hoursSet ? severity(timing, departureMs, margins) : null;
    return {
      cpIdx,
      segment: cp.segIdx,
      split: cp.splitIdx,
      intermediate,
      // Not the address when there is no name: addresses are never sent.
      name: clip(stop.name.trim() || "(unnamed)", MAX_NAME),
      stop,
      timezone,
      eta: timing.eta,
      departureMs,
      courseDistance: via ? via.courseDistance : cp.courseDistance,
      timing,
      hoursSet,
      usable: useless == null ? null : useless < NO_USE,
    };
  };
  return snapshot.checkpoints.flatMap((cp, i) =>
    [judge(cp, i, true), judge(cp, i, false)].filter((s) => s != null),
  );
}

const stopPosition = (s: PlanStop) => ({
  segment: s.segment,
  split: s.split,
  stop: s.name,
  ...(s.intermediate ? { intermediate: true as const } : {}),
});

const names = (stops: PlanStop[]) => stops.map((s) => s.name);

/** "06:00-22:00", "24 hours" or "closed that day". */
function hoursText(entry: DayHoursEntry): string {
  if (entry.mode === "24h") return "24 hours";
  if (entry.mode === "closed") return "closed that day";
  return `${entry.opens.padStart(5, "0")}-${entry.closes.padStart(5, "0")}`;
}

function checkStopHours(
  stops: PlanStop[],
  margins: PlanCheckInput["margins"],
): Finding[] {
  const findings: Finding[] = [];
  for (const s of stops) {
    if (!s.hoursSet || s.eta == null) continue;
    const { etaMarginOpen: marginOpen, etaMarginClose: marginClose } = margins;
    const info = stopEtaInfo(
      s.stop,
      s.eta,
      s.timezone,
      marginOpen,
      marginClose,
    );
    if (!info || info.status === "open") continue;

    const { spareSec, closedForSec, opensInSec, opensAt } = s.timing;
    const shut = opensInSec != null || closedForSec != null;
    const opensBeforeLeaving =
      shut && severity(s.timing, s.departureMs, margins) === 0;
    const away: Record<string, unknown> = {};
    if (info.status === "near-close") {
      away.min_before_closing = Math.ceil((spareSec ?? 0) / 60);
    } else if (!shut) {
      away.min_after_opening = Math.floor(
        (Date.parse(s.eta) - (parseMs(opensAt) ?? 0)) / MIN_MS,
      );
    } else {
      if (info.status === "closed" && closedForSec != null)
        away.min_after_closing = Math.floor(closedForSec / 60);
      if (opensInSec != null)
        away.min_before_opening = Math.ceil(opensInSec / 60);
    }

    findings.push({
      level:
        info.status === "closed" && !opensBeforeLeaving ? "warning" : "note",
      ...stopPosition(s),
      state: info.status,
      eta: fmtWhen(s.eta, s.timezone),
      ...away,
      ...(opensBeforeLeaving
        ? {
            opens_before_leaving: true,
            leaves: fmtWhen(toIso(s.departureMs!), s.timezone),
          }
        : {}),
      hours: hoursText(
        hoursEntryAt(s.stop, s.eta, s.timezone, marginOpen, marginClose),
      ),
    });
  }

  const unset = stops.filter((s) => !s.hoursSet);
  if (unset.length > 0)
    findings.push({
      level: "note",
      problem: "hours_not_set",
      ...listed("stops", unset.map(stopPosition)),
    });
  const untimed = stops.filter((s) => s.hoursSet && s.eta == null);
  if (untimed.length > 0)
    findings.push({
      level: "note",
      problem: "no_arrival_time",
      ...listed("stops", untimed.map(stopPosition)),
    });
  return findings;
}

// ── Distance ────────────────────────────────────────────────────────────────

function checkDistance({ form, gpxTrack }: PlanCheckInput): Finding[] | string {
  const { statuses, cumulative, planned, route } = routeDistances(
    form,
    gpxTrack,
  );
  if (route == null) return "No route is loaded.";
  if (
    form.segments.some((g) => g.splits.some((s) => isNaN(toNumber(s.distance))))
  )
    return "Some distances are missing or can't be read.";

  const unit = form.unitSystem === "imperial" ? "mi" : "km";
  const level = (off: number) =>
    over(Math.abs(off), route * 0.01) ? "warning" : "note";
  const totals = { planned: round2(planned), route, unit };
  const findings: Finding[] = [];

  const segment = statuses.findIndex((s) => s.includes("over"));
  if (segment >= 0) {
    const split = statuses[segment].indexOf("over");
    // The total can be fine when a marker partway is out of order.
    const total = planned > route + ROUTE_TOLERANCE;
    const end = total ? planned : cumulative[segment][split];
    findings.push({
      level: level(end - route),
      problem: total ? "plan_longer_than_route" : "split_ends_past_route",
      // The first split that ends past the route.
      segment,
      split,
      split_ends_at: round2(cumulative[segment][split]),
      over_by: round2(end - route),
      ...totals,
    });
  }
  if (planned < route - ROUTE_TOLERANCE)
    findings.push({
      level: level(planned - route),
      problem: "plan_shorter_than_route",
      short_by: round2(route - planned),
      ...totals,
    });
  return findings;
}

// ── Time between open stops ─────────────────────────────────────────────────

function checkOpenStopGaps(
  snapshot: RideSnapshot,
  stops: PlanStop[],
  limits: ReviewLimits,
): Finding[] {
  const cps = snapshot.checkpoints;
  const finishIdx = cps.length - 1;
  const unit = snapshot.unitSystem === "imperial" ? "mi" : "km";
  const findings: Finding[] = [];

  let from = {
    ms: parseMs(cps[0].plannedDeparture) ?? 0,
    distance: 0,
    place: {
      at: "start",
      leaves: fmtWhen(cps[0].plannedDeparture, cps[0].timezone),
    } as Record<string, unknown>,
  };
  let sleepMs = 0;
  let transitMs = 0;
  let passed: PlanStop[] = [];

  const endGap = (
    toMs: number,
    toDistance: number,
    to: Record<string, unknown>,
  ) => {
    const gapMs = toMs - from.ms - sleepMs;
    const min = wholeMinutes(gapMs);
    if (min > limits.gapNoteHours * 60)
      findings.push({
        level: min > limits.gapWarnHours * 60 ? "warning" : "note",
        ...(stops.length === 0 ? { no_stops_planned: true } : {}),
        duration: duration(gapMs),
        distance: round2(toDistance - from.distance),
        unit,
        from: from.place,
        to,
        ...(sleepMs > 0 ? { sleep_not_counted: duration(sleepMs) } : {}),
        ...(transitMs > 0 ? { transit_included: duration(transitMs) } : {}),
        ...listed(
          "closed_stops",
          names(passed.filter((s) => s.usable === false)),
        ),
        ...listed("hours_not_set", names(passed.filter((s) => !s.hoursSet))),
        ...listed(
          "no_arrival_time",
          names(passed.filter((s) => s.hoursSet && s.eta == null)),
        ),
      });
  };

  for (let i = 1; i <= finishIdx; i++) {
    const cp = cps[i];
    const arrival = parseMs(cp.plannedArrival) ?? 0;
    if (cp.kind === "transit")
      transitMs += arrival - (parseMs(cps[i - 1].plannedDeparture) ?? arrival);

    let usedHere = false;
    for (const s of stops.filter((x) => x.cpIdx === i)) {
      // The finish itself ends the last gap, open or not.
      if (i === finishIdx && !s.intermediate) continue;
      if (!s.usable) {
        passed.push(s);
        continue;
      }
      const reached = parseMs(s.eta) ?? arrival;
      const distance = s.courseDistance ?? cp.courseDistance;
      endGap(reached, distance, {
        ...stopPosition(s),
        arrives: fmtWhen(s.eta, s.timezone),
      });
      const leaves = s.departureMs ?? reached;
      from = {
        ms: leaves,
        distance,
        place: {
          ...stopPosition(s),
          leaves: fmtWhen(toIso(leaves), s.timezone),
        },
      };
      sleepMs = 0;
      transitMs = 0;
      passed = [];
      usedHere = !s.intermediate;
    }
    if (i === finishIdx)
      endGap(arrival, cp.courseDistance, {
        at: "finish",
        arrives: fmtWhen(cp.plannedArrival, cp.timezone),
      });
    // Sleep at an open stop is before leaving it, so outside the gap.
    else if (!usedHere) sleepMs += cp.sleepSec * 1000;
  }
  return findings;
}

// ── Sleep ───────────────────────────────────────────────────────────────────

function checkSleep(
  { form, result, limits }: PlanCheckInput,
  snapshot: RideSnapshot,
): Finding[] {
  const cps = snapshot.checkpoints;
  const finishIdx = cps.length - 1;
  const stretches: { ms: number; finding: Finding }[] = [];

  let fromMs = parseMs(cps[0].plannedDeparture) ?? 0;
  let from: Record<string, unknown> = {
    at: "start",
    when: fmtWhen(cps[0].plannedDeparture, cps[0].timezone),
  };
  let naps: unknown[] = [];
  let transit: unknown[] = [];
  let longStops: unknown[] = [];

  for (let i = 1; i <= finishIdx; i++) {
    const cp = cps[i];
    const segment = cp.segIdx!;
    const split = cp.splitIdx!;
    const arrival = parseMs(cp.plannedArrival) ?? 0;
    const departure = parseMs(cp.plannedDeparture);

    if (cp.kind === "transit")
      transit.push({
        segment,
        duration: duration(
          arrival - (parseMs(cps[i - 1].plannedDeparture) ?? arrival),
        ),
      });

    const isFinish = i === finishIdx || departure == null;
    if (!isFinish && cp.kind === "ride") {
      // Down time from the ratio is spread along the split. Only typed down
      // time is a stop at its end.
      const typed = form.segments[segment]?.splits[split]?.down_time.trim();
      const downHours = typed
        ? (result?.segment_details[segment]?.split_details[split]
            ?.down_time_hours ?? 0)
        : 0;
      const stoppedMs = downHours * 3_600_000 + cp.adjustmentSec * 1000;
      if (wholeMinutes(stoppedMs) >= LONG_STOP_MIN)
        longStops.push({
          segment,
          split,
          duration: duration(stoppedMs),
        });
    }

    const sleeps = !isFinish && cp.sleepSec >= MIN_SLEEP_MIN * 60;
    if (!isFinish && !sleeps) {
      if (cp.sleepSec > 0)
        naps.push({ segment, min: Math.round(cp.sleepSec / 60) });
      continue;
    }

    const toMs = isFinish ? arrival : departure - cp.sleepSec * 1000;
    if (wholeMinutes(toMs - fromMs) > limits.noSleepHours * 60)
      stretches.push({
        ms: toMs - fromMs,
        finding: {
          level: "warning",
          without_sleep: duration(toMs - fromMs),
          from,
          to: {
            ...(isFinish ? { at: "finish" } : { at: "sleep", segment }),
            when: fmtWhen(toIso(toMs), cp.timezone),
          },
          ...listed("naps", naps),
          ...listed("transit", transit),
          ...listed("long_stops", longStops),
        },
      });
    if (isFinish) break;
    fromMs = departure;
    from = {
      at: "sleep",
      segment,
      when: fmtWhen(cp.plannedDeparture, cp.timezone),
    };
    naps = [];
    transit = [];
    longStops = [];
  }
  return stretches.sort((a, b) => b.ms - a.ms).map((s) => s.finding);
}

// ── Night ───────────────────────────────────────────────────────────────────

interface DarkEnd {
  ms: number;
  km: number;
  cp: RideCheckpoint;
}

function checkNight(
  { form, gpxTrack }: PlanCheckInput,
  result: CourseDetail,
  snapshot: RideSnapshot,
): Finding[] | string {
  if (!gpxTrack?.length)
    return "No route is loaded, so sun times aren't known.";
  const unitKm = kmPerUnit(form.unitSystem);

  /** The sun comes up between two dark stretches, so they are two nights. */
  const dayBetween = (a: DarkEnd, b: DarkEnd) => {
    const at = interpolateLatLon(gpxTrack, a.km);
    if (!at) return false;
    for (let ms = a.ms + LIGHT_SAMPLE_MS; ms < b.ms; ms += LIGHT_SAMPLE_MS)
      if (lightAt(ms, at.lat, at.lon) === "day") return true;
    return false;
  };

  const nights: { start: DarkEnd; end: DarkEnd; darkMs: number }[] = [];
  for (const cp of snapshot.checkpoints) {
    if (cp.kind !== "ride") continue;
    const split =
      result.segment_details[cp.segIdx!].split_details[cp.splitIdx!];
    const runs = lightAlong(
      gpxTrack,
      split.start_distance * unitKm,
      (split.start_distance + split.distance) * unitKm,
      Date.parse(split.start_time),
      Date.parse(split.adjustment_start),
    );
    for (const run of runs) {
      if (run.light !== "dark") continue;
      const start = { ms: run.startMs, km: run.startKm, cp };
      const end = { ms: run.endMs, km: run.endKm, cp };
      const last = nights[nights.length - 1];
      if (
        last &&
        start.ms - last.end.ms < SAME_NIGHT_MS &&
        !dayBetween(last.end, start)
      ) {
        last.end = end;
        last.darkMs += end.ms - start.ms;
      } else {
        nights.push({ start, end, darkMs: end.ms - start.ms });
      }
    }
  }

  const place = ({ ms, km, cp }: DarkEnd) => ({
    segment: cp.segIdx,
    split: cp.splitIdx,
    distance: Math.round((km / unitKm) * 10) / 10,
    when: fmtWhen(toIso(ms), cp.timezone),
  });
  return nights
    .filter((n) => wholeMinutes(n.darkMs) > 0)
    .map((n) => ({
      level: "note",
      riding_in_dark: duration(n.darkMs),
      unit: form.unitSystem === "imperial" ? "mi" : "km",
      from: place(n.start),
      to: place(n.end),
    }));
}

// ── Unlikely values ─────────────────────────────────────────────────────────

/** A value, and where it is. No segment: the course settings. */
interface Hit {
  segment?: number;
  split?: number;
  value: number;
}

/** One finding for all the places that break the same rule. */
function unlikely(
  problem: string,
  hits: Hit[],
  details: Record<string, unknown>,
): Finding[] {
  if (hits.length === 0) return [];
  const position = ({ segment, split }: Hit) => ({
    ...(segment == null ? { course: true } : { segment }),
    ...(split == null ? {} : { split }),
  });
  const base = { level: "warning" as const, problem, ...details };
  const value = round2(hits[0].value);
  if (hits.length === 1) return [{ ...base, ...position(hits[0]), value }];
  if (hits.every((h) => round2(h.value) === value))
    return [
      { ...base, value, ...listed("at", hits.map(position), MAX_POSITIONS) },
    ];
  const at = hits.map((h) => ({ ...position(h), value: round2(h.value) }));
  return [{ ...base, ...listed("at", at, MAX_POSITIONS) }];
}

function checkUnlikelyValues({ form, result }: PlanCheckInput): Finding[] {
  const imperial = form.unitSystem === "imperial";
  const unitKm = kmPerUnit(form.unitSystem);
  const distanceUnit = imperial ? "mi" : "km";
  const speedUnit = imperial ? "mph" : "km/h";

  const speeds: Hit[] = [];
  const downTimes: Hit[] = [];
  const adjustments: Hit[] = [];
  const cutsMoving: Hit[] = [];
  const ratios: Hit[] = [{ value: toNumber(form.down_time_ratio) }];
  const deltas: Hit[] = [{ value: toNumber(form.split_delta) }];
  const sleeps: Hit[] = [];
  const lengths: Hit[] = [];
  const transits: Hit[] = [];
  if (!result) speeds.push({ value: toNumber(form.init_moving_speed) });

  let marker = 0;
  form.segments.forEach((seg, segment) => {
    sleeps.push({ segment, value: toNumber(seg.sleep_time) });
    if (seg.nullified) {
      transits.push({ segment, value: toNumber(seg.fixed_elapsed_time) });
    } else {
      ratios.push({ segment, value: toNumber(seg.down_time_ratio) });
      deltas.push({ segment, value: toNumber(seg.split_delta) });
      if (!result) speeds.push({ segment, value: toNumber(seg.moving_speed) });
    }

    seg.splits.forEach((sp, split) => {
      const typed = toNumber(sp.distance);
      const length = form.mode === "target_distance" ? typed - marker : typed;
      marker = typed;
      if (seg.nullified) return;

      const at = { segment, split };
      const det = result?.segment_details[segment]?.split_details[split];
      const adjustment = toNumber(sp.adjustment_time);
      lengths.push({ ...at, value: length });
      adjustments.push({ ...at, value: adjustment });
      if (det) {
        speeds.push({ ...at, value: det.moving_speed });
        downTimes.push({ ...at, value: det.down_time_hours * 60 });
        if (over(0, det.down_time_hours * 60 + adjustment))
          cutsMoving.push({ ...at, value: adjustment });
      } else {
        speeds.push({ ...at, value: toNumber(sp.moving_speed) });
        // A segment's last split has no down time unless this is on.
        if (split < seg.splits.length - 1 || seg.include_end_down_time)
          downTimes.push({ ...at, value: toNumber(sp.down_time) });
      }
    });
  });

  // An empty or unreadable value is NaN, which no rule matches.
  const where = (hits: Hit[], test: (value: number) => boolean) =>
    hits.filter((h) => test(h.value));
  const limit = (inKm: number, unit: string) => ({
    limit: round2(inKm / unitKm),
    unit,
  });
  const min = { unit: "min" };

  return [
    ...unlikely(
      "speed_too_high",
      where(speeds, (v) => over(v * unitKm, 45)),
      limit(45, speedUnit),
    ),
    ...unlikely(
      "speed_too_low",
      where(speeds, (v) => over(8, v * unitKm)),
      limit(8, speedUnit),
    ),
    ...unlikely(
      "long_down_time",
      where(downTimes, (v) => over(v, 180)),
      {
        limit: 180,
        ...min,
      },
    ),
    ...unlikely(
      "large_adjustment",
      where(adjustments, (v) => over(Math.abs(v), 180)),
      { limit: 180, ...min },
    ),
    ...unlikely("adjustment_cuts_moving_time", cutsMoving, min),
    ...unlikely(
      "high_down_time_ratio",
      where(ratios, (v) => over(v, 0.5)),
      {
        limit: 0.5,
      },
    ),
    ...unlikely(
      "large_speed_delta",
      where(deltas, (v) => over(Math.abs(v) * unitKm, 5)),
      limit(5, speedUnit),
    ),
    ...unlikely(
      "long_sleep",
      where(sleeps, (v) => over(v, 720)),
      {
        limit: 720,
        ...min,
      },
    ),
    ...unlikely(
      "very_short_sleep",
      where(sleeps, (v) => v > 0 && v < 15),
      {
        ...min,
        hint: "hours typed as minutes?",
      },
    ),
    ...unlikely(
      "long_split",
      where(lengths, (v) => over(v * unitKm, 240)),
      limit(240, distanceUnit),
    ),
    ...unlikely(
      "long_transit",
      where(transits, (v) => over(v, 2880)),
      {
        limit: 2880,
        ...min,
      },
    ),
  ];
}

// ── All checks ──────────────────────────────────────────────────────────────

/** Drop findings, the last of the longest check first, until the result fits. */
function fit(out: PlanCheck): PlanCheck {
  const size = (value: unknown) => JSON.stringify(value).length;
  while (size(out) > MAX_CHARS) {
    const longest = Object.values(out.checks)
      .filter((c) => (c.findings?.length ?? 0) > 1)
      .sort((a, b) => size(b) - size(a))[0];
    if (!longest) break;
    longest.findings!.pop();
    longest.more = (longest.more ?? 0) + 1;
  }
  return out;
}

export function buildPlanCheck(input: PlanCheckInput): PlanCheck {
  const { form, result, errors, gpxProfiles, gpxTrack, margins, limits } =
    input;
  const out: PlanCheck = {
    status: "checked",
    limits,
    warnings: 0,
    notes: 0,
    checks: {},
  };
  if (input.routeLoading) return { ...out, status: "route_loading" };

  /** Findings, or why the check was skipped. */
  const add = (id: CheckId, found: Finding[] | string) => {
    if (typeof found === "string") {
      out.checks[id] = skipped(found);
      return;
    }
    const warnings = found.filter((f) => f.level === "warning");
    const notes = found.filter((f) => f.level === "note");
    out.warnings += warnings.length;
    out.notes += notes.length;
    out.checks[id] =
      found.length === 0
        ? { result: "ok" }
        : {
            result: "issues",
            findings: [...warnings, ...notes].slice(0, MAX_FINDINGS),
            ...(found.length > MAX_FINDINGS
              ? { more: found.length - MAX_FINDINGS }
              : {}),
          };
  };

  if (!result) {
    out.status = "not_calculated";
    out.errors = errors.slice(0, MAX_ERRORS).map((e) => clip(e, MAX_ERROR));
    if (errors.length > MAX_ERRORS)
      out.errors.push(`${errors.length - MAX_ERRORS} more`);
    const reason = "The plan can't be calculated yet.";
    add("stop_hours", reason);
    add("distance", checkDistance(input));
    add("open_stop_gaps", reason);
    add("sleep", reason);
    add("night", reason);
    add("unlikely_values", checkUnlikelyValues(input));
    out.checks.unlikely_values!.reason =
      "Only typed values were checked: the plan can't be calculated yet.";
    return fit(out);
  }

  const snapshot = buildRideSnapshot(form, result, gpxProfiles, gpxTrack);
  const stops = planStops(snapshot, margins);
  add("stop_hours", checkStopHours(stops, margins));
  add("distance", checkDistance(input));
  add("open_stop_gaps", checkOpenStopGaps(snapshot, stops, limits));
  add("sleep", checkSleep(input, snapshot));
  add("night", checkNight(input, result, snapshot));
  add("unlikely_values", checkUnlikelyValues(input));
  return fit(out);
}
