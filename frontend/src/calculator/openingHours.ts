/**
 * Whether a stop is open at a given moment. The one place that works this
 * out, for the Course tab, Race Sheet, search results, cue sheet, course
 * summary and Realtime.
 *
 * Hours are turned into real start and end times across several days, so an
 * arrival after midnight is judged by the evening before when that day's
 * hours run past midnight.
 */
import type { DayHoursEntry } from "../types";
import type { RideMargins, RideStop, StopEvaluation } from "../realtime/types";
import { formatArrivalTimeWithTz, hoursLabelForEntry } from "../timeMath";
import {
  clockMinutes,
  localDay,
  localInstants,
  MIN_MS,
  parseMs,
  toIso,
} from "./localTime";

/** A stop's opening hours for the week. */
export type StopHours = Pick<
  RideStop,
  "sameHoursEveryDay" | "allDays" | "perDay"
>;

/**
 * Closed all seven days. A shop picked from a search that had no hours data is
 * saved this way (see applyAmenityAsStop), and so is a stop whose hours were
 * never filled in, so it usually means the hours aren't known.
 */
export function closedAllWeek(stop: StopHours): boolean {
  return stop.sameHoursEveryDay
    ? stop.allDays.mode === "closed"
    : stop.perDay.length > 0 && stop.perDay.every((d) => d.mode === "closed");
}

/** Longest time before opening that can count as "not open yet". */
const NOT_OPEN_YET_MAX_SEC = 12 * 3600;

interface Interval {
  start: number;
  end: number;
}

function entryForDay(stop: StopHours, day: number): DayHoursEntry | undefined {
  // 1970-01-01 was a Thursday, index 3 with Monday first.
  return stop.sameHoursEveryDay
    ? stop.allDays
    : stop.perDay[(((day + 3) % 7) + 7) % 7];
}

/**
 * When the hours of local day `day` start and end. Hours that close at or
 * before they open run into the next day, so equal times mean a full 24
 * hours. "closed" for a closed day; null when the hours can't be read.
 */
function dayWindow(
  stop: StopHours,
  day: number,
  tz: string,
): Interval | "closed" | null {
  const entry = entryForDay(stop, day);
  if (!entry) return null;
  if (entry.mode === "closed") return "closed";
  let opens = 0;
  let closes = 1440;
  if (entry.mode === "hours") {
    const o = clockMinutes(entry.opens);
    const c = clockMinutes(entry.closes);
    if (o == null || c == null) return null;
    opens = o;
    closes = c > o ? c : c + 1440;
  }
  return {
    start: localInstants(day, opens, tz)[0],
    end: localInstants(
      day + Math.floor(closes / 1440),
      closes % 1440,
      tz,
    )[0],
  };
}

/**
 * Real opening periods for the local days `from` to `to`, touching ones
 * merged. Null when a day's hours can't be read.
 */
function openIntervals(
  stop: StopHours,
  from: number,
  to: number,
  tz: string,
): Interval[] | null {
  const merged: Interval[] = [];
  for (let day = from; day <= to; day++) {
    const window = dayWindow(stop, day, tz);
    if (!window) return null;
    if (window === "closed") continue;
    const { start, end } = window;
    const last = merged[merged.length - 1];
    // A minute's gap is not a closure: time pickers can't enter 24:00, so
    // "open to midnight" is often saved as 23:59.
    if (last && start - last.end <= MIN_MS)
      last.end = Math.max(last.end, end);
    else if (end > start) merged.push({ start, end });
  }
  return merged;
}

export type StopTiming = Omit<StopEvaluation, "plannedState" | "changedByDelay">;

/**
 * Whether a stop is open at `etaIso`, and how far that is from closing or
 * opening. Arriving exactly at closing time is closed.
 */
