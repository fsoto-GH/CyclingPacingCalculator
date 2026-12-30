/**
 * Realtime rides: the copy of a plan's checkpoints, and what the logged times mean
 * for the rest of it.
 *
 * Every later time is the planned one moved by the current delay, so sleep,
 * transit legs and stops keep their planned length. Everything here is pure:
 * the clock is always passed in.
 */
import type {
  CourseDetail,
  CourseForm,
  DayHoursEntry,
  GpxTrackPoint,
  IntermediateRestStopForm,
  RestStopForm,
  SplitDetail,
  SplitForm,
  SplitGpxProfile,
} from "../types";
import type {
  Checkin,
  Checkins,
  CheckpointStatus,
  GapWarning,
  RideCheckpoint,
  RideIntermediateStop,
  RideMargins,
  RidePhase,
  RideSnapshot,
  RideStatus,
  RideStop,
  StopEvaluation,
  StopRef,
} from "../realtime/types";
import { interpolateLatLon } from "./gpxParser";
import { kmPerUnit, locateIntermediateStop } from "./intermediateStop";

/** Within this of the plan counts as on time. */
export const ON_TIME_SEC = 300;

/** How long an arrival means "still here" where the plan has no stop time.
 *  A departure is optional, so after this the rider is taken to have left. */
const PASS_THROUGH_SEC = 1200;

/** Longest time before opening that can count as "not open yet". */
const NOT_OPEN_YET_MAX_SEC = 12 * 3600;

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

// ── Snapshot ────────────────────────────────────────────────────────────────

function copyStop(stop: RestStopForm | IntermediateRestStopForm): RideStop {
  return {
    name: stop.name ?? "",
    address: stop.address ?? "",
    alt: stop.alt ?? "",
    sameHoursEveryDay: stop.sameHoursEveryDay,
    allDays: { ...stop.allDays },
    perDay: (stop.perDay ?? []).map((d) => ({ ...d })),
    ...(stop.hoursCheckedAt ? { hoursCheckedAt: stop.hoursCheckedAt } : {}),
    ...(stop.googlePlaceId ? { googlePlaceId: stop.googlePlaceId } : {}),
    ...(stop.lat != null && stop.lon != null ? { lat: stop.lat, lon: stop.lon } : {}),
  };
}

/** The split end's zone, as the Race Sheet resolves it. */
function splitEndTimezone(
  split: SplitDetail,
  formSplit: SplitForm | undefined,
  courseTz: string,
): string {
  return (
    split.end_timezone ||
    (formSplit?.differentTimezone && formSplit.timezone) ||
    courseTz
  );
}

function checkpointName(
  split: SplitDetail,
  formSplit: SplitForm | undefined,
  segmentName: string | null,
  splitIdx: number,
  splitCount: number,
): string {
  return (
    split.name?.trim() ||
    formSplit?.name?.trim() ||
    // A segment's only split is often left unnamed; the segment says more.
    (splitCount === 1 && segmentName) ||
    `Split ${splitIdx + 1}`
  );
}

/**
 * Copy a plan's checkpoints. `result` must be calculated from this same form.
 * The route is only used to place checkpoints and intermediate stops.
 */
