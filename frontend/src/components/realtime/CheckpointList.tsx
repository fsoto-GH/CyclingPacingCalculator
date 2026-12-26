import { forwardRef, Fragment } from "react";
import type {
  CheckpointStatus,
  RideSnapshot,
  StopEvaluation,
} from "../../realtime/types";
import {
  clock,
  dayText,
  deltaMinutes,
  deltaShort,
  deltaWords,
  localDate,
  stopKey,
  zoneAbbr,
} from "./rideFormat";
import { StopState } from "./StopStatus";

const STATE: Record<CheckpointStatus["state"], { icon: string; text: string }> = {
  logged: { icon: "fa-check", text: "Logged" },
  skipped: { icon: "fa-minus", text: "Not logged" },
  next: { icon: "fa-caret-right", text: "Next" },
  upcoming: { icon: "", text: "Ahead" },
};

/** A clock time with the weekday and zone in small print when they matter. */
function Time({
  iso,
  tz,
  day,
  zone,
  approx,
}: {
  iso: string;
  tz: string;
  /** The day to name, or false. */
  day: string | false;
  zone: boolean;
  approx?: boolean;
}) {
  return (
    <>
      <span className="ride-time">
        {approx && "~"}
        {clock(iso, tz)}
      </span>
      {(day || zone) && (
        <span className="ride-time-sub">
          {[day, zone && zoneAbbr(iso, tz)]
            .filter(Boolean)
            .join(" ")}
        </span>
      )}
    </>
  );
}

function affected(e: StopEvaluation | null): string {
  return e?.changedByDelay ? " ride-row--affected" : "";
}

/**
 * Every checkpoint with its planned and logged (or expected) time. A row
 * opens the editor; stops along the way are listed in riding order but
 * can't be logged. `ref` is the list, for scrolling to it.
 */
const CheckpointList = forwardRef<
  HTMLOListElement,
  {
    snapshot: RideSnapshot;
    checkpoints: CheckpointStatus[];
    nowMs: number;
    onEdit: (idx: number) => void;
  }
>(function CheckpointList({ snapshot, checkpoints, nowMs, onEdit }, ref) {
  // What the row above showed, to name the day and zone only on a change.
  let planDay = "";
  let actualDay = "";
  let zone = "";
  const nowIso = new Date(nowMs).toISOString();
  /** What to name beside a row's times, then remembers them for the next. */
  const changes = (plan: string | null, actual: string | null, tz: string) => {
    const pDay = plan ? localDate(plan, tz) : planDay;
    const aDay = actual ? localDate(actual, tz) : actualDay;
    const planZone = plan ? zoneAbbr(plan, tz) : zone;
    const abbr = actual ? zoneAbbr(actual, tz) : planZone;
    const out = {
      planDay: !!plan && pDay !== planDay && dayText(plan, tz, nowIso),
      // Also when a delay pushes it past midnight, away from the plan's day.
      actualDay:
        !!actual &&
        (aDay !== actualDay || aDay !== pDay) &&
        dayText(actual, tz, nowIso),
      // Or when the clocks change between the two.
      zone: abbr !== zone || planZone !== abbr,
    };
    planDay = pDay;
    actualDay = aDay;
    zone = abbr;
    return out;
  };

  return (
    <section className="ride-list" aria-labelledby="ride-list-title">
      <div className="ride-list-head">
        <h3 id="ride-list-title">Checkpoints</h3>
        <span className="ride-muted">Select one to edit or clear it</span>
      </div>
      <div className="ride-row ride-row--head" aria-hidden="true">
        <span />
        <span />
        <span>Plan</span>
        <span>Actual</span>
        <span />
      </div>
      <ol ref={ref}>
        {checkpoints.map((st) => {
          const cp = snapshot.checkpoints[st.idx];
          const tz = cp.timezone;
          const plan = cp.plannedArrival ?? cp.plannedDeparture;
          const actual =
            st.state === "logged"
              ? (st.checkin?.arrivedAt ?? st.checkin?.departedAt ?? null)
              : st.state === "skipped"
                ? null
                : (st.arrival ?? st.departure);
          const left =
            st.checkin?.arrivedAt && st.checkin.departedAt
              ? st.checkin.departedAt
              : null;

          const mid = cp.intermediateStop;
          const midEta = st.intermediateStop?.eta ?? null;
          const midShow = mid && changes(mid.plannedEta, midEta, mid.timezone);
          const show = changes(plan, actual, tz);

          const delta = deltaMinutes(cp, st);
          const tone =
            delta === null || delta === 0 ? "" : delta > 0 ? " ride-behind" : " ride-ahead";
          const isAhead = st.state === "next" || st.state === "upcoming";
          return (
            <Fragment key={st.idx}>
              {mid && midShow && (
                <li
                  className={`ride-row ride-row--mid${affected(st.intermediateStop)}`}
                  data-stop={stopKey(st.idx, "intermediate")}
                  tabIndex={-1}
                >
                  <span />
                  <span className="ride-row-name">
                    <span className="ride-row-title">{mid.name || "Stop on the way"}</span>
                  </span>
                  <span className="ride-row-plan">
                    {mid.plannedEta && (
                      <Time
                        iso={mid.plannedEta}
                        tz={mid.timezone}
                        day={midShow.planDay}
                        zone={midShow.zone}
                      />
                    )}
                  </span>
                  <span className="ride-row-actual">
                    {midEta && (
                      <Time
                        iso={midEta}
                        tz={mid.timezone}
                        day={midShow.actualDay}
                        zone={midShow.zone}
                        approx
                      />
                    )}
                  </span>
                  <span />
                  {st.intermediateStop && <StopState evaluation={st.intermediateStop} />}
                </li>
              )}
              <li>
                <button
                  type="button"
                  className={`ride-row ride-row--${st.state}${isAhead ? affected(st.stop) : ""}`}
                  data-stop={stopKey(st.idx, "checkpoint")}
                  aria-current={st.state === "next" ? "step" : undefined}
                  onClick={() => onEdit(st.idx)}
                >
                  <span className="ride-row-icon">
                    {STATE[st.state].icon && (
                      <i className={`fa-solid ${STATE[st.state].icon}`} aria-hidden="true" />
                    )}
                    <span className="sr-only">{STATE[st.state].text}: </span>
                  </span>
                  <span className="ride-row-name">
                    <span className="ride-row-title" title={cp.name}>
                      {cp.name}
                    </span>
                  </span>
                  <span className="ride-row-plan">
                    <span className="sr-only">, plan </span>
                    {plan && <Time iso={plan} tz={tz} day={show.planDay} zone={show.zone} />}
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
                          day={show.actualDay}
                          zone={show.zone}
                          approx={st.state !== "logged"}
                        />
                        {left && (
                          <span className="ride-time-sub">left {clock(left, tz)}</span>
                        )}
                      </>
                    ) : (
                      <span className="ride-muted">not logged</span>
                    )}
                  </span>
                  <span className={`ride-row-delta${tone}`}>
                    {delta !== null && (
                      <>
                        <span aria-hidden="true">{deltaShort(delta)}</span>
                        <span className="sr-only">, {deltaWords(delta)}</span>
                      </>
                    )}
                  </span>
                  {st.stop && isAhead && (
                    <StopState evaluation={st.stop} departure={st.departure} />
                  )}
                </button>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </section>
  );
});

export default CheckpointList;