export function stopStatusAt(
  stop: StopHours,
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

// ── What to show ────────────────────────────────────────────────────────────

/**
 * The hours to show for an arrival: usually that day's, but the evening
 * before's when those are the ones still open (or only just closed), and the
 * next day's when it opens just after midnight.
 */
export function hoursEntryAt(
  stop: StopHours,
  arrivalIso: string,
  timezone: string,
  marginOpen = 15,
  marginClose = 7,
): DayHoursEntry {
  const at = parseMs(arrivalIso) ?? 0;
  const today = localDay(at, timezone);
  /** The arrival is in that day's hours, give or take some minutes. */
  const within = (day: number, before: number, after: number) => {
    const window = dayWindow(stop, day, timezone);
    return (
      window != null &&
      window !== "closed" &&
      window.start - before * MIN_MS <= at &&
      at < window.end + after * MIN_MS
    );
  };
  let day = today;
  if (!within(today, 0, 0)) {
    if (within(today - 1, 0, 0)) day = today - 1;
    else if (within(today, marginOpen, 0)) day = today;
    // Missed by minutes: show the hours that were missed.
    else if (within(today - 1, 0, marginClose + 1)) day = today - 1;
    else if (within(today + 1, marginOpen, 0)) day = today + 1;
  }
  return entryForDay(stop, day) ?? stop.allDays;
}

export interface StopEtaInfo {
  status: "open" | "near-open" | "near-close" | "closed";
  /** e.g. "Near open". */
  statusWord: string;
  /** e.g. "6:00 AM – 10:00 PM", "24 hours" or "Closed". */
  hoursLabel: string;
  /** e.g. "5 min before opening", or "3 min after closing" when Closed. */
  nearDetail: string | null;
  /** e.g. "1:31 PM EDT". */
  arrivalTime: string;
  timezone: string;
}

const STATUS_WORDS: Record<StopEtaInfo["status"], string> = {
  open: "Open",
  "near-open": "Near open",
  "near-close": "Near close",
  closed: "Closed",
};

/**
 * A stop's status when the rider arrives, with the words for it. Near open
 * applies either side of opening. Near close is only before closing: once
 * shut it is Closed, with a note when it was missed by minutes. Null when
 * the hours can't be read.
 */
export function stopEtaInfo(
  stop: StopHours,
  arrivalIso: string,
  timezone: string,
  marginOpen = 15,
  marginClose = 7,
): StopEtaInfo | null {
  const t = stopStatusAt(stop, arrivalIso, timezone, {
    etaMarginOpen: marginOpen,
    etaMarginClose: marginClose,
  });
  if (t.state === "unknown") return null;

  const shut = t.state === "closed" || t.state === "not-open-yet";
  let status: StopEtaInfo["status"] = shut ? "closed" : "open";
  if (t.state === "closing-soon") status = "near-close";
  else if (t.nearOpen) status = "near-open";

  let nearDetail: string | null = null;
  if (status === "near-close") {
    nearDetail = `${Math.ceil((t.spareSec ?? 0) / 60)} min before closing`;
  } else if (status === "near-open" && shut) {
    nearDetail = `${Math.ceil((t.opensInSec ?? 0) / 60)} min before opening`;
  } else if (status === "near-open" && t.opensAt) {
    const since = Math.floor(
      (Date.parse(arrivalIso) - Date.parse(t.opensAt)) / MIN_MS,
    );
    nearDetail =
      since === 0 ? "Arriving exactly at opening" : `${since} min after opening`;
  } else if (status === "closed" && t.closedForSec != null) {
    const since = Math.floor(t.closedForSec / 60);
    if (since === 0) nearDetail = "Arriving exactly at closing";
    else if (since <= marginClose) nearDetail = `${since} min after closing`;
  }

  return {
    status,
    statusWord: STATUS_WORDS[status],
    hoursLabel: hoursLabelForEntry(
      hoursEntryAt(stop, arrivalIso, timezone, marginOpen, marginClose),
    ),
    nearDetail,
    arrivalTime: formatArrivalTimeWithTz(arrivalIso, timezone),
    timezone,
  };
}
