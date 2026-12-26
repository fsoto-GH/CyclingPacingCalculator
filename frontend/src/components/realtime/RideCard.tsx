import type { ReactNode } from "react";
import { hasPlannedStop } from "../../calculator/realtimeRide";
import type { Checkins, RideSnapshot, RideStatus } from "../../realtime/types";
import {
  clockFrom,
  deltaMinutes,
  deltaWords,
  distanceText,
  minutesText,
  shownMinutesBetween,
  zoneAbbr,
} from "./rideFormat";
import { StopDetails } from "./StopStatus";

export type CardAction =
  | { kind: "log"; idx: number; field: "arrivedAt" | "departedAt" }
  | { kind: "finish" };

interface RideCardProps {
  snapshot: RideSnapshot;
  checkins: Checkins;
  status: RideStatus;
  nowMs: number;
  busy: boolean;
  onAction: (action: CardAction) => void;
  onEdit: (idx: number, field: "arrivedAt" | "departedAt") => void;
}

interface CardParts {
  kicker: string;
  title: string;
  body: ReactNode;
  button: string;
  action: CardAction;
  after?: ReactNode;
}

/**
 * The one thing to do next: start, log an arrival, leave a stop or finish.
 * The main button stays the same element in every state, so the keyboard
 * focus isn't lost when a tap moves the card on.
 */
export default function RideCard(props: RideCardProps) {
  const parts =
    props.status.phase === "arrived" || props.status.nextIdx === null
      ? arrivedParts(props)
      : props.status.phase === "stopped" && props.status.latestIdx !== null
        ? stoppedParts(props, props.status.latestIdx, props.status.nextIdx)
        : nextParts(props, props.status.nextIdx);
  return (
    <section className="ride-card" aria-label="What to do next">
      <div className="ride-kicker">{parts.kicker}</div>
      <h3 className="ride-card-title">{parts.title}</h3>
      {parts.body}
      <button
        type="button"
        className="action-btn action-btn-primary ride-main-btn"
        disabled={props.busy}
        // Holding Enter must not log one checkpoint after another.
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        onClick={() => props.onAction(parts.action)}
      >
        <span>{parts.button}</span>
      </button>
      {parts.after}
    </section>
  );
}

function nextParts(
  { snapshot, checkins, status, nowMs, busy, onAction, onEdit }: RideCardProps,
  idx: number,
): CardParts {
  const cp = snapshot.checkpoints[idx];
  const st = status.checkpoints[idx];
  const tz = cp.timezone;
  const nowIso = new Date(nowMs).toISOString();
  const isStart = idx === 0;
  const field = isStart ? "departedAt" : "arrivedAt";
  const plan = isStart ? cp.plannedDeparture : cp.plannedArrival;
  const eta = isStart ? st.departure : st.arrival;
  const moved = !isStart && plan && eta && shownMinutesBetween(plan, eta) !== 0;
  const from = snapshot.checkpoints[status.latestIdx ?? 0];
  // Past the next checkpoint's time with no departure logged: they have
  // probably left, but may have overslept.
  const last = checkins[status.latestIdx ?? -1];
  const maybeStillThere =
    hasPlannedStop(from) && !!last?.arrivedAt && !last.departedAt;

  return {
    kicker: isStart
      ? "Start"
      : `Next · ${idx} of ${snapshot.checkpoints.length - 1}`,
    title: cp.name,
    body: (
      <>
        {!isStart && (
          <p className="ride-muted">
            {distanceText(cp.courseDistance - from.courseDistance, snapshot.unitSystem)}{" "}
            from {from.name}
          </p>
        )}
        {plan && (
          <p className="ride-card-time">
            Plan {clockFrom(plan, tz, nowIso)}
            {(!moved || zoneAbbr(plan, tz) !== zoneAbbr(eta, tz)) &&
              ` ${zoneAbbr(plan, tz)}`}
            {moved && (
              <>
                {" "}
                → now <strong>{clockFrom(eta, tz, nowIso)}</strong>{" "}
                {zoneAbbr(eta, tz)}
              </>
            )}
          </p>
        )}
        {st.intermediateStop && cp.intermediateStop && (
          <StopDetails
            label="On the way"
            stop={cp.intermediateStop}
            evaluation={st.intermediateStop}
          />
        )}
        {cp.stop && (
          <StopDetails stop={cp.stop} evaluation={st.stop} departure={st.departure} />
        )}
        {status.overdue && (
          <p className="ride-note">
            <i className="fa-solid fa-clock" aria-hidden="true" />{" "}
            {isStart
              ? "The planned start has passed. Already started? Enter the time."
              : "Not logged yet. Already there? Enter the time."}
          </p>
        )}
      </>
    ),
    button: isStart ? "I've started" : `I'm at ${cp.name}`,
    action: { kind: "log", idx, field },
    after: (
      <>
        <button
          type="button"
          className="ride-link-btn ride-card-alt"
          onClick={() => onEdit(idx, field)}
        >
          {status.overdue ? "Enter the time" : "Enter a different time"}
        </button>
        {maybeStillThere && status.latestIdx !== null && (
          <button
            type="button"
            className="ride-link-btn ride-card-alt"
            disabled={busy}
            onClick={() =>
              onAction({ kind: "log", idx: status.latestIdx!, field: "departedAt" })
            }
          >
            Still at {from.name}? Log leaving now
          </button>
        )}
      </>
    ),
  };
}

