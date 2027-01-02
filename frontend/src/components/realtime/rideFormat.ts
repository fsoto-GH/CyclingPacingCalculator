/**
 * Text for the Realtime tab: times, durations, delays, opening hours and the
 * stock-up warning. No React and no calculation, only wording.
 */
import { hoursCheckNote } from "../../calculator/hoursCheck";
import { hasPlannedStop, type TimeAdvice } from "../../calculator/realtimeRide";
import { timezoneAbbreviationAt } from "../../timeMath";
import type { RideNote } from "../../realtime/planUpdate";
import type {
  Checkins,
  CheckpointStatus,
  GapWarning,
  RideCheckpoint,
  RideSnapshot,
  RideStatus,
  RideStop,
  StopEvaluation,
  StopRef,
  SyncState,
} from "../../realtime/types";
import type { UnitSystem } from "../../types";
import { distanceLabel } from "../../utils";

const MIN_MS = 60_000;

// ── Times ──

export function clock(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export function weekday(iso: string, tz: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: tz,
    weekday: "short",
  });
}

/** Local calendar date, "2026-06-14". */
export function localDate(iso: string, tz: string): string {
  return new Date(iso).toLocaleDateString("sv-SE", { timeZone: tz });
}

/** Local 24-hour time for a time input, "19:38". */
export function localTime(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("sv-SE", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
  });
}

const SIX_DAYS_MS = 6 * 86_400_000;

/** "Sat", or "Sat, Jul 12" when more than 6 days from `refIso`, with the year
 *  when that differs too. */
export function dayText(iso: string, tz: string, refIso: string): string {
  if (Math.abs(Date.parse(iso) - Date.parse(refIso)) <= SIX_DAYS_MS)
    return weekday(iso, tz);
  const otherYear =
    localDate(iso, tz).slice(0, 4) !== localDate(refIso, tz).slice(0, 4);
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(otherYear ? { year: "numeric" as const } : {}),
  });
}

/** "Sat 7:38 PM", or "Sat, Jul 12, 7:38 PM" when far from `refIso`. */
export function dayClock(iso: string, tz: string, refIso: string): string {
  const day = dayText(iso, tz, refIso);
  return `${day}${day.includes(",") ? "," : ""} ${clock(iso, tz)}`;
}

/** Clock time, with the day when it isn't the same local day as `refIso`. */
export function clockFrom(iso: string, tz: string, refIso: string): string {
  return localDate(iso, tz) === localDate(refIso, tz)
    ? clock(iso, tz)
    : dayClock(iso, tz, refIso);
}

export const zoneAbbr = timezoneAbbreviationAt;

/** "Tue, Dec 29", with the year when it isn't the same one as `refIso`. */
export function dateText(iso: string, tz: string, refIso: string): string {
  const otherYear =
    localDate(iso, tz).slice(0, 4) !== localDate(refIso, tz).slice(0, 4);
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(otherYear ? { year: "numeric" as const } : {}),
  });
}

/**
 * "Day 2": which day of the ride `iso` falls on, by local dates. The day it
 * started, or is planned to, is day 1. Null before that.
 */
export function rideDayText(
  iso: string,
  tz: string,
  snapshot: RideSnapshot,
  checkins: Checkins,
): string | null {
  const start = snapshot.checkpoints[0];
  const startIso = checkins[0]?.departedAt ?? start.plannedDeparture;
  if (!startIso) return null;
  const days =
    (Date.parse(localDate(iso, tz)) -
      Date.parse(localDate(startIso, start.timezone))) /
    86_400_000;
  return days >= 0 ? `Day ${days + 1}` : null;
}

// ── Durations and distances ──

