import type { RideSnapshot, RideStatus } from "../../realtime/types";
import {
  biggestChanges,
  dayClock,
  deltaMinutes,
  deltaWords,
  minutesText,
  shownMinutesBetween,
  zoneAbbr,
  type TimeChange,
} from "./rideFormat";

function Change({
  label,
  change,
}: {
  label: string;
  change: TimeChange | null;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {change ? `${minutesText(change.minutes)}, ${change.where}` : "None"}
      </dd>
    </div>
  );
}

/** A finished ride: how it ended, total time, biggest gain and loss. */
export default function RideResult({
  snapshot,
  status,
  nowMs,
  busy,
  onReopen,
  onDelete,
}: {
  snapshot: RideSnapshot;
  status: RideStatus;
  nowMs: number;
  busy: boolean;
  onReopen: () => void;
  onDelete: () => void;
}) {
  const last = snapshot.checkpoints.length - 1;
  const { latestIdx } = status;
  const cp = latestIdx === null ? null : snapshot.checkpoints[latestIdx];
  const st = latestIdx === null ? null : status.checkpoints[latestIdx];
  const delta = cp && st ? deltaMinutes(cp, st) : null;
  const at = st?.checkin?.departedAt ?? st?.checkin?.arrivedAt ?? null;

  const started = status.checkpoints[0].checkin?.departedAt;
  const finished = status.checkpoints[last].checkin?.arrivedAt;
  const plannedStart = snapshot.checkpoints[0].plannedDeparture;
  const plannedEnd = snapshot.checkpoints[last].plannedArrival;
  const { gain, loss } = biggestChanges(snapshot, status.checkpoints);

  return (
    <section className="ride-card" aria-label="Result">
      <div className="ride-kicker">Finished</div>
      {cp && at && delta !== null ? (
        <>
          <h3
            className={`ride-headline ${delta > 0 ? "ride-behind" : delta < 0 ? "ride-ahead" : ""}`}
          >
            {deltaWords(delta)}
          </h3>
          <p>
            {latestIdx === last ? "Finished" : `Last logged at ${cp.name},`}{" "}
            {dayClock(at, cp.timezone, new Date(nowMs).toISOString())}{" "}
            {zoneAbbr(at, cp.timezone)}
          </p>
          <dl className="ride-facts">
            {started && finished && plannedStart && plannedEnd && (
              <div>
                <dt>Total time</dt>
                <dd>
                  {minutesText(shownMinutesBetween(started, finished))} (plan{" "}
                  {minutesText(shownMinutesBetween(plannedStart, plannedEnd))})
                </dd>
              </div>
            )}
            <Change label="Biggest gain" change={gain} />
            <Change label="Biggest loss" change={loss} />
          </dl>
        </>
      ) : (
        <p>No times were logged.</p>
      )}
      <div className="ride-card-actions">
        <button
          type="button"
          className="ghost-btn"
          disabled={busy}
          onClick={onReopen}
        >
          Reopen
        </button>
        <button
          type="button"
          className="ghost-btn ghost-btn--danger"
          disabled={busy}
          onClick={onDelete}
        >
          <i className="fas fa-trash" aria-hidden="true" /> Delete
        </button>
      </div>
    </section>
  );
}