function stoppedParts(
  { snapshot, status, nowMs, onAction, onEdit, busy }: RideCardProps,
  idx: number,
  nextIdx: number,
): CardParts {
  const cp = snapshot.checkpoints[idx];
  const next = snapshot.checkpoints[nextIdx];
  const tz = cp.timezone;
  const planned =
    hasPlannedStop(cp) && cp.plannedArrival && cp.plannedDeparture
      ? shownMinutesBetween(cp.plannedArrival, cp.plannedDeparture)
      : 0;
  return {
    kicker: `At this checkpoint${planned > 0 ? ` · ${minutesText(planned)} stop planned` : ""}`,
    title: cp.name,
    body: (
      <>
        {cp.plannedDeparture && (
          <LeaveBy
            plannedIso={cp.plannedDeparture}
            delayMin={deltaMinutes(cp, status.checkpoints[idx]) ?? 0}
            tz={tz}
            nowMs={nowMs}
          />
        )}
        {cp.stop && (
          <StopDetails
            stop={cp.stop}
            evaluation={status.checkpoints[idx].stop}
            departure={status.checkpoints[idx].departure}
            here
          />
        )}
      </>
    ),
    button: "I'm leaving",
    action: { kind: "log", idx, field: "departedAt" },
    after: (
      <>
        <button
          type="button"
          className="ride-link-btn ride-card-alt"
          onClick={() => onEdit(idx, "departedAt")}
        >
          Enter a different time
        </button>
        <button
          type="button"
          className="ride-link-btn ride-card-alt"
          disabled={busy}
          onClick={() => onAction({ kind: "log", idx: nextIdx, field: "arrivedAt" })}
        >
          Skip, I&apos;ve reached {next.name}
        </button>
      </>
    ),
  };
}

/** When to leave to be on plan, and to keep the delay (or lead) as it is. */
function LeaveBy({
  plannedIso,
  delayMin,
  tz,
  nowMs,
}: {
  plannedIso: string;
  delayMin: number;
  tz: string;
  nowMs: number;
}) {
  const nowIso = new Date(nowMs).toISOString();
  const holdIso = new Date(Date.parse(plannedIso) + delayMin * 60_000).toISOString();
  const at = (iso: string) => `${clockFrom(iso, tz, nowIso)}`;
  const past = (iso: string) => shownMinutesBetween(iso, nowIso) > 0;
  const zone = zoneAbbr(plannedIso, tz);
  const hold =
    delayMin > 0
      ? `hold ${minutesText(delayMin)} behind`
      : `stay ${minutesText(delayMin)} ahead`;

  // The plan's time is always listed first. For a rider who is ahead, the hold
  // time is the earlier of the two and so passes first.
  const planPast = past(plannedIso);
  const holdPast = past(holdIso);
  return (
    <div className="ride-leave">
      {planPast ? (
        <p>
          The plan was to leave by {at(plannedIso)} {zone}.
        </p>
      ) : (
        <p>
          Leave by <strong>{at(plannedIso)}</strong> {zone} to be on plan
        </p>
      )}
      {delayMin !== 0 && !holdPast && (
        <p>
          {planPast ? "Leave by" : "or"} <strong>{at(holdIso)}</strong>{" "}
          {zoneAbbr(holdIso, tz) !== zone && `${zoneAbbr(holdIso, tz)} `}to {hold}
        </p>
      )}
      {planPast && (delayMin === 0 || holdPast) && (
        <p>
          Leaving now puts you{" "}
          <strong>{deltaWords(shownMinutesBetween(plannedIso, nowIso))}</strong>.
        </p>
      )}
    </div>
  );
}

function arrivedParts({
  snapshot,
  status,
  checkins,
  nowMs,
  busy,
  onEdit,
}: RideCardProps): CardParts {
  const idx = snapshot.checkpoints.length - 1;
  const cp = snapshot.checkpoints[idx];
  const arrived = checkins[idx]?.arrivedAt ?? status.checkpoints[idx].arrival;
  return {
    kicker: "Finish",
    title: cp.name,
    body: (
      <p className="ride-card-time">
        You made it{arrived && ` at ${clockFrom(arrived, cp.timezone, new Date(nowMs).toISOString())} ${zoneAbbr(arrived, cp.timezone)}`}.
        Finish the ride to see the result.
      </p>
    ),
    button: busy ? "Finishing…" : "Finish ride",
    action: { kind: "finish" },
    after: (
      <button
        type="button"
        className="ride-link-btn ride-card-alt"
        onClick={() => onEdit(idx, "arrivedAt")}
      >
        Change the time
      </button>
    ),
  };
}
