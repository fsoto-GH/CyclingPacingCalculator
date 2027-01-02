import { forwardRef } from "react";
import type {
  Checkins,
  CheckpointStatus,
  RideSnapshot,
  StopEvaluation,
} from "../../realtime/types";
import {
  arrivalDelta,
  clock,
  clockFrom,
  dateText,
  deltaShort,
  deltaWords,
  departureDelta,
  localDate,
  rideDayText,
  stopKey,
  weekday,
  zoneAbbr,
} from "./rideFormat";
import { MainStopLine, WayStopLine } from "./StopStatus";

const STATE: Record<CheckpointStatus["state"], { icon: string; text: string }> =
  {
    logged: { icon: "fa-check", text: "Logged" },
    skipped: { icon: "fa-minus", text: "Not logged" },
    next: { icon: "fa-caret-right", text: "Next" },
    upcoming: { icon: "", text: "Ahead" },
  };

interface Row {
  st: CheckpointStatus;
  plan: string | null;
  /** Logged, or expected when it's still ahead. */
  actual: string | null;
  /** Logged departure, when there is an arrival to show first. */
  left: string | null;
  /** The zone to name beside the planned and the actual time, or null. */
  planZone: string | null;
  actualZone: string | null;
}

interface Day {
  /** Local calendar date, "2026-12-29". */
  date: string;
  iso: string;
  tz: string;
  rows: Row[];
}

/** The rows under the day each was, or will be, reached. */
function byDay(snapshot: RideSnapshot, checkpoints: CheckpointStatus[]): Day[] {
  const days: Day[] = [];
  let zone = "";
  for (const st of checkpoints) {
    const cp = snapshot.checkpoints[st.idx];
    const tz = cp.timezone;
    const { arrivedAt = null, departedAt = null } = st.checkin ?? {};
    // With only a departure logged, that is what the plan is held against.
    const plan =
      (departedAt && !arrivedAt ? cp.plannedDeparture : null) ??
      cp.plannedArrival ??
      cp.plannedDeparture;
    const actual =
      st.state === "logged"
        ? (arrivedAt ?? departedAt)
        : st.state === "skipped"
          ? null
          : (st.arrival ?? st.departure);

    // Named on a change only, and beside both when the clocks change between.
    const planAbbr = plan ? zoneAbbr(plan, tz) : null;
    const actualAbbr = actual ? zoneAbbr(actual, tz) : planAbbr;
    const planZone =
      planAbbr !== zone || actualAbbr !== planAbbr ? planAbbr : null;
    const actualZone = actualAbbr !== planAbbr ? actualAbbr : null;
    zone = actualAbbr ?? zone;

    const iso = actual ?? plan;
    const date = iso ? localDate(iso, tz) : "";
    const last = days[days.length - 1];
    const row: Row = {
      st,
      plan,
      actual,
      left: arrivedAt ? departedAt : null,
      planZone,
      actualZone,
    };
    // Never back a day: a checkpoint that was skipped only has its plan's.
    if (iso && (!last || date > last.date))
      days.push({ date, iso, tz, rows: [row] });
    else last?.rows.push(row);
  }
  return days;
}

/** A clock time, with the weekday when it isn't on the day it's listed under. */
function Time({
  iso,
  tz,
  date,
  zone,
  approx,
}: {
  iso: string;
  tz: string;
  date: string;
  zone: string | null;
  approx?: boolean;
}) {
  const sub = [localDate(iso, tz) !== date && weekday(iso, tz), zone].filter(
    Boolean,
  );
  return (
    <>
      <span className="ride-time">
        {approx && "~"}
        {clock(iso, tz)}
      </span>
      {sub.length > 0 && <span className="ride-time-sub">{sub.join(" ")}</span>}
    </>
  );
}

function Delta({ min, sub }: { min: number | null; sub?: boolean }) {
  if (min === null) return null;
  const tone = min === 0 ? "" : min > 0 ? " ride-behind" : " ride-ahead";
  return (
    <span className={`${sub ? "ride-time-sub" : "ride-time"}${tone}`}>
      <span aria-hidden="true">{deltaShort(min)}</span>
      <span className="sr-only">, {deltaWords(min)}</span>
    </span>
  );
}

const affected = (e: StopEvaluation) =>
  e.changedByDelay ? " ride-leg-stop--affected" : "";

/**
 * Every checkpoint by day, with its planned and logged (or expected) time. A
 * row opens the editor. Under each one still ahead are its stops: its own
 * first, then the one on the way there. `ref` is the list, for scrolling to it.
 */
