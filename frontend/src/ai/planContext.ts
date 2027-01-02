/**
 * The compact plan summary the assistant's get_plan tool returns.
 *
 * Only what planning advice needs: course/segment/split values as the form
 * holds them (strings; "" = inherit), plus the calculated ETAs and down time
 * from the last CourseDetail. No coordinates, GPX data, stop hours, nutrition
 * or sub-split detail. Indexes `i` are 0-based.
 */
import type { PlanRideState } from "../realtime/usePlanRide";
import type {
  CourseDetail,
  CourseForm,
  SegmentDetail,
  SegmentForm,
  SplitDetail,
  SplitForm,
  UnitSystem,
} from "../types";
import type { QuickSetupPrefs } from "../calculator/quickSetupPrefs";

/** Rider settings that affect planning advice (filled from useAppSettings). */
export interface AssistantSettings {
  units: UnitSystem;
  /** Minutes: an ETA this close after opening counts as "near open". */
  etaMarginOpen: number;
  /** Minutes: an ETA this close before closing counts as "near close". */
  etaMarginClose: number;
  quickSetup?: QuickSetupPrefs;
  stopTypes?: string[];
  stopRadiusM?: number;
  signedIn: boolean;
  enableServerFunctions: boolean;
  enableGooglePlaces: boolean;
  gpxLoaded: boolean;
  /** The Realtime tab is on for this account. */
  enableRealtime: boolean;
  /**
   * Whether the open plan has a Realtime ride. Left out when Realtime is off.
   * Its logged times are never sent.
   */
  planRide?: PlanRideState;
}

/** Longest notes text sent per split. */
const NOTES_MAX = 120;

/** "Fri Jul 11 09:40 CDT" in the given zone (24h), always labelled with the zone. */
export function fmtWhen(
  iso: string | null | undefined,
  tz: string,
): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz || undefined,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    }).formatToParts(d);
    const p = (t: Intl.DateTimeFormatPartTypes) =>
      parts.find((x) => x.type === t)?.value ?? "";
    return `${p("weekday")} ${p("month")} ${p("day")} ${p("hour")}:${p("minute")} ${p("timeZoneName")}`;
  } catch {
    return d.toISOString().slice(0, 16) + " UTC";
  }
}

