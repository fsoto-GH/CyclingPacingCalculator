/**
 * Shared types for Realtime rides.
 *
 * A ride belongs to a race plan, which has one at most. It is a copy of the
 * plan's checkpoints plus the times the rider logs. Saving the plan replaces the
 * copy, and never touches the times.
 */
import type { DayHoursEntry, UnitSystem } from "../types";

// ── Snapshot (from when the plan was last saved) ──

/** A place to stop, with the opening hours saved in the plan. */
export interface RideStop {
  name: string;
  address: string;
  /** Link, or "" when there is none. */
  alt: string;
  sameHoursEveryDay: boolean;
  allDays: DayHoursEntry;
  /** Monday first, as in RestStopForm. */
  perDay: DayHoursEntry[];
  hoursCheckedAt?: string;
  /** Set when the stop came from Google, as its hours then can be checked. */
  googlePlaceId?: string;
  /** The stop itself, which can be off the route. */
  lat?: number;
  lon?: number;
}

/** A stop partway along a split. It can be stocked up at but not logged. */
export interface RideIntermediateStop extends RideStop {
  /** Distance from the course start, or null if it can't be placed. */
  courseDistance: number | null;
  /** Planned arrival (UTC ISO), or null if it can't be placed. */
  plannedEta: string | null;
  timezone: string;
}

export type CheckpointKind = "start" | "ride" | "transit";

export interface RideCheckpoint {
  kind: CheckpointKind;
  /** Position in the plan; null for the start. */
  segIdx: number | null;
  splitIdx: number | null;
  name: string;
  segmentName: string | null;
  /** Length of the split that ends here (0 for the start), in the ride's unit. */
  distance: number;
  /** Distance from the course start, in the ride's unit. */
  courseDistance: number;
  /** UTC ISO. Null only for the start, which has a departure only. */
  plannedArrival: string | null;
  /** UTC ISO, sleep included. Null only for the finish. */
  plannedDeparture: string | null;
  /** The plan's adjustment time here, in seconds. Can be negative. */
  adjustmentSec: number;
  /** Planned sleep here (end of a segment), in seconds. */
  sleepSec: number;
  /** IANA zone used for every time shown or typed at this checkpoint. */
  timezone: string;
  /** The stop at this checkpoint, if the plan has one. */
  stop: RideStop | null;
  /** A stop along the split that ends here. */
  intermediateStop: RideIntermediateStop | null;
  /** Where the split ends on the route, if one was loaded. */
  lat?: number;
  lon?: number;
}

/** A copy of the plan's checkpoints, replaced when the plan is saved. */
export interface RideSnapshot {
  schemaVersion: 1;
  unitSystem: UnitSystem;
  courseTimezone: string;
  /** Index 0 is the start and the last one is the finish. */
  checkpoints: RideCheckpoint[];
}

// ── Logged times ──

export interface Checkin {
  /** UTC ISO; always null for the start. */
  arrivedAt: string | null;
  /** UTC ISO; always null for the finish. */
  departedAt: string | null;
}

/** Logged times by checkpoint index. No entry means nothing is logged. */
export type Checkins = Record<number, Checkin>;

// ── API shapes (/v1/cycling/realtime_rides) ──

