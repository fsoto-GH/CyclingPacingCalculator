/**
 * How My Plans sorts, groups and words the saved plans. No React and no
 * requests. Distances are in each plan's own units, as it was planned.
 */
import type { RacePlanSummary } from "./api";
import { distanceLabel } from "./utils";

export type PlanSort = "date" | "edited" | "name";

export interface PlanGroup {
  /** Null for a list that isn't grouped. */
  title: string | null;
  plans: RacePlanSummary[];
}

/** Where a plan stands: its group by ride date. */
type PlanGroupKey = "riding" | "upcoming" | "past" | "undated";

export type PlanStatus =
  | "upcoming"
  | "past"
  | "riding"
  | "pending"
  | "finished";

/** Empty text lets every plan through. */
export interface PlanFilters {
  status: PlanStatus | "";
  /** "2027" */
  year: string;
  access: "public" | "private" | "";
}

export const NO_FILTERS: PlanFilters = { status: "", year: "", access: "" };

const DAY_MS = 86_400_000;

/** The day the plan starts, where it starts: "2027-04-17". */
export function planDay(plan: RacePlanSummary): string | null {
  const day = plan.summary?.start_time?.slice(0, 10) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !isNaN(Date.parse(day))
    ? day
    : null;
}

/** Days from today to the plan's start, by the calendar of the plan's timezone. */
export function daysUntil(plan: RacePlanSummary, now: Date): number | null {
  const day = planDay(plan);
  if (!day) return null;
  let today: string;
  try {
    today = now.toLocaleDateString("sv-SE", {
      timeZone: plan.summary?.timezone ?? undefined,
    });
  } catch {
    today = now.toLocaleDateString("sv-SE"); // a timezone this browser doesn't know
  }
  return Math.round((Date.parse(day) - Date.parse(today)) / DAY_MS);
}

/** Formats a bare calendar day, which has no timezone of its own. */
function dayText(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(day).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
}

/** The date at the start of a row: { month: "Apr", day: "17" }. */
export function dateBlock(plan: RacePlanSummary) {
  const day = planDay(plan);
  if (!day) return null;
  return {
    month: dayText(day, { month: "short" }),
    day: dayText(day, { day: "numeric" }),
    full: dayText(day, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
  };
}

/** "today", "in 9 days", "in 15 weeks", or "Jun 2026" when past or far off. */
function whenText(plan: RacePlanSummary, now: Date): string | null {
  const day = planDay(plan);
  const days = daysUntil(plan, now);
  if (!day || days === null) return null;
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 14) return `in ${days} days`;
  if (days >= 14 && days <= 364) return `in ${Math.floor(days / 7)} weeks`;
  return dayText(day, { month: "short", year: "numeric" });
}

/** "edited Dec 27", with the year when it isn't this one. */
function editedText(plan: RacePlanSummary, now: Date): string {
  const at = new Date(plan.updated_at);
  return `edited ${at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: at.getFullYear() === now.getFullYear() ? undefined : "numeric",
  })}`;
}

/** A row's second line: "126 mi · 4 splits · in 15 weeks". */
export function planFacts(
  plan: RacePlanSummary,
  sort: PlanSort,
  now: Date,
): string {
  const s = plan.summary;
  const distance = s?.distance ?? 0;
  return [
    s &&
      distance > 0 &&
      `${distance.toLocaleString("en-US", {
        maximumFractionDigits: distance < 10 ? 1 : 0,
      })} ${distanceLabel(s.unit_system)}`,
    s &&
      s.split_count > 0 &&
      `${s.split_count} split${s.split_count === 1 ? "" : "s"}`,
    whenText(plan, now),
    sort === "edited" && editedText(plan, now),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "Ride in progress · 3 of 11", "Ride not started" or "Ride finished". */
export function rideText(ride: NonNullable<RacePlanSummary["ride"]>): string {
  if (ride.finished_at) return "Ride finished";
  if (ride.logged_count === 0) return "Ride not started";
  // As on the ride's card, the start isn't counted.
  return `Ride in progress · ${ride.logged_count - 1} of ${ride.checkpoint_count - 1}`;
}

const byName = (a: RacePlanSummary, b: RacePlanSummary) =>
  a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base",
  });