/** Whole minutes to "18 min", "1 h 5 min" or "2 h". */
export function minutesText(min: number): string {
  const m = Math.abs(Math.trunc(min));
  if (m === 0) return "under 1 min";
  if (m < 60) return `${m} min`;
  const rest = m % 60;
  return `${Math.floor(m / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** A rough length: "45 min", "about 8 h". */
export function roughDuration(sec: number): string {
  const min = Math.round(sec / 60);
  return min < 60
    ? `about ${Math.max(1, min)} min`
    : `about ${Math.round(min / 60)} h`;
}

export function distanceText(d: number, unit: UnitSystem): string {
  const v =
    Math.abs(d) < 9.95
      ? d.toFixed(1).replace(/\.0$/, "")
      : String(Math.round(d));
  return `${v} ${distanceLabel(unit)}`;
}

// ── Delay ──

/**
 * Minutes between two times as the rider sees them: both are shown without
 * seconds, so 7:20:50 → 7:38:10 is 18, not 17.
 */
export function shownMinutesBetween(fromIso: string, toIso: string): number {
  return (
    Math.floor(Date.parse(toIso) / MIN_MS) -
    Math.floor(Date.parse(fromIso) / MIN_MS)
  );
}

const minutesOff = (
  planned: string | null,
  logged: string | null | undefined,
) => (planned && logged ? shownMinutesBetween(planned, logged) : null);

/** Logged minus planned arrival, in shown minutes; positive is behind. */
export const arrivalDelta = (cp: RideCheckpoint, st: CheckpointStatus) =>
  minutesOff(cp.plannedArrival, st.checkin?.arrivedAt);

/** The same for the departure. */
export const departureDelta = (cp: RideCheckpoint, st: CheckpointStatus) =>
  minutesOff(cp.plannedDeparture, st.checkin?.departedAt);

/** How far off the plan the rider was on moving on from a checkpoint: by the
 *  departure if it's logged, else by the arrival. */
export const deltaMinutes = (cp: RideCheckpoint, st: CheckpointStatus) =>
  departureDelta(cp, st) ?? arrivalDelta(cp, st);

/** "+18", "−12", "0" or "+1h05". */
export function deltaShort(min: number): string {
  if (min === 0) return "0";
  const m = Math.abs(min);
  const text =
    m < 60
      ? String(m)
      : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
  return `${min > 0 ? "+" : "−"}${text}`;
}

/** "18 min behind", "12 min ahead" or "on plan". */
export function deltaWords(min: number): string {
  if (min === 0) return "on plan";
  return `${minutesText(min)} ${min > 0 ? "behind" : "ahead"}`;
}

/** The big status line. */
export function paceHeadline(
  status: RideStatus,
  snapshot: RideSnapshot,
): string {
  if (status.pace === null || status.latestIdx === null) return "Not started";
  if (status.pace === "on-time") return "On time";
  const min =
    deltaMinutes(
      snapshot.checkpoints[status.latestIdx],
      status.checkpoints[status.latestIdx],
    ) ?? (status.delaySec ?? 0) / 60;
  return `${minutesText(min)} ${status.pace}`;
}

// ── Opening hours ──

/** Closed when the rider gets there, whether or not it opens later. */
export function isShut(e: Pick<StopEvaluation, "state">): boolean {
  return e.state === "closed" || e.state === "not-open-yet";
}

/** Shut on arrival, but opens before the rider is due to leave. */
export function opensBeforeLeaving(
  e: StopEvaluation,
  departureIso: string | null | undefined,
): boolean {
  return (
    isShut(e) &&
    !!e.opensAt &&
    !!departureIso &&
    Date.parse(e.opensAt) < Date.parse(departureIso)
  );
}

const closedRecently = (e: StopEvaluation) =>
  e.closedForSec !== null && e.closedForSec <= 3 * 3600;
const spareText = (e: StopEvaluation) =>
  `${minutesText(Math.ceil((e.spareSec ?? 0) / 60))} to spare`;
const waitText = (e: StopEvaluation) =>
  minutesText(Math.ceil((e.opensInSec ?? 0) / 60));
const closedText = (e: StopEvaluation) =>
  `${minutesText(Math.floor((e.closedForSec ?? 0) / 60))} before you arrive`;

export interface StopBadge {
  /** Named as the Race Sheet's badges are, so the colours are the same. */
  tone: "open" | "near-open" | "near-close" | "closed" | "unknown";
  label: string;
  /** What to know beside the badge, or "". */
  detail: string;
}

/**
 * A stop at its expected arrival, as the Race Sheet's badges put it: Near open
 * and Near close follow the rider's own margins. `here` is for the stop the
 * rider is at, which is judged at the current time.
 */
export function stopBadge(
  e: StopEvaluation,
  { here, departure }: { here?: boolean; departure?: string | null } = {},
): StopBadge {
  const { timezone: tz, eta } = e;
  const at = (iso: string) => (eta ? clockFrom(iso, tz, eta) : clock(iso, tz));
  if (e.state === "unknown")
    return {
      tone: "unknown",
      label: eta ? "Hours unknown" : "ETA unknown",
      detail: "",
    };
  if (e.state === "closing-soon")
    return {
      tone: "near-close",
      label: "Near close",
      detail: `closes ${e.closesAt ? at(e.closesAt) : "soon"}, ${spareText(e)}`,
    };
  if (e.state === "open") {
    // Once there, that it has only just opened doesn't matter.
    if (e.nearOpen && !here && e.opensAt && eta) {
      const min = shownMinutesBetween(e.opensAt, eta);
      return {
        tone: "near-open",
        label: "Near open",
        detail: `opens ${at(e.opensAt)}, ${min === 0 ? "as" : `${minutesText(min)} before`} you arrive`,
      };
    }
    return e.spareSec === null || !e.closesAt
      ? { tone: "open", label: "24/7", detail: "" }
      : { tone: "open", label: "Open", detail: `until ${at(e.closesAt)}` };
  }

  const inTime = opensBeforeLeaving(e, departure);
  const details: string[] = [];
  if (inTime) details.push(`opens ${at(e.opensAt!)}, before you leave`);
  else if (e.opensAt && (e.nearOpen || e.state === "not-open-yet"))
    details.push(`opens ${at(e.opensAt)}, ${waitText(e)} wait`);
  else {
    const justClosed = !here && !!e.closesAt && closedRecently(e);
    if (justClosed) details.push(`closes ${at(e.closesAt!)}, ${closedText(e)}`);
    if (e.opensAt && (!justClosed || (e.opensInSec ?? Infinity) <= 3 * 3600))
      details.push(`opens ${at(e.opensAt)}`);
  }
  if (e.nearOpen)
    return {
      tone: "near-open",
      label: "Near open",
      detail: details.join(", "),
    };
  // Shut on the plan too: known since the start, so nothing to act on.
  if (isShut({ state: e.plannedState }) && !e.changedByDelay && !inTime)
    details.push("closed on plan too");
  return { tone: "closed", label: "Closed", detail: details.join(", ") };
}

/** "Hours last checked 4 mo ago" for the stop checked longest ago, if stale. */
export function staleHoursText(
  stops: (RideStop | null | undefined)[],
  now: Date = new Date(),
): string | null {
  const oldest = stops
    .map((s) => s?.hoursCheckedAt)
    .filter((t): t is string => !!t && !Number.isNaN(Date.parse(t)))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  if (!oldest) return null;
  const note = hoursCheckNote({ hoursCheckedAt: oldest }, now);
  return note?.stale
    ? note.text.replace("Hours checked", "Hours last checked")
    : null;
}

// ── Stock-up warning ──

/**
 * What to call a checkpoint in a sentence. Chains repeat along a route ("Kwik
 * Trip" twice), so it goes by its own name, as in the list, unless that is
 * only a number.
 */
function checkpointPlace(cp: RideCheckpoint): string {
  return (
    (/^Split \d+$/.test(cp.name) &&
      (cp.stop?.name.trim() || cp.stop?.address.trim())) ||
    cp.name
  );
}

/** What to call a stop in the warning. */
function placeName(ref: StopRef, snapshot: RideSnapshot): string {
  const cp = snapshot.checkpoints[ref.checkpointIdx];
  return ref.where === "checkpoint" && cp ? checkpointPlace(cp) : ref.name;
}

function nameList(names: string[]): string {
  if (names.length > 3)
    return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** When a rider arriving as `ref` says would leave: after the planned stop. */
function leavesAt(ref: StopRef, snapshot: RideSnapshot): string | null {
  const cp = snapshot.checkpoints[ref.checkpointIdx];
  const { eta } = ref.evaluation;
  if (
    ref.where !== "checkpoint" ||
    !eta ||
    !cp?.plannedArrival ||
    !cp.plannedDeparture
  )
    return null;
  const stay = Date.parse(cp.plannedDeparture) - Date.parse(cp.plannedArrival);
  return new Date(Date.parse(eta) + stay).toISOString();
}

/** "opens 6:00 AM, 10 min wait": a stop that is shut on arrival but still
 *  usable. `here` is for the stop the rider is at. */
function opensText(ref: StopRef, snapshot: RideSnapshot, here = false): string {
  const e = ref.evaluation;
  const when =
    e.opensAt && e.eta
      ? `opens ${clockFrom(e.opensAt, e.timezone, e.eta)}, `
      : "";
  if (here) return `${when}in ${waitText(e)}`;
  return opensBeforeLeaving(e, leavesAt(ref, snapshot))
    ? `${when}before you leave`
    : `${when}${waitText(e)} wait`;
}

/** Shut because the rider is early, or opening not long after they arrive. */
const opensLater = ({ evaluation: e }: StopRef) =>
  !!e.opensAt &&
  !!e.eta &&
  (e.state === "not-open-yet" || (e.opensInSec ?? Infinity) <= 3 * 3600);

function closedSentence(w: GapWarning, snapshot: RideSnapshot): string {
  const name = (r: StopRef) => placeName(r, snapshot);
  const shut = w.closed.filter((r) => !opensLater(r));
  const early = w.closed.filter(opensLater);
  const parts: string[] = [];
  if (
    w.closed.length === 1 &&
    shut.length === 1 &&
    w.kind === "stock-up" &&
    !w.atStockUpNow &&
    closedRecently(shut[0].evaluation)
  )
    parts.push(`${name(shut[0])} closes ${closedText(shut[0].evaluation)}.`);
  else if (shut.length > 0)
    parts.push(`${nameList(shut.map(name))} will be closed.`);
  if (early.length === 1) {
    const e = early[0].evaluation;
    parts.push(
      `${name(early[0])} opens ${clockFrom(e.opensAt!, e.timezone, e.eta!)}, ${waitText(e)} after you arrive.`,
    );
  } else if (early.length > 1)
    parts.push(`${nameList(early.map(name))} won't be open yet.`);
  return `${w.assumesLeavingNow ? "If you leave now, " : ""}${parts.join(" ")}`;
}