export interface RideSummaryDto {
  id: string;
  /** The plan's name. */
  name: string;
  /** A plan has one ride at most. */
  plan_id: string;
  /** Goes up each time the snapshot changes with the plan. */
  revision: number;
  /** Checkpoints, the start included. */
  checkpoint_count: number;
  /** Checkpoints with at least one logged time. */
  logged_count: number;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface CheckinDto {
  checkpoint_idx: number;
  arrived_at: string | null;
  departed_at: string | null;
  updated_at: string;
}

export interface RideDto extends RideSummaryDto {
  snapshot: RideSnapshot;
  checkins: CheckinDto[];
}

// ── Calculated status ──

export type StopState =
  | "open"
  /** Open on arrival, but closes within the rider's Near close margin. */
  | "closing-soon"
  /** Closed on arrival, opening within 12 hours, and nearer to that opening
   *  than to the last closing (so a stop that just shut is "closed"). */
  | "not-open-yet"
  | "closed"
  /** The stop can't be timed, so its state isn't known. */
  | "unknown";

export interface StopEvaluation {
  state: StopState;
  /** Arrival is within the rider's Near open margin of an opening, before or
   *  after it, as on the Race Sheet. The stop can be open or closed. */
  nearOpen: boolean;
  /** State at the planned arrival. */
  plannedState: StopState;
  /** The delay (or lead) made this stop less useful than planned. A stop that
   *  opens before the rider is due to leave it counts as open. */
  changedByDelay: boolean;
  /** Estimated arrival (UTC ISO); null when unknown. */
  eta: string | null;
  timezone: string;
  /** Seconds from arrival to closing; null when closed or open 24 hours. */
  spareSec: number | null;
  /** Seconds from the last closing to arrival; null unless closed or not-open-yet. */
  closedForSec: number | null;
  /** Seconds from arrival to the next opening; null unless closed or not-open-yet. */
  opensInSec: number | null;
  /** UTC ISO of the closing or opening those refer to. */
  closesAt: string | null;
  /** For an open stop, when it opened, and only if `nearOpen`. */
  opensAt: string | null;
}

export interface StopRef {
  /** The checkpoint the stop is at, or whose split it lies on. */
  checkpointIdx: number;
  where: "checkpoint" | "intermediate";
  name: string;
  courseDistance: number;
  evaluation: StopEvaluation;
}

/** A closed stop ahead that changes what to buy at the current or next stop. */
export interface GapWarning {
  /** "stock-up": buy at `stockUpAt`, which is open, opens within the Near
   *  open margin, or opens before the rider is due to leave it.
   *  "next-closed": the next stop is closed and there is none open before it. */
  kind: "stock-up" | "next-closed";
  stockUpAt: StopRef | null;
  /** The rider is at `stockUpAt` now. */
  atStockUpNow: boolean;
  /** The rider has stayed past their expected departure, so this warning (its
   *  ETAs included) assumes they leave now. The listed times don't. */
  assumesLeavingNow: boolean;
  /** The closed stops in the gap, in riding order. Never empty. */
  closed: StopRef[];
  /** The next usable stop after them (as for `stockUpAt`); null when there is none before the finish. */
  nextOpen: StopRef | null;
  /** From `stockUpAt` (or the rider's last known point) to `nextOpen` or the finish. */
  distance: number;
  durationSec: number;
}

export interface CheckpointStatus {
  idx: number;
  /** "skipped": nothing logged, but a later checkpoint is. */
  state: "logged" | "skipped" | "next" | "upcoming";
  checkin: Checkin | null;
  /** Expected (or logged) times, UTC ISO. */
  arrival: string | null;
  departure: string | null;
  /** Logged minus planned, in seconds: the departure if logged, else the
   *  arrival. Null when nothing is logged. Positive is behind. */
  deltaSec: number | null;
  stop: StopEvaluation | null;
  intermediateStop: StopEvaluation | null;
}

export type RidePhase =
  /** The start isn't logged, and nothing later is. */
  | "not-started"
  | "riding"
  /** Arrived at a checkpoint with a planned stop, departure not logged, and
   *  the next checkpoint isn't overdue. */
  | "stopped"
  /** The finish is logged. */
  | "arrived";

export interface RideStatus {
  phase: RidePhase;
  /** Furthest logged checkpoint. */
  latestIdx: number | null;
  /** Its delay in seconds; positive is behind. Null before anything is logged. */
  delaySec: number | null;
  pace: "ahead" | "on-time" | "behind" | null;
  /** Next checkpoint to log; null once the finish is logged. */
  nextIdx: number | null;
  /** The next checkpoint's expected time has passed with nothing logged. */
  overdue: boolean;
  checkpoints: CheckpointStatus[];
  warning: GapWarning | null;
  /** Affected stops ahead that `warning` doesn't mention. */
  moreAffected: number;
}

export interface RideMargins {
  /** User settings, in minutes. */
  etaMarginOpen: number;
  etaMarginClose: number;
}

// ── Local copy and sync ──

export type SyncState =
  | { kind: "synced" }
  | ({ kind: "pending"; count: number } & UnsentStorage)
  | ({ kind: "sending"; count: number } & UnsentStorage)
  /** The server refused an entry, so retrying alone won't help. */
  | ({ kind: "error"; count: number; message: string } & UnsentStorage);

interface UnsentStorage {
  /** At least one unsent time could not be saved on this device and would be
   *  lost on reload. */
  memoryOnly?: boolean;
}