export function buildRideSnapshot(
  form: CourseForm,
  result: CourseDetail,
  gpxProfiles: SplitGpxProfile[][] | null,
  gpxTrack: GpxTrackPoint[] | null,
): RideSnapshot {
  const flat = result.segment_details.flatMap((segment, segIdx) =>
    segment.split_details.map((split, splitIdx) => ({
      segment,
      segIdx,
      split,
      splitIdx,
    })),
  );
  const unitKm = kmPerUnit(form.unitSystem);

  const checkpoints: RideCheckpoint[] = [
    {
      kind: "start",
      segIdx: null,
      splitIdx: null,
      name: "Start",
      segmentName: null,
      distance: 0,
      courseDistance: 0,
      plannedArrival: null,
      plannedDeparture: flat[0]?.split.start_time ?? result.start_time,
      adjustmentSec: 0,
      sleepSec: 0,
      timezone: form.timezone,
      stop: null,
      intermediateStop: null,
      ...(gpxTrack?.[0] ? { lat: gpxTrack[0].lat, lon: gpxTrack[0].lon } : {}),
    },
  ];

  flat.forEach(({ segment, segIdx, split, splitIdx }, i) => {
    const formSegment = form.segments[segIdx];
    const formSplit = formSegment?.splits[splitIdx];
    const transit = !!(segment.nullified || formSegment?.nullified);
    const segmentName =
      segment.name?.trim() || formSegment?.name?.trim() || null;
    const splitCount = segment.split_details.length;
    const timezone = splitEndTimezone(split, formSplit, form.timezone);

    // Transit legs can't have an intermediate stop. A plan can still carry
    // one from before the segment was made transit; no view shows it.
    let intermediateStop: RideIntermediateStop | null = null;
    const via = formSplit?.intermediate_stop;
    if (!transit && via?.enabled) {
      const at = locateIntermediateStop({
        stop: via,
        split,
        // With no route loaded, the plan's own distances still place a stop
        // that has a typed distance.
        profile: gpxProfiles?.[segIdx]?.[splitIdx] ?? {
          startKm: split.start_distance * unitKm,
          endKm: (split.start_distance + split.distance) * unitKm,
        },
        gpxTrack,
        mode: form.mode,
        unitSystem: form.unitSystem,
        fallbackTimezone: timezone,
      });
      intermediateStop = {
        ...copyStop(via),
        courseDistance:
          at.distanceIntoSplit == null
            ? null
            : split.start_distance + at.distanceIntoSplit,
        plannedEta: at.etaIso,
        timezone: at.timezone,
      };
    }

    const endKm = gpxProfiles?.[segIdx]?.[splitIdx]?.endKm;
    const end =
      gpxTrack && endKm != null ? interpolateLatLon(gpxTrack, endKm) : null;

    checkpoints.push({
      kind: transit ? "transit" : "ride",
      segIdx,
      splitIdx,
      name: checkpointName(split, formSplit, segmentName, splitIdx, splitCount),
      segmentName,
      distance: split.distance,
      courseDistance: split.start_distance + split.distance,
      // adjustment_start is the START of a transit leg, so use its end.
      plannedArrival: transit ? split.end_time : split.adjustment_start,
      plannedDeparture: flat[i + 1]?.split.start_time ?? null,
      adjustmentSec: Math.round((split.adjustment_time_hours ?? 0) * 3600),
      sleepSec:
        splitIdx === splitCount - 1
          ? Math.round((segment.sleep_time_hours ?? 0) * 3600)
          : 0,
      timezone,
      stop: formSplit?.rest_stop?.enabled ? copyStop(formSplit.rest_stop) : null,
      intermediateStop,
      ...(end ? { lat: end.lat, lon: end.lon } : {}),
    });
  });

  return {
    schemaVersion: 1,
    unitSystem: form.unitSystem,
    courseTimezone: form.timezone,
    checkpoints,
  };
}

/** The plan has time off the bike here (a stop or sleep). */
export function hasPlannedStop(cp: RideCheckpoint): boolean {
  const arrival = parseMs(cp.plannedArrival);
  const departure = parseMs(cp.plannedDeparture);
  // A second of slack for the calculator's rounding between splits.
  return arrival != null && departure != null && departure - arrival >= 1000;
}

// ── Time zones ──────────────────────────────────────────────────────────────

interface ZoneCache {
  format: Intl.DateTimeFormat;
  /** Offset by UTC day, or null for a day the clocks change. */
  days: Map<number, number | null>;
}

const zones = new Map<string, ZoneCache>();

function zoneCache(tz: string): ZoneCache {
  let zone = zones.get(tz);
  if (!zone) {
    zone = {
      format: new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      }),
      days: new Map(),
    };
    zones.set(tz, zone);
  }
  return zone;
}

function readOffset(zone: ZoneCache, ms: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of zone.format.formatToParts(ms))
    p[type] = Number(value);
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return local - Math.floor(ms / 1000) * 1000;
}

/** Local time minus UTC, in ms. Formatting is slow on a phone, so a day
 *  whose two ends agree is read once. */
