/**
 * Text for the Realtime tab: times, durations, delays, opening hours and the
 * stock-up warning. No React and no calculation, only wording.
 */
import { hoursCheckNote } from "../../calculator/hoursCheck";
import { timezoneAbbreviationAt } from "../../timeMath";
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

// ── Names ──

/**
 * Both ends of a split named "Chicago to Milwaukee", or with "→", "->" or the
 * " - " of automatic names. A label in front ("D1.S2 ", "Transit: ") is left out.
 */
function endsOf(name: string): { from: string; to: string } | null {
  const parts = name
    .trim()
    .replace(/^(?:[a-z]\d+(?:\.[a-z]?\d+)?|[^:]*:)\s+/i, "")
    .split(/\s+(?:to|→|->|-|–)\s+/i);
  return parts.length === 2 && parts[0] && parts[1]
    ? { from: parts[0], to: parts[1] }
    : null;
}

/**
 * The snapshot with each checkpoint named by its place, for display only.
 * A split can be named by both ends, but you arrive in Milwaukee, not in
 * "Chicago to Milwaukee". Only when a neighbouring split's name meets it
 * there: "Push to Summit" on its own is just a name.
 */
export function withPlaceNames(snapshot: RideSnapshot): RideSnapshot {
  const ends = snapshot.checkpoints.map((cp, i) => (i === 0 ? null : endsOf(cp.name)));
  const same = (a?: string, b?: string) =>
    !!a && !!b && a.toLowerCase() === b.toLowerCase();
  return {
    ...snapshot,
    checkpoints: snapshot.checkpoints.map((cp, i) => {
      const e = ends[i];
      const joined =
        same(e?.from, ends[i - 1]?.to) || same(e?.to, ends[i + 1]?.from);
      return e && joined ? { ...cp, name: e.to } : cp;
    }),
  };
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
  return min < 60 ? `about ${Math.max(1, min)} min` : `about ${Math.round(min / 60)} h`;
}

export function distanceText(d: number, unit: UnitSystem): string {
  const v = Math.abs(d) < 9.95 ? d.toFixed(1).replace(/\.0$/, "") : String(Math.round(d));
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

/** Logged minus planned at one checkpoint, in shown minutes; positive is behind. */
export function deltaMinutes(
  cp: RideCheckpoint,
  st: CheckpointStatus,
): number | null {
  const c = st.checkin;
  if (!c) return null;
  if (c.departedAt && cp.plannedDeparture)
    return shownMinutesBetween(cp.plannedDeparture, c.departedAt);
  if (c.arrivedAt && cp.plannedArrival)
    return shownMinutesBetween(cp.plannedArrival, c.arrivedAt);
  return null;
}

/** "+18", "−12", "0" or "+1h05". */
export function deltaShort(min: number): string {
  if (min === 0) return "0";
  const m = Math.abs(min);
  const text =
    m < 60 ? String(m) : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
  return `${min > 0 ? "+" : "−"}${text}`;
}

/** "18 min behind", "12 min ahead" or "on plan". */
export function deltaWords(min: number): string {
  if (min === 0) return "on plan";
  return `${minutesText(min)} ${min > 0 ? "behind" : "ahead"}`;
}

/** The big status line. */
export function paceHeadline(status: RideStatus, snapshot: RideSnapshot): string {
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

/**
 * Text for a stop at its expected arrival. Never relies on colour. `here` is
 * for the stop the rider is at, which is judged at the current time.
 */
export function stopText(
  e: StopEvaluation,
  { here, departure }: { here?: boolean; departure?: string | null } = {},
): string {
  const { timezone: tz, eta } = e;
  const at = (iso: string) => (eta ? clockFrom(iso, tz, eta) : clock(iso, tz));
  if (e.opensAt && opensBeforeLeaving(e, departure))
    return `Opens ${at(e.opensAt)}, before you leave`;
  switch (e.state) {
    case "unknown":
      return "ETA unknown";
    case "open":
      return e.spareSec === null || !e.closesAt
        ? "Open 24 h"
        : `Open until ${at(e.closesAt)}`;
    case "closing-soon":
      return `Closes ${e.closesAt ? at(e.closesAt) : "soon"}, ${spareText(e)}`;
    case "not-open-yet":
      return `Opens ${e.opensAt ? at(e.opensAt) : "later"}, ${waitText(e)} wait`;
    case "closed": {
      const text = here
        ? "Closed now"
        : closedRecently(e)
          ? `Closes ${closedText(e)}`
          : "Closed when you arrive";
      return e.opensAt ? `${text}, opens ${at(e.opensAt)}` : text;
    }
  }
}

export const STOP_ICON: Record<StopEvaluation["state"], string> = {
  open: "fa-circle-check",
  "closing-soon": "fa-triangle-exclamation",
  "not-open-yet": "fa-clock",
  closed: "fa-circle-xmark",
  unknown: "fa-circle-question",
};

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
  return note?.stale ? note.text.replace("Hours checked", "Hours last checked") : null;
}

// ── Stock-up warning ──

/**
 * What to call a stop in the warning. Chains repeat along a route ("Kwik Trip"
 * twice), so a stop at a checkpoint goes by the checkpoint's name, as in the
 * list, unless that is only a number.
 */
function placeName(ref: StopRef, snapshot: RideSnapshot): string {
  const cp = snapshot.checkpoints[ref.checkpointIdx];
  return ref.where === "checkpoint" && cp && !/^Split \d+$/.test(cp.name)
    ? cp.name
    : ref.name;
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
  if (ref.where !== "checkpoint" || !eta || !cp?.plannedArrival || !cp.plannedDeparture)
    return null;
  const stay = Date.parse(cp.plannedDeparture) - Date.parse(cp.plannedArrival);
  return new Date(Date.parse(eta) + stay).toISOString();
}

/** "opens 6:00 AM, 10 min wait": a stop that is shut on arrival but still
 *  usable. `here` is for the stop the rider is at. */
function opensText(ref: StopRef, snapshot: RideSnapshot, here = false): string {
  const e = ref.evaluation;
  const when =
    e.opensAt && e.eta ? `opens ${clockFrom(e.opensAt, e.timezone, e.eta)}, ` : "";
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
      : nextOpen.evaluation.state === "closing-soon" && spareText(nextOpen.evaluation);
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
  if (field !== "arrivedAt" || latestIdx === null || idx <= latestIdx) return null;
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
      changes.push({ minutes: first - prev.delta, where: `${prev.name} to ${cp.name}` });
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