const byEdited = (a: RacePlanSummary, b: RacePlanSummary) =>
  Date.parse(b.updated_at) - Date.parse(a.updated_at);
/** Soonest first. Text order is time order within a day too. */
const byStart = (a: RacePlanSummary, b: RacePlanSummary) =>
  (a.summary?.start_time ?? "").localeCompare(b.summary?.start_time ?? "") ||
  byName(a, b);

export function searchPlans(
  plans: RacePlanSummary[],
  query: string,
): RacePlanSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return plans;
  return plans.filter((p) => {
    const text = `${p.name} ${p.description ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

function groupKey(
  plan: RacePlanSummary,
  withRides: boolean,
  now: Date,
): PlanGroupKey {
  const ride = withRides ? plan.ride : null;
  if (ride?.finished_at) return "past";
  if (ride && ride.logged_count > 0) return "riding";
  const days = daysUntil(plan, now);
  if (days === null) return "undated";
  return days >= 0 ? "upcoming" : "past";
}

/** The years the plans start in, latest first. */
export function planYears(plans: RacePlanSummary[]): string[] {
  const years = plans.map((p) => planDay(p)?.slice(0, 4) ?? "");
  return [...new Set(years.filter(Boolean))].sort().reverse();
}

/** The plans that pass every filter. `withRides` as for groupPlans. */
export function filterPlans(
  plans: RacePlanSummary[],
  { status, year, access }: PlanFilters,
  withRides: boolean,
  now: Date,
): RacePlanSummary[] {
  return plans.filter((plan) => {
    if (access && plan.is_public !== (access === "public")) return false;
    if (year && planDay(plan)?.slice(0, 4) !== year) return false;
    if (!status) return true;
    if (status === "finished") return !!plan.ride?.finished_at;
    if (status === "pending")
      return (
        !!plan.ride && !plan.ride.finished_at && plan.ride.logged_count === 0
      );
    return groupKey(plan, withRides, now) === status;
  });
}

/**
 * The pinned plans come first, as a group of their own, whatever the order.
 * `withRides` is false when Realtime is off, and rides aren't mentioned.
 */
export function groupPlans(
  plans: RacePlanSummary[],
  sort: PlanSort,
  withRides: boolean,
  now: Date,
): PlanGroup[] {
  const pinned = plans.filter((p) => p.is_pinned);
  const groups = sortedGroups(
    plans.filter((p) => !p.is_pinned),
    sort,
    withRides,
    now,
  );
  if (pinned.length === 0) return groups;
  return [
    {
      title: "Pinned",
      plans: sortedGroups(pinned, sort, withRides, now).flatMap((g) => g.plans),
    },
    ...groups.map((g) => ({ ...g, title: g.title ?? "Other plans" })),
  ];
}

function sortedGroups(
  plans: RacePlanSummary[],
  sort: PlanSort,
  withRides: boolean,
  now: Date,
): PlanGroup[] {
  if (sort !== "date") {
    const sorted = [...plans].sort(sort === "name" ? byName : byEdited);
    return sorted.length > 0 ? [{ title: null, plans: sorted }] : [];
  }
  const groups: Record<PlanGroupKey, RacePlanSummary[]> = {
    riding: [],
    upcoming: [],
    past: [],
    undated: [],
  };
  for (const plan of plans) groups[groupKey(plan, withRides, now)].push(plan);
  return [
    { title: "Riding now", plans: groups.riding.sort(byStart) },
    { title: "Upcoming", plans: groups.upcoming.sort(byStart) },
    { title: "Past", plans: groups.past.sort((a, b) => byStart(b, a)) },
    { title: "No date", plans: groups.undated.sort(byName) },
  ].filter((g) => g.plans.length > 0);
}

/** "Mishigami (copy)", then "Mishigami (copy 2)" when that is taken. */
export function copyName(name: string, taken: string[]): string {
  const base = name.replace(/ \(copy(?: \d+)?\)$/, "");
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? " (copy)" : ` (copy ${n})`;
    // The server keeps 255 characters.
    const copy = base.slice(0, 255 - suffix.length) + suffix;
    if (!taken.includes(copy)) return copy;
  }
}