function offsetAt(ms: number, tz: string): number {
  const zone = zoneCache(tz);
  const day = Math.floor(ms / DAY_MS);
  let offset = zone.days.get(day);
  if (offset === undefined) {
    const start = readOffset(zone, day * DAY_MS);
    offset = start === readOffset(zone, (day + 1) * DAY_MS) ? start : null;
    zone.days.set(day, offset);
  }
  return offset ?? readOffset(zone, ms);
}

/** Days since 1970-01-01 on the local calendar. */
function localDay(ms: number, tz: string): number {
  return Math.floor((ms + offsetAt(ms, tz)) / DAY_MS);
}

/**
 * Instants when local clocks read `minutes` past midnight on `day`: usually
 * one, two (earliest first) when the hour repeats in autumn. A time skipped
 * in spring gives the instant that many minutes after the change, as phones do.
 */
function localInstants(day: number, minutes: number, tz: string): number[] {
  const wall = day * DAY_MS + minutes * MIN_MS;
  const before = offsetAt(wall - DAY_MS, tz);
  const after = offsetAt(wall + DAY_MS, tz);
  if (before === after) return [wall - before];
  const valid = [before, after]
    .filter((offset) => offsetAt(wall - offset, tz) === offset)
    .map((offset) => wall - offset)
    .sort((a, b) => a - b);
  return valid.length > 0 ? valid : [wall - before];
}

// ── Opening hours ───────────────────────────────────────────────────────────

interface Interval {
  start: number;
  end: number;
}

/** "9:30" → 570; "24:00" → 1440. Null when it isn't a time. */
function clockMinutes(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && minutes <= 1440 ? minutes : null;
}

function entryForDay(stop: RideStop, day: number): DayHoursEntry | undefined {
  // 1970-01-01 was a Thursday, index 3 with Monday first.
  return stop.sameHoursEveryDay
    ? stop.allDays
    : stop.perDay[(((day + 3) % 7) + 7) % 7];
}

/**
 * Real opening periods for the local days `from` to `to`, touching ones
 * merged. Hours that close at or before they open run into the next day, so
 * equal times mean a full 24 hours. Null when a day's hours can't be read.
 */
function openIntervals(
  stop: RideStop,
  from: number,
  to: number,
  tz: string,
): Interval[] | null {
  const merged: Interval[] = [];
  for (let day = from; day <= to; day++) {
    const entry = entryForDay(stop, day);
    if (!entry) return null;
    if (entry.mode === "closed") continue;
    let opens = 0;
    let closes = 1440;
    if (entry.mode === "hours") {
      const o = clockMinutes(entry.opens);
      const c = clockMinutes(entry.closes);
      if (o == null || c == null) return null;
      opens = o;
      closes = c > o ? c : c + 1440;
    }
    const start = localInstants(day, opens, tz)[0];
    const end = localInstants(
      day + Math.floor(closes / 1440),
      closes % 1440,
      tz,
    )[0];
    const last = merged[merged.length - 1];
    // A minute's gap is not a closure: time pickers can't enter 24:00, so
    // "open to midnight" is often saved as 23:59.
    if (last && start - last.end <= MIN_MS)
      last.end = Math.max(last.end, end);
    else if (end > start) merged.push({ start, end });
  }
  return merged;
}

type StopTiming = Omit<StopEvaluation, "plannedState" | "changedByDelay">;

/**
 * Whether a stop is open at `etaIso`, and how far that is from closing or
 * opening. Arriving exactly at closing time is closed.
 */
