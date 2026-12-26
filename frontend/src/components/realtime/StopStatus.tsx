import type { RideStop, StopEvaluation } from "../../realtime/types";
import {
  isShut,
  opensBeforeLeaving,
  staleHoursText,
  STOP_ICON,
  stopText,
} from "./rideFormat";

/** Colour of a stop's state, always next to an icon and text. */
const TONE: Record<StopEvaluation["state"], string> = {
  open: "open",
  "closing-soon": "warn",
  "not-open-yet": "warn",
  closed: "closed",
  unknown: "muted",
};

interface StopStateProps {
  evaluation: StopEvaluation;
  /** When the rider is due to leave: a stop that opens by then is fine. */
  departure?: string | null;
  /** The rider is at this stop. */
  here?: boolean;
}

/** "✕ Closes 8 min before you arrive": a stop's state when the rider gets there. */
export function StopState({ evaluation: e, departure, here }: StopStateProps) {
  const inTime = opensBeforeLeaving(e, departure);
  // Shut on the plan too: known since the start, so nothing to act on.
  const onPlanToo =
    isShut(e) && isShut({ state: e.plannedState }) && !e.changedByDelay && !inTime;
  const tone = onPlanToo ? "muted" : inTime ? "warn" : TONE[e.state];
  return (
    <span className={`ride-stop-state ride-stop-state--${tone}`}>
      <i
        className={`fa-solid ${STOP_ICON[inTime ? "not-open-yet" : e.state]}`}
        aria-hidden="true"
      />{" "}
      {stopText(e, { here, departure })}
      {onPlanToo && ` (${e.plannedState === "closed" ? "closed" : "not open"} on plan too)`}
    </span>
  );
}

/** The stop on the main card: name, address and state. */
export function StopDetails({
  stop,
  evaluation,
  label,
  ...state
}: Omit<StopStateProps, "evaluation"> & {
  stop: RideStop;
  evaluation: StopEvaluation | null;
  label?: string;
}) {
  const stale = staleHoursText([stop]);
  return (
    <div className="ride-stop">
      <div className="ride-stop-name">
        {label && <span className="ride-kicker">{label} </span>}
        {stop.alt ? (
          <a href={stop.alt} target="_blank" rel="noopener noreferrer">
            {stop.name || "Stop"}
          </a>
        ) : (
          stop.name || "Stop"
        )}
      </div>
      {stop.address && <div className="ride-stop-address">{stop.address}</div>}
      {evaluation && <StopState evaluation={evaluation} {...state} />}
      {stale && <div className="ride-stale">{stale}</div>}
    </div>
  );
}