export interface WarningText {
  title: string;
  body: string;
}

/**
 * `latestIdx` is the furthest logged checkpoint. With nowhere to stock up, the
 * gap is measured from there and not from the rider, so the text says so.
 */
export function warningText(
  w: GapWarning,
  snapshot: RideSnapshot,
  latestIdx: number | null,
): WarningText {
  const title =
    w.kind === "next-closed"
      ? opensLater(w.closed[0])
        ? "Next stop won't be open yet"
        : "Next stop will be closed"
      : w.atStockUpNow
        ? "Stock up before you leave"
        : `Stock up at ${w.stockUpAt ? placeName(w.stockUpAt, snapshot) : "the next stop"}`;
  const distance = distanceText(w.distance, snapshot.unitSystem);
  const gap =
    w.kind === "next-closed"
      ? `${distance} after ${snapshot.checkpoints[latestIdx ?? 0].name}`
      : `${distance}, ${roughDuration(w.durationSec)}`;
  const { nextOpen, stockUpAt } = w;
  let next = `No open stop before the finish, ${gap}.`;
  if (nextOpen) {
    const shut = isShut(nextOpen.evaluation);
    const note = shut
      ? opensText(nextOpen, snapshot)
      : nextOpen.evaluation.state === "closing-soon" &&
        spareText(nextOpen.evaluation);
    next = `Next ${shut ? "usable" : "open"} stop: ${placeName(nextOpen, snapshot)}, ${gap}${note ? ` (${note})` : ""}.`;
  }
  const body = [closedSentence(w, snapshot), next];
  if (stockUpAt && isShut(stockUpAt.evaluation))
    body.push(
      `${placeName(stockUpAt, snapshot)} ${opensText(stockUpAt, snapshot, w.atStockUpNow)}.`,
    );
  return { title, body: body.join(" ") };
}