export function stopStatusAt(
  stop: RideStop,
  etaIso: string | null,
  timezone: string,
  margins: RideMargins,
): StopTiming {
  const base: StopTiming = {
    state: "unknown",
    nearOpen: false,
    eta: etaIso,
    timezone,
    spareSec: null,
    closedForSec: null,
    opensInSec: null,
    closesAt: null,
    opensAt: null,
  };
  const at = parseMs(etaIso);
  if (at == null) return { ...base, eta: null };

  const today = localDay(at, timezone);
  // Nearby days settle nearly every stop; a week each way settles the rest.
  for (const span of [2, 8]) {
    const intervals = openIntervals(
      stop,
      // One more day back: its overnight hours can end inside the span.
      today - span - 1,
      today + span,
      timezone,
    );
    if (!intervals) return base;

    const current = intervals.find((i) => i.start <= at && at < i.end);
    if (current) {
      // Up against the last day built, so it may run on into the next.
      const reachesEdge =
        localDay(current.end + MIN_MS, timezone) > today + span;
      if (reachesEdge) {
        if (span < 8) continue;
        return { ...base, state: "open" }; // Never closes.
      }
      const spareSec = Math.round((current.end - at) / 1000);
      // Whole minutes, as the Race Sheet counts them.
      const nearOpen =
        Math.floor((at - current.start) / MIN_MS) <= margins.etaMarginOpen;
      return {
        ...base,
        state:
          spareSec <= margins.etaMarginClose * 60 ? "closing-soon" : "open",
        nearOpen,
        spareSec,
        closesAt: toIso(current.end),
        opensAt: nearOpen ? toIso(current.start) : null,
      };
    }

    const next = intervals.find((i) => i.start > at);
    const previous = intervals.filter((i) => i.end <= at).pop();
    const settled =
      next && previous && localDay(previous.end, timezone) >= today - span;
    if (!settled && span < 8) continue;

    const closedForSec = previous
      ? Math.round((at - previous.end) / 1000)
      : null;
    const opensInSec = next ? Math.round((next.start - at) / 1000) : null;
    // Nearer to opening than to the last closing means the rider is early;
    // otherwise they are late, even if it opens again within 12 hours.
    const early =
      opensInSec != null &&
      opensInSec <= NOT_OPEN_YET_MAX_SEC &&
      (closedForSec == null || opensInSec <= closedForSec);
    return {
      ...base,
      state: early ? "not-open-yet" : "closed",
      nearOpen: opensInSec != null && opensInSec <= margins.etaMarginOpen * 60,
      closedForSec,
      opensInSec,
      closesAt: previous ? toIso(previous.end) : null,
      opensAt: next ? toIso(next.start) : null,
    };
  }
  return base;
}

const NO_USE = 3;

/**
 * How little use a stop is on arrival: 0 open, 1 closing soon, 2 opens after
 * a short wait, 3 no use.
 *
 * Rule for a stop shut on arrival: it is as good as open when it opens before
 * the rider is due to leave (they are sleeping there, say). A wait no longer
 * than the rider's Near open margin is worth it, so it still counts as a
 * place to buy. Any longer wait is the same as closed.
 */
function severity(
  t: StopTiming,
  departureMs: number | null,
  margins: RideMargins,
): number | null {
  if (t.state === "unknown") return null;
  if (t.state === "open") return 0;
  if (t.state === "closing-soon") return 1;
  const opens = parseMs(t.opensAt);
  if (opens != null && departureMs != null && opens < departureMs) return 0;
  return (t.opensInSec ?? Infinity) <= margins.etaMarginOpen * 60 ? 2 : NO_USE;
}

// ── Closed stops ────────────────────────────────────────────────────────────

/** A stop judged at one arrival, plus the planned times used to measure a gap. */
interface Place {
  ref: StopRef;
  /** The rider can buy something here. Null when the stop can't be timed. */
  usable: boolean | null;
  plannedArrivalMs: number;
  plannedDepartureMs: number;
}

/** Judge a stop on arriving at `arrivalMs` and leaving at `departureMs`. */
function placeAt(
  cp: RideCheckpoint,
  idx: number,
  where: StopRef["where"],
  arrivalMs: number | null,
  departureMs: number | null,
  margins: RideMargins,
): Place | null {
  const via = where === "intermediate" ? cp.intermediateStop : null;
  const stop = via ?? (where === "checkpoint" ? cp.stop : null);
  if (!stop) return null;
  const timezone = via?.timezone ?? cp.timezone;
  const plannedIso = via ? via.plannedEta : cp.plannedArrival;
  const plannedDeparture = via ? null : parseMs(cp.plannedDeparture);

  const planned = stopStatusAt(stop, plannedIso, timezone, margins);
  const now =
    arrivalMs === parseMs(plannedIso)
      ? planned
      : stopStatusAt(
          stop,
          arrivalMs == null ? null : toIso(arrivalMs),
          timezone,
          margins,
        );
  const before = severity(planned, plannedDeparture, margins);
  const after = severity(now, departureMs, margins);
  const plannedArrivalMs = parseMs(plannedIso) ?? 0;
  return {
    ref: {
      checkpointIdx: idx,
      where,
      name: stop.name.trim() || stop.address.trim() || cp.name,
      courseDistance: via?.courseDistance ?? cp.courseDistance,
      evaluation: {
        ...now,
        plannedState: planned.state,
        changedByDelay: before != null && after != null && after > before,
      },
    },
    usable: after == null ? null : after < NO_USE,
    plannedArrivalMs,
    plannedDepartureMs: plannedDeparture ?? plannedArrivalMs,
  };
}

