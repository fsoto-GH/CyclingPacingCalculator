/** A small ride for the component tests: Start, Manitowoc, Green Bay, Marinette, Finish. */
import type {
  Checkins,
  CheckpointStatus,
  RideCheckpoint,
  RideDto,
  RideSnapshot,
  RideStatus,
  RideStop,
  StopEvaluation,
  StopRef,
} from "../../realtime/types";

export const TZ = "America/Chicago";
/** Sunday 14 June 2026, Chicago time (CDT, UTC-5). */
export const at = (hhmm: string, day = 14): string =>
  new Date(`2026-06-${day}T${hhmm}:00-05:00`).toISOString();

const stop = (name: string, extra: Partial<RideStop> = {}): RideStop => ({
  name,
  address: "",
  alt: "",
  sameHoursEveryDay: true,
  allDays: { mode: "hours", opens: "06:00", closes: "23:00" },
  perDay: [],
  ...extra,
});

const cp = (
  name: string,
  courseDistance: number,
  plannedArrival: string | null,
  plannedDeparture: string | null,
  extra: Partial<RideCheckpoint> = {},
): RideCheckpoint => ({
  kind: courseDistance === 0 ? "start" : "ride",
  segIdx: 0,
  splitIdx: 0,
  name,
  segmentName: null,
  distance: 0,
  courseDistance,
  plannedArrival,
  plannedDeparture,
  adjustmentSec: 0,
  sleepSec: 0,
  timezone: TZ,
  stop: null,
  intermediateStop: null,
  ...extra,
});

export const snapshot: RideSnapshot = {
  schemaVersion: 1,
  unitSystem: "imperial",
  courseTimezone: TZ,
  checkpoints: [
    cp("Start", 0, null, at("07:00")),
    cp("Manitowoc", 160, at("19:20"), at("19:40")),
    cp("Green Bay", 202, at("22:35"), at("22:35"), { stop: stop("Kwik Trip") }),
    cp("Marinette", 254, at("00:50", 15), at("00:50", 15), {
      stop: stop("Shell"),
      intermediateStop: {
        ...stop("Oconto Bar"),
        courseDistance: 230,
        plannedEta: at("23:50"),
        timezone: TZ,
      },
    }),
    cp("Finish", 312, at("06:40", 15), null),
  ],
};

export const evaluation = (
  e: Partial<StopEvaluation> = {},
): StopEvaluation => ({
  state: "open",
  nearOpen: false,
  plannedState: "open",
  changedByDelay: false,
  eta: at("22:53"),
  timezone: TZ,
  spareSec: 3600,
  closedForSec: null,
  opensInSec: null,
  closesAt: at("23:00"),
  opensAt: null,
  ...e,
});

export const ref = (
  checkpointIdx: number,
  name: string,
  e: Partial<StopEvaluation> = {},
  where: StopRef["where"] = "checkpoint",
): StopRef => ({
  checkpointIdx,
  where,
  name,
  courseDistance: 0,
  evaluation: evaluation(e),
});

/** A status with every checkpoint expected on plan, unless overridden. */
export function statusOf(
  over: Partial<RideStatus>,
  checkins: Checkins = {},
  rows: Record<number, Partial<CheckpointStatus>> = {},
): RideStatus {
  const latest = over.latestIdx ?? null;
  return {
    phase: "riding",
    latestIdx: latest,
    delaySec: null,
    pace: null,
    nextIdx: latest === null ? 0 : latest + 1,
    overdue: false,
    warning: null,
    moreAffected: 0,
    checkpoints: snapshot.checkpoints.map((c, idx) => ({
      idx,
      state: checkins[idx]
        ? "logged"
        : latest !== null && idx < latest
          ? "skipped"
          : idx === (latest ?? -1) + 1
            ? "next"
            : "upcoming",
      checkin: checkins[idx] ?? null,
      arrival: checkins[idx]?.arrivedAt ?? c.plannedArrival,
      departure: checkins[idx]?.departedAt ?? c.plannedDeparture,
      deltaSec: null,
      stop: c.stop && evaluation(),
      intermediateStop: c.intermediateStop && evaluation(),
      ...rows[idx],
    })),
    ...over,
  };
}

export const ride = (over: Partial<RideDto> = {}): RideDto => ({
  id: "r1",
  name: "Mishigami 2026",
  plan_id: "p1",
  revision: 1,
  checkpoint_count: snapshot.checkpoints.length,
  logged_count: 0,
  created_at: at("06:00"),
  updated_at: at("06:00"),
  finished_at: null,
  snapshot,
  checkins: [],
  ...over,
});