/** Marks a stop's row in the list, so the warning can scroll to it. */
export function stopKey(idx: number, where: StopRef["where"]): string {
  return `${idx}-${where}`;
}

/** The first affected stop, in riding order, that the warning doesn't name. */
export function firstUnmentioned(status: RideStatus): string | null {
  const { warning: w, latestIdx } = status;
  const named = new Set(
    (w ? [w.stockUpAt, w.nextOpen, ...w.closed] : []).map(
      (r) => r && stopKey(r.checkpointIdx, r.where),
    ),
  );
  for (const st of status.checkpoints.slice((latestIdx ?? -1) + 1))
    for (const [where, e] of [
      ["intermediate", st.intermediateStop],
      ["checkpoint", st.stop],
    ] as const) {
      const key = stopKey(st.idx, where);
      if (e?.changedByDelay && !named.has(key)) return key;
    }
  return null;
}

/** The saved stop a warning refers to. */
export function stopOf(ref: StopRef, snapshot: RideSnapshot): RideStop | null {
  const cp = snapshot.checkpoints[ref.checkpointIdx];
  return (ref.where === "checkpoint" ? cp?.stop : cp?.intermediateStop) ?? null;
}

// ── Time to make up ──

/**
 * "Skipping both stops" is only clear when the rider can skip each stop it
 * means, and there is no other stop ahead that it could mean.
 */