const placeKey = (idx: number, where: StopRef["where"]) => `${idx}-${where}`;
const refKey = (ref: StopRef) => placeKey(ref.checkpointIdx, ref.where);

/**
 * The warning for a run of closed stops, when the place to stock up for it
 * is the stop the rider is at (`here`) or the next one.
 *
 * `ahead` has the stops before the finish in riding order. Stops with no ETA
 * are left out of it: they are never counted as open or as closed. The
 * finish's own stop is left out too, as there is nothing to carry past it.
 * `missed` means the rider couldn't stock up, because of the delay, at the
 * stops just passed.
 */
function findGapWarning(
  here: Place | null,
  ahead: Place[],
  missed: boolean,
  lastKnown: RideCheckpoint,
  finish: RideCheckpoint,
): Omit<GapWarning, "assumesLeavingNow"> | null {
  if (ahead.length === 0) return null;

  const nextIsUsable = !!ahead[0].usable;
  const stockUp = nextIsUsable ? ahead[0] : here?.usable ? here : null;

  const rest = nextIsUsable ? ahead.slice(1) : ahead;
  const openAt = rest.findIndex((p) => p.usable);
  const closed = openAt === -1 ? rest : rest.slice(0, openAt);
  if (closed.length === 0) return null;
  // A gap that was in the plan all along is not news, unless the rider was
  // meant to stock up for it at a stop the delay has already cost them.
  if (
    !closed.some((p) => p.ref.evaluation.changedByDelay) &&
    (stockUp || !missed)
  )
    return null;

  const nextOpen = openAt === -1 ? null : rest[openAt];
  const fromMs =
    stockUp?.plannedDepartureMs ??
    parseMs(lastKnown.plannedDeparture ?? lastKnown.plannedArrival) ??
    0;
  const toMs = nextOpen?.plannedArrivalMs ?? parseMs(finish.plannedArrival) ?? 0;
  const fromDistance = stockUp?.ref.courseDistance ?? lastKnown.courseDistance;
  const toDistance = nextOpen?.ref.courseDistance ?? finish.courseDistance;
  return {
    kind: stockUp ? "stock-up" : "next-closed",
    stockUpAt: stockUp?.ref ?? null,
    atStockUpNow: stockUp != null && stockUp === here,
    closed: closed.map((p) => p.ref),
    nextOpen: nextOpen?.ref ?? null,
    distance: Math.max(0, toDistance - fromDistance),
    // Leaving one to reaching the other. All later times move together, so
    // the planned gap is also the expected one.
    durationSec: Math.max(0, Math.round((toMs - fromMs) / 1000)),
  };
}

// ── Ride status ─────────────────────────────────────────────────────────────

function isLogged(checkin: Checkin | undefined): checkin is Checkin {
  return (
    parseMs(checkin?.arrivedAt) != null || parseMs(checkin?.departedAt) != null
  );
}

/** Logged minus planned, in ms: the departure when logged, else the arrival. */
function deltaMs(cp: RideCheckpoint, checkin: Checkin): number | null {
  const departed = parseMs(checkin.departedAt);
  const plannedDeparture = parseMs(cp.plannedDeparture);
  if (departed != null && plannedDeparture != null)
    return departed - plannedDeparture;
  const arrived = parseMs(checkin.arrivedAt);
  const plannedArrival = parseMs(cp.plannedArrival);
  if (arrived != null && plannedArrival != null) return arrived - plannedArrival;
  return null;
}

