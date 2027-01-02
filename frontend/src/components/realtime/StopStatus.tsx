import { staleHoursTip } from "../../calculator/hoursCheck";
import type { RideStop, StopEvaluation } from "../../realtime/types";
import { stopBadge } from "./rideFormat";

interface StopProps {
  stop: RideStop;
  evaluation: StopEvaluation;
  /** When the rider is due to leave: a stop that opens by then is fine. */
  departure?: string | null;
}

/** The Race Sheet's badge: open, near open, near close or closed. A dashed
 *  outline and an hourglass mean the hours are due a recheck. */
function Badge({
  stop,
  tone,
  children,
}: {
  stop: RideStop;
  tone: string;
  children: string;
}) {
  const stale = staleHoursTip(stop);
  return (
    <span
      className={`eta-badge eta-${tone}${stale ? " eta-badge--unverified" : ""}`}
      title={stale ?? undefined}
    >
      {children}
      {stale && (
        <i
          className="fa-solid fa-hourglass-half eta-badge-stale-icon"
          role="img"
          aria-label="Hours due a recheck"
        />
      )}
    </span>
  );
}

function StopName({ stop, fallback }: { stop: RideStop; fallback: string }) {
  const name = stop.name || fallback;
  return stop.alt ? (
    <a
      className="ride-stop-name"
      href={stop.alt}
      target="_blank"
      rel="noopener noreferrer"
    >
      {name}
    </a>
  ) : (
    <span className="ride-stop-name">{name}</span>
  );
}

/** On the card, the stop at the checkpoint: the one to look for. */
export function MainStop({
  stop,
  evaluation,
  departure,
  here,
}: Omit<StopProps, "evaluation"> & {
  evaluation: StopEvaluation | null;
  /** The rider is at this stop. */
  here?: boolean;
}) {
  const badge = evaluation && stopBadge(evaluation, { here, departure });
  return (
    <div className="ride-main-stop">
      <span
        className="split-results-stop-icon split-results-stop-icon--rest"
        aria-hidden="true"
      >
        <i className="fa-solid fa-location-dot" />
      </span>
      <StopName stop={stop} fallback="Stop" />
      {badge && (
        <Badge stop={stop} tone={badge.tone}>
          {badge.label}
        </Badge>
      )}
      {stop.address && <span className="ride-stop-line">{stop.address}</span>}
      {badge?.detail && (
        <span className="ride-stop-line ride-stop-detail">{badge.detail}</span>
      )}
    </div>
  );
}

/** On the card, a stop partway there: smaller, and below the main one. */
export function WayStop({
  stop,
  evaluation,
  where,
}: StopProps & {
  /** "6 mi in, ~8:21 AM" */
  where: string;
}) {
  const badge = stopBadge(evaluation);
  return (
    <div className="ride-way-stop">
      <span className="sr-only">On the way: </span>
      <StopName stop={stop} fallback="Stop on the way" />
      <Badge stop={stop} tone={badge.tone}>
        {badge.label}
      </Badge>
      {where && <span>{where}</span>}
      {badge.detail && <span className="ride-stop-detail">{badge.detail}</span>}
    </div>
  );
}

/** In the list, the checkpoint's own stop: name and state in one badge, as in
 *  the Race Sheet's split headers. */
export function MainStopLine({ stop, evaluation, departure }: StopProps) {
  const badge = stopBadge(evaluation, { departure });
  return (
    <>
      <Badge stop={stop} tone={badge.tone}>
        {stop.name ? `${stop.name}—${badge.label}` : badge.label}
      </Badge>
      {badge.detail && <span>{badge.detail}</span>}
    </>
  );
}

/** In the list, a stop partway there. */
export function WayStopLine({
  stop,
  evaluation,
  time,
}: StopProps & { time: string | null }) {
  const badge = stopBadge(evaluation);
  return (
    <>
      <span className="sr-only">On the way: </span>
      <span>{stop.name || "Stop on the way"}</span>
      <Badge stop={stop} tone={badge.tone}>
        {badge.label}
      </Badge>
      {time && <span>{time}</span>}
      {/* Open until later is the usual case, and needs no words here. */}
      {badge.detail && badge.tone !== "open" && <span>{badge.detail}</span>}
    </>
  );
}