function canSaySkipping(
  { stops }: TimeAdvice,
  { checkpoints }: RideSnapshot,
  { latestIdx, warning, checkpoints: rows }: RideStatus,
): boolean {
  const stockUpIdx =
    warning?.stockUpAt?.where === "checkpoint"
      ? warning.stockUpAt.checkpointIdx
      : null;
  const skippable = stops.every(
    ({ idx }) =>
      idx !== latestIdx && idx !== stockUpIdx && !checkpoints[idx].sleepSec,
  );
  // A single stop is named, so others don't matter.
  if (!skippable || stops.length === 1) return skippable;
  const listed = new Set(stops.map((s) => s.idx));
  return !checkpoints
    .slice(0, -1)
    .some(
      (cp, idx) =>
        idx > (latestIdx ?? -1) &&
        (!!rows[idx].intermediateStop ||
          (!listed.has(idx) && (!!cp.stop || hasPlannedStop(cp)))),
    );
}

/** Where to cut planned stop time to get back on plan, or how near it gets. */
export function timeAdviceText(
  advice: TimeAdvice,
  snapshot: RideSnapshot,
  status: RideStatus,
): string {
  const { behindMin: need, stops, ifLeavingNow } = advice;
  type Stop = (typeof stops)[number];
  const name = (s: Stop) => checkpointPlace(snapshot.checkpoints[s.idx]);
  const sum = (list: Stop[]) => list.reduce((min, s) => min + s.minutes, 0);
  const amountAt = (min: number, list: Stop[]) =>
    `${minutesText(min)}${list.length > 1 ? " in total" : ""} at ${nameList(list.map(name))}`;

  const total = sum(stops);
  let text: string;
  if (total < need) {
    const skipped =
      stops.length === 1
        ? name(stops[0])
        : stops.length === 2
          ? "both stops"
          : `all ${stops.length} stops`;
    const how = canSaySkipping(advice, snapshot, status)
      ? `skipping ${skipped}`
      : `cutting ${amountAt(total, stops)}`;
    text = `${how} gets you to ${minutesText(need - total)} behind.`;
  } else {
    const enough = stops.filter((s) => s.minutes >= need);
    let where: string;
    if (enough.length > 0) {
      const [first, second] = enough.map(name);
      const places =
        enough.length === 1
          ? first
          : enough.length === 2
            ? `${first} or ${second}`
            : `${first}, ${second} or a later stop`;
      where = `${minutesText(need)} at ${places}`;
    } else {
      // As few stops as will do.
      const used: Stop[] = [];
      for (const s of [...stops].sort((a, b) => b.minutes - a.minutes))
        if (sum(used) < need) used.push(s);
      where = amountAt(
        need,
        used.sort((a, b) => a.idx - b.idx),
      );
    }
    text = `cut ${where} to get back on plan.`;
  }
  return ifLeavingNow
    ? `If you leave now, ${text}`
    : text[0].toUpperCase() + text.slice(1);
}

// ── Early arrival ──

/**
 * Why an arrival looks like a slip: it comes in less than half the planned
 * time since the last logged one, as when a tap is repeated. Null when it
 * doesn't, or when it isn't an arrival further on.
 */