function shiftBy(iso: string | null, by: number): number | null {
  const ms = parseMs(iso);
  return ms == null ? null : ms + by;
}

/**
 * Whether the delay closed the stops behind the rider, back to the last one
 * they could use. A stop along a split has no log, so it is timed by the
 * nearest log after it, or by the last one when `viaPassed` says the rider is
 * past the one on the current split.
 */
function missedStockUp(
  cps: RideCheckpoint[],
  checkins: Checkins,
  latestIdx: number,
  viaPassed: boolean,
  margins: RideMargins,
): boolean {
  let by = deltaMs(cps[latestIdx], checkins[latestIdx]) ?? 0;
  for (let i = viaPassed ? latestIdx + 1 : latestIdx; i > 0; i--) {
    const cp = cps[i];
    const checkin = checkins[i];
    if (isLogged(checkin)) by = deltaMs(cp, checkin) ?? by;
    const arrival =
      parseMs(checkin?.arrivedAt) ?? shiftBy(cp.plannedArrival, by);
    const departure =
      parseMs(checkin?.departedAt) ?? shiftBy(cp.plannedDeparture, by);
    const eta = shiftBy(cp.intermediateStop?.plannedEta ?? null, by);
    for (const place of [
      i <= latestIdx
        ? placeAt(cp, i, "checkpoint", arrival, departure, margins)
        : null,
      placeAt(cp, i, "intermediate", eta, null, margins),
    ]) {
      if (place?.usable) return false;
      if (place?.ref.evaluation.changedByDelay) return true;
    }
  }
  return false;
}

/**
 * Where the ride stands at `nowMs`.
 *
 * Stop evaluations: a stop ahead is judged at its ETA, the stop the rider is
 * at is judged at `nowMs` (its `eta` is now), and stops behind get null.
 */