const CheckpointList = forwardRef<
  HTMLDivElement,
  {
    snapshot: RideSnapshot;
    checkins: Checkins;
    checkpoints: CheckpointStatus[];
    nowMs: number;
    onEdit: (idx: number) => void;
  }
>(function CheckpointList(
  { snapshot, checkins, checkpoints, nowMs, onEdit },
  ref,
) {
  const nowIso = new Date(nowMs).toISOString();

  const row = (
    { st, plan, actual, left, planZone, actualZone }: Row,
    date: string,
  ) => {
    const cp = snapshot.checkpoints[st.idx];
    const tz = cp.timezone;
    const mid = cp.intermediateStop;
    const midState = st.intermediateStop;
    const isAhead = st.state === "next" || st.state === "upcoming";
    const arrived = arrivalDelta(cp, st);
    const departed = departureDelta(cp, st);
    return (
      <li key={st.idx} className={`ride-leg ride-leg--${st.state}`}>
        <button
          type="button"
          className="ride-row"
          aria-current={st.state === "next" ? "step" : undefined}
          onClick={() => onEdit(st.idx)}
        >
          <span className="ride-row-icon">
            {STATE[st.state].icon && (
              <i
                className={`fa-solid ${STATE[st.state].icon}`}
                aria-hidden="true"
              />
            )}
            <span className="sr-only">{STATE[st.state].text}: </span>
          </span>
          <span className="ride-row-title" title={cp.name}>
            {cp.name}
          </span>
          <span className="ride-row-plan">
            <span className="sr-only">, plan </span>
            {plan && <Time iso={plan} tz={tz} date={date} zone={planZone} />}
          </span>
          <span className="ride-row-actual">
            {actual ? (
              <>
                <span className="sr-only">
                  {st.state === "logged" ? ", logged " : ", expected "}
                </span>
                <Time
                  iso={actual}
                  tz={tz}
                  date={date}
                  zone={actualZone}
                  approx={st.state !== "logged"}
                />
                {left && (
                  <span className="ride-time-sub">
                    left {clockFrom(left, tz, actual)}
                  </span>
                )}
              </>
            ) : (
              <span className="ride-muted">not logged</span>
            )}
          </span>
          <span className="ride-row-delta">
            <Delta min={arrived ?? departed} />
            {arrived !== null && <Delta min={departed} sub />}
          </span>
        </button>
        {isAhead && ((cp.stop && st.stop) || (mid && midState)) && (
          <ul className="ride-leg-stops">
            {cp.stop && st.stop && (
              <li
                className={`ride-leg-stop${affected(st.stop)}`}
                data-stop={stopKey(st.idx, "checkpoint")}
                tabIndex={-1}
              >
                <MainStopLine
                  stop={cp.stop}
                  evaluation={st.stop}
                  departure={st.departure}
                />
              </li>
            )}
            {mid && midState && (
              <li
                className={`ride-leg-stop ride-leg-stop--way${affected(midState)}`}
                data-stop={stopKey(st.idx, "intermediate")}
                tabIndex={-1}
              >
                <WayStopLine
                  stop={mid}
                  evaluation={midState}
                  time={
                    midState.eta &&
                    [
                      localDate(midState.eta, mid.timezone) !== date &&
                        weekday(midState.eta, mid.timezone),
                      `~${clock(midState.eta, mid.timezone)}`,
                      actual &&
                        zoneAbbr(midState.eta, mid.timezone) !==
                          zoneAbbr(actual, tz) &&
                        zoneAbbr(midState.eta, mid.timezone),
                    ]
                      .filter(Boolean)
                      .join(" ")
                  }
                />
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <section className="ride-list" aria-labelledby="ride-list-title">
      <div className="ride-list-head">
        <h3 id="ride-list-title">Checkpoints</h3>
        <span className="ride-muted">Select one to edit its time</span>
      </div>
      <div className="ride-row ride-row--head" aria-hidden="true">
        <span />
        <span />
        <span>Plan</span>
        <span>Actual</span>
        <span />
      </div>
      <div ref={ref}>
        {byDay(snapshot, checkpoints).map(({ date, iso, tz, rows }) => (
          <div key={date}>
            <h4 className="ride-date">
              {dateText(iso, tz, nowIso)}{" "}
              <span>{rideDayText(iso, tz, snapshot, checkins)}</span>
            </h4>
            <ol>{rows.map((r) => row(r, date))}</ol>
          </div>
        ))}
      </div>
    </section>
  );
});

export default CheckpointList;