export function earlyArrival(
  snapshot: RideSnapshot,
  checkins: Checkins,
  latestIdx: number | null,
  { idx, field }: { idx: number; field: "arrivedAt" | "departedAt" },
  iso: string,
): string | null {
  if (field !== "arrivedAt" || latestIdx === null || idx <= latestIdx)
    return null;
  const from = snapshot.checkpoints[latestIdx];
  const { departedAt, arrivedAt } = checkins[latestIdx] ?? {};
  const last = departedAt ?? arrivedAt;
  const plannedFrom = departedAt ? from.plannedDeparture : from.plannedArrival;
  const plannedTo = snapshot.checkpoints[idx].plannedArrival;
  if (!last || !plannedFrom || !plannedTo) return null;
  const planned = shownMinutesBetween(plannedFrom, plannedTo);
  const taken = Math.max(0, shownMinutesBetween(last, iso));
  if (taken * 2 >= planned) return null;
  return `The plan has ${minutesText(planned)} from ${from.name}, and you logged ${departedAt ? "leaving" : "arriving"} there ${minutesText(taken)} ago.`;
}

// ── Finished ride ──

export interface TimeChange {
  /** Change in delay, in minutes; negative is time gained. */
  minutes: number;
  /** "Start to Manitowoc" for a leg, "at Manitowoc" for a stop. */
  where: string;
}

/**
 * Biggest gain and loss between logged times. Riding to a checkpoint and the
 * stop there count apart, so a long stop isn't blamed on the leg after it.
 */
export function biggestChanges(
  snapshot: RideSnapshot,
  checkpoints: CheckpointStatus[],
): { gain: TimeChange | null; loss: TimeChange | null } {
  const changes: TimeChange[] = [];
  let prev: { name: string; delta: number } | null = null;
  for (const { idx, checkin } of checkpoints) {
    const cp = snapshot.checkpoints[idx];
    const arrived =
      checkin?.arrivedAt && cp.plannedArrival
        ? shownMinutesBetween(cp.plannedArrival, checkin.arrivedAt)
        : null;
    const left =
      checkin?.departedAt && cp.plannedDeparture
        ? shownMinutesBetween(cp.plannedDeparture, checkin.departedAt)
        : null;
    const first = arrived ?? left;
    if (first === null) continue;
    if (prev)
      changes.push({
        minutes: first - prev.delta,
        where: `${prev.name} to ${cp.name}`,
      });
    if (arrived !== null && left !== null)
      changes.push({ minutes: left - arrived, where: `at ${cp.name}` });
    prev = { name: cp.name, delta: left ?? first };
  }
  changes.sort((a, b) => a.minutes - b.minutes);
  const [gain] = changes;
  const loss = changes[changes.length - 1];
  return {
    gain: gain?.minutes < 0 ? gain : null,
    loss: loss?.minutes > 0 ? loss : null,
  };
}

// ── Sync ──

export function syncText(sync: SyncState): string {
  if (sync.kind === "synced") return "Synced";
  // An arrival and a departure at one checkpoint are two.
  const times = `${sync.count} ${sync.count === 1 ? "time" : "times"}`;
  switch (sync.kind) {
    case "pending":
      return `${times} waiting to send`;
    case "sending":
      return `Sending ${times}…`;
    case "error":
      return `${times} not sent: ${sync.message}`;
  }
}

// ── The plan and its ride ──

export const checkpointCount = (n: number): string =>
  `${n} ${n === 1 ? "checkpoint" : "checkpoints"}`;

/** What to know about the ride after its plan was saved. */
export function rideNoteText(note: RideNote, nowMs: number): string {
  switch (note.kind) {
    case "remeasured":
      return "The ride's ahead and behind are now measured against the updated plan. The times you logged haven't changed.";
    case "upcoming-gone": {
      const min = Math.floor((nowMs - Date.parse(note.lastAt)) / MIN_MS);
      const ago = min < 1 ? "just now" : `${minutesText(min)} ago`;
      return `A checkpoint ahead is gone from the ride too. The last time logged was at ${note.lastPlace}, ${ago}. A phone with no signal may have newer ones to send.`;
    }
    case "kept":
      return "This plan can't be calculated right now, so its ride wasn't changed.";
    case "untimed":
      return `${note.count} ${note.count === 1 ? "stop" : "stops"} along the way can't be timed in the ride without the route. Load the route and update again to time ${note.count === 1 ? "it" : "them"}.`;
  }
}