export function computeRideStatus(
  snapshot: RideSnapshot,
  checkins: Checkins,
  nowMs: number,
  margins: RideMargins,
): RideStatus {
  const cps = snapshot.checkpoints;
  const finishIdx = cps.length - 1;

  let latestIdx: number | null = null;
  for (let i = finishIdx; i >= 0; i--) {
    if (isLogged(checkins[i])) {
      latestIdx = i;
      break;
    }
  }
  const latest = latestIdx == null ? null : checkins[latestIdx];
  const latestCp = cps[latestIdx ?? 0];
  const delayMs = latest ? deltaMs(latestCp, latest) : null;
  const delaySec = delayMs == null ? null : Math.round(delayMs / 1000);
  const latestDeparture = shiftBy(latestCp.plannedDeparture, delayMs ?? 0);

  const nextIdx =
    latestIdx == null ? 0 : latestIdx === finishIdx ? null : latestIdx + 1;

  // Later times move by the delay, and by more once the next checkpoint's
  // time has passed: the rider can't get there before now.
  let shiftMs = delayMs ?? 0;
  let overdue = false;
  if (nextIdx != null) {
    const next = cps[nextIdx];
    const planned = parseMs(next.plannedArrival ?? next.plannedDeparture);
    if (planned != null && nowMs > planned + shiftMs) {
      overdue = true;
      shiftMs = nowMs - planned;
    }
  }

  // An arrival with no departure means still there, until the next
  // checkpoint is overdue: departures are optional, so they have likely left.
  const arrivedAt = parseMs(latest?.arrivedAt);
  const departedAt = parseMs(latest?.departedAt);
  const waiting =
    nextIdx != null && !overdue && arrivedAt != null && departedAt == null;

  let phase: RidePhase;
  if (latestIdx == null) phase = "not-started";
  else if (latestIdx === finishIdx) phase = "arrived";
  else if (waiting && hasPlannedStop(latestCp)) phase = "stopped";
  else phase = "riding";

  const isHere =
    phase === "stopped" ||
    (waiting && nowMs - arrivedAt <= PASS_THROUGH_SEC * 1000);
  const here =
    latestIdx != null && isHere
      ? placeAt(
          latestCp,
          latestIdx,
          "checkpoint",
          nowMs,
          latestDeparture,
          margins,
        )
      : null;

  // A stop along the current split can't be logged, so take it as ridden past
  // once it is overdue by more than the estimate could be out, which grows
  // with the time since the last log. It isn't passed while still "here".
  const sinceLogMs = nowMs - Math.max(arrivedAt ?? -Infinity, departedAt ?? -Infinity);
  const graceMs = Math.max(10 * MIN_MS, 0.15 * sinceLogMs);
  const viaEta =
    nextIdx == null
      ? null
      : shiftBy(cps[nextIdx].intermediateStop?.plannedEta ?? null, shiftMs);
  const viaPassed =
    viaEta != null &&
    (overdue || (latest != null && !isHere && viaEta < nowMs - graceMs));

  /** Nothing ahead can be reached before now. */
  const etaBy = (iso: string | null, by: number) => {
    const ms = shiftBy(iso, by);
    return ms == null ? null : Math.max(ms, nowMs);
  };
  /** The stops still to come, in riding order, with later times moved by `by`. */
  const stopsAhead = (by: number): Map<string, Place> => {
    const places = new Map<string, Place>();
    for (let idx = (latestIdx ?? -1) + 1; idx <= finishIdx; idx++) {
      const cp = cps[idx];
      const viaEta = etaBy(cp.intermediateStop?.plannedEta ?? null, by);
      const via =
        idx === nextIdx && viaPassed
          ? null
          : placeAt(cp, idx, "intermediate", viaEta, null, margins);
      if (via) places.set(refKey(via.ref), via);
      const stop = placeAt(
        cp,
        idx,
        "checkpoint",
        etaBy(cp.plannedArrival, by),
        shiftBy(cp.plannedDeparture, by),
        margins,
      );
      if (stop) places.set(refKey(stop.ref), stop);
    }
    return places;
  };

  const ahead = stopsAhead(shiftMs);

  // Staying too long doesn't move the listed times, as they may have left.
  // The warning is about what to do before leaving, so it assumes that's now.
  const assumesLeavingNow =
    phase === "stopped" && latestDeparture != null && nowMs > latestDeparture;
  const warnedAhead = assumesLeavingNow
    ? stopsAhead(shiftMs + nowMs - latestDeparture)
    : ahead;
  const gap = findGapWarning(
    here,
    [...warnedAhead.values()].filter(
      (p) =>
        p.usable != null &&
        refKey(p.ref) !== placeKey(finishIdx, "checkpoint"),
    ),
    latestIdx != null && 
      missedStockUp(cps, checkins, latestIdx, viaPassed, margins),
    latestCp,
    cps[finishIdx],
  );
  const warning: GapWarning | null = gap && { ...gap, assumesLeavingNow };
  const named = new Set(
    warning
      ? [warning.stockUpAt, warning.nextOpen, ...warning.closed].map(
          (ref) => ref && refKey(ref),
        )
      : [],
  );

  const checkpoints = cps.map((cp, idx): CheckpointStatus => {
    if (latestIdx == null || idx > latestIdx) {
      const arrival = etaBy(cp.plannedArrival, shiftMs);
      const departure = shiftBy(cp.plannedDeparture, shiftMs);
      return {
        idx,
        state: idx === nextIdx ? "next" : "upcoming",
        checkin: null,
        arrival: arrival == null ? null : toIso(arrival),
        departure: departure == null ? null : toIso(departure),
        deltaSec: null,
        stop: ahead.get(placeKey(idx, "checkpoint"))?.ref.evaluation ?? null,
        intermediateStop:
          ahead.get(placeKey(idx, "intermediate"))?.ref.evaluation ?? null,
      };
    }
    const logged = isLogged(checkins[idx]) ? checkins[idx] : null;
    const isLatest = idx === latestIdx;
    const arrival = parseMs(logged?.arrivedAt);
    const departure =
      parseMs(logged?.departedAt) ?? (isLatest ? latestDeparture : null);
    const delta = logged ? deltaMs(cp, logged) : null;
    return {
      idx,
      state: logged ? "logged" : "skipped",
      checkin: logged,
      arrival: arrival == null ? null : toIso(arrival),
      departure: departure == null ? null : toIso(departure),
      deltaSec: delta == null ? null : Math.round(delta / 1000),
      stop: isLatest ? (here?.ref.evaluation ?? null) : null,
      intermediateStop: null,
    };
  });

  return {
    phase,
    latestIdx,
    delaySec,
    pace:
      delaySec == null
        ? null
        : Math.abs(delaySec) <= ON_TIME_SEC
          ? "on-time"
          : delaySec > 0
            ? "behind"
            : "ahead",
    nextIdx,
    overdue,
    checkpoints,
    warning,
    moreAffected: [...ahead].filter(
      ([key, p]) => p.ref.evaluation.changedByDelay && !named.has(key),
    ).length,
  };
}