/** Decimal hours → "12h05". */
export function fmtDuration(hours: number | null | undefined): string | null {
  if (hours == null || !Number.isFinite(hours)) return null;
  const sign = hours < 0 ? "-" : "";
  const totalMin = Math.round(Math.abs(hours) * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${sign}${h}h${String(m).padStart(2, "0")}`;
}

const minutes = (hours: number | null | undefined): number | null =>
  hours == null || !Number.isFinite(hours)
    ? null
    : Math.round(hours * 60 * 10) / 10;

const round1 = (n: number | null | undefined): number | null =>
  n == null || !Number.isFinite(n) ? null : Math.round(n * 10) / 10;

function restStopLabel(split: SplitForm): string | null {
  const rs = split.rest_stop;
  const name = rs?.name?.trim();
  if (!name && !rs?.enabled) return null;
  return `${name || "(unnamed)"} (${rs.enabled ? "enabled" : "disabled"})`;
}

function notesText(split: SplitForm): string | undefined {
  const n = split.notes?.trim();
  if (!n) return undefined;
  return n.length > NOTES_MAX ? `${n.slice(0, NOTES_MAX)}…` : n;
}

/** A segment starts in its first split's zone and ends in its last split's. */
function segStartTz(det: SegmentDetail, tz: string): string {
  return det.split_details[0]?.start_timezone || tz;
}
function segEndTz(det: SegmentDetail, tz: string): string {
  return det.split_details[det.split_details.length - 1]?.end_timezone || tz;
}

function splitContext(
  split: SplitForm,
  i: number,
  det: SplitDetail | undefined,
  tz: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    i,
    name: split.name?.trim() || "",
    distance: split.distance,
    down_time: split.down_time,
    adjustment_time: split.adjustment_time,
    moving_speed: split.moving_speed,
    rest_stop: restStopLabel(split),
  };
  const notes = notesText(split);
  if (notes) out.notes = notes;
  if (det) {
    const endTz = det.end_timezone || tz;
    out.arrive = fmtWhen(det.adjustment_start || det.end_time, endTz);
    out.speed_used = round1(det.moving_speed);
    out.moving_min = minutes(det.moving_time_hours);
    out.down_used_min = minutes(det.down_time_hours);
    out.adjustment_used_min = minutes(det.adjustment_time_hours) ?? 0;
  }
  return out;
}

function segmentContext(
  seg: SegmentForm,
  i: number,
  det: SegmentDetail | undefined,
  tz: string,
): Record<string, unknown> {
  const name = seg.name?.trim() || "";
  if (seg.nullified) {
    const s = seg.splits[0];
    return {
      i,
      name,
      transit: true,
      fixed_elapsed_time: seg.fixed_elapsed_time,
      sleep_time: seg.sleep_time,
      distance: s?.distance ?? "",
      rest_stop: s ? restStopLabel(s) : null,
      ...(det
        ? {
            start: fmtWhen(det.start_time, segStartTz(det, tz)),
            end: fmtWhen(det.end_time, segEndTz(det, tz)),
          }
        : {}),
    };
  }
  const out: Record<string, unknown> = {
    i,
    name,
    transit: false,
    sleep_time: seg.sleep_time,
    overrides: {
      down_time_ratio: seg.down_time_ratio,
      split_delta: seg.split_delta,
      moving_speed: seg.moving_speed,
      min_moving_speed: seg.min_moving_speed,
    },
    include_end_down_time: seg.include_end_down_time,
  };
  if (det) {
    out.start = fmtWhen(det.start_time, segStartTz(det, tz));
    out.end = fmtWhen(det.end_time, segEndTz(det, tz));
    out.moving = fmtDuration(det.moving_time_hours);
    out.down = fmtDuration(det.down_time_hours);
  }
  out.splits = seg.splits.map((s, j) =>
    splitContext(s, j, det?.split_details[j], tz),
  );
  return out;
}

/** The get_plan result. `detail` is the last calculation, if any. */
export function buildPlanContext(
  form: CourseForm,
  detail: CourseDetail | null,
  settings: AssistantSettings,
): Record<string, unknown> {
  const tz = form.timezone;
  const out: Record<string, unknown> = {
    name: form.name?.trim() || "",
    units: form.unitSystem,
    mode: form.mode,
    start_time: form.start_time,
    timezone: tz,
    course: {
      init_moving_speed: form.init_moving_speed,
      min_moving_speed: form.min_moving_speed,
      down_time_ratio: form.down_time_ratio,
      split_delta: form.split_delta,
    },
    segments: form.segments.map((s, i) =>
      segmentContext(s, i, detail?.segment_details[i], tz),
    ),
  };
  if (detail) {
    const lastSeg = detail.segment_details[detail.segment_details.length - 1];
    const lastSplit = lastSeg?.split_details[lastSeg.split_details.length - 1];
    out.totals = {
      distance: round1(detail.distance),
      finish: fmtWhen(detail.end_time, lastSplit?.end_timezone || tz),
      elapsed: fmtDuration(detail.elapsed_time_hours),
      moving: fmtDuration(detail.moving_time_hours),
      down: fmtDuration(detail.down_time_hours),
      sleep: fmtDuration(detail.sleep_time_hours),
      adjustment: fmtDuration(detail.adjustment_time_hours),
      transit: fmtDuration(detail.transit_time_hours),
    };
  } else {
    out.totals = null;
  }
  out.settings = settings;
  out.notes =
    "Indexes i are 0-based; the app shows them 1-based (Seg 1 / Split 1). " +
    `Distances and speeds are in ${form.unitSystem === "imperial" ? "mi and mph" : "km and km/h"}; ` +
    "down_time, adjustment_time, sleep_time and fixed_elapsed_time are minutes. " +
    "A blank string means inherit. Down time inherits moving time × down_time_ratio " +
    "(segment override, else course); adjustment has no inherited value (blank = 0). " +
    "A segment's last split has no down time unless include_end_down_time is true. " +
    "arrive = arrival at the split end (start + moving + down time, before adjustment); *_used_min and speed_used " +
    "are what the last calculation used. totals is null when the plan hasn't been calculated. " +
    "Every time is local to where the rider is then and ends with its zone (CDT, EDT, ...): " +
    "convert before comparing times in different zones.";
  return out;
}