// ── Typed times ─────────────────────────────────────────────────────────────

/**
 * The instant meant by a clock time ("23:40") typed at a checkpoint: the date
 * that puts it nearest `expectedIso`. Throws a RangeError when `hhmm` or
 * `expectedIso` can't be read, so check for an empty field first.
 */
export function inferCheckinInstant(
  hhmm: string,
  timezone: string,
  expectedIso: string,
): string {
  const minutes = clockMinutes(hhmm);
  const expected = parseMs(expectedIso);
  if (minutes == null || expected == null)
    throw new RangeError(`Can't read the time "${hhmm}"`);
  const day = localDay(expected, timezone);
  const candidates = [day - 1, day, day + 1].flatMap((d) =>
    localInstants(d, minutes, timezone),
  );
  return toIso(
    candidates.reduce((best, c) =>
      Math.abs(c - expected) < Math.abs(best - expected) ? c : best,
    ),
  );
}

/** "7:38 PM", with the weekday when it's a different day from `besideMs`. */
function describeTime(ms: number, besideMs: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    ...(localDay(ms, timezone) !== localDay(besideMs, timezone)
      ? { weekday: "short" as const }
      : {}),
  }).format(ms);
}

/** Times are compared by the minute: typed ones have no seconds, while the
 *  "now" buttons store them. */
const isMinuteBefore = (a: number, b: number) =>
  Math.floor(a / MIN_MS) < Math.floor(b / MIN_MS);

/** The rider can't have left before arriving, so this can't be saved. */
export function leftBeforeArriving(checkin: Checkin): boolean {
  const arrived = parseMs(checkin.arrivedAt);
  const departed = parseMs(checkin.departedAt);
  return arrived != null && departed != null && isMinuteBefore(departed, arrived);
}

/**
 * What looks wrong with a time entered at checkpoint `idx`, or null. Only
 * `leftBeforeArriving` stops it from being saved.
 */
export function checkinProblem(
  snapshot: RideSnapshot,
  checkins: Checkins,
  idx: number,
  field: "arrivedAt" | "departedAt",
  valueIso: string,
  nowMs: number,
): string | null {
  const value = parseMs(valueIso);
  if (value == null) return "Enter a valid time.";
  const cps = snapshot.checkpoints;
  // In this checkpoint's zone, like the time being entered.
  const show = (ms: number) =>
    describeTime(ms, value, cps[idx]?.timezone ?? snapshot.courseTimezone);

  const own = checkins[idx];
  const arrived = parseMs(own?.arrivedAt);
  const departed = parseMs(own?.departedAt);
  if (field === "departedAt" && arrived != null && isMinuteBefore(value, arrived))
    return `This is before you arrived here (${show(arrived)}).`;
  if (field === "arrivedAt" && departed != null && isMinuteBefore(departed, value))
    return `This is after you left here (${show(departed)}).`;
  if (isMinuteBefore(nowMs, value)) return "This time is in the future.";

  for (let i = idx - 1; i >= 0; i--) {
    const c = checkins[i];
    const t = parseMs(c?.departedAt) ?? parseMs(c?.arrivedAt);
    if (t == null) continue;
    if (isMinuteBefore(value, t))
      return `This is before the time logged at ${cps[i].name} (${show(t)}).`;
    break;
  }
  for (let i = idx + 1; i < cps.length; i++) {
    const c = checkins[i];
    const t = parseMs(c?.arrivedAt) ?? parseMs(c?.departedAt);
    if (t == null) continue;
    if (isMinuteBefore(t, value))
      return `This is after the time logged at ${cps[i].name} (${show(t)}).`;
    break;
  }
  return null;
}
