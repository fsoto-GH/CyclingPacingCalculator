import { findPlace, placeOf } from "../../realtime/ridePlan";
import type { StrayTime } from "../../realtime/rideStore";
import type { RideSnapshot } from "../../realtime/types";
import { clockFrom } from "./rideFormat";

/** The zone of the checkpoint closest to a place that isn't in the ride. */
function timezoneNear(snapshot: RideSnapshot, km: number): string {
  const away = (idx: number) => Math.abs(placeOf(snapshot, idx).km - km);
  const nearest = snapshot.checkpoints.reduce(
    (best, _, idx) => (away(idx) < away(best) ? idx : best),
    0,
  );
  return snapshot.checkpoints[nearest].timezone;
}

/**
 * Times that no longer have a checkpoint, because the plan changed on another
 * device before they were sent. Nothing waits for an answer: the ride goes on
 * around them.
 */
export default function StrayTimes({
  strays,
  snapshot,
  nowMs,
  onUse,
  onDiscard,
}: {
  strays: StrayTime[];
  /** With place names. */
  snapshot: RideSnapshot;
  nowMs: number;
  onUse: (stray: StrayTime, idx: number) => void;
  onDiscard: (stray: StrayTime) => void;
}) {
  const nowIso = new Date(nowMs).toISOString();
  return strays.map((stray) => {
    const { key, place, arrivedAt, departedAt, nearIdx } = stray;
    const zone = timezoneNear(snapshot, place.km);
    const times = [
      arrivedAt && `arrived ${clockFrom(arrivedAt, zone, nowIso)}`,
      departedAt &&
        `${place.kind === "start" ? "started" : "left"} ${clockFrom(departedAt, zone, nowIso)}`,
    ].filter(Boolean);
    const isInPlan = findPlace(snapshot, place, nearIdx ?? 0) !== null;
    return (
      <section
        key={key}
        className="ride-warning"
        aria-label={`Unused time, ${place.name}`}
      >
        <h3>
          <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" />{" "}
          {place.name}: {times.join(", ")}
        </h3>
        <p>
          {isInPlan
            ? "You logged this in the plan's earlier ride, which was deleted."
            : "The plan changed, and this checkpoint isn't in it any more."}{" "}
          The time is kept on this device only.
        </p>
        <div className="ride-card-actions">
          {nearIdx !== null && (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => onUse(stray, nearIdx)}
            >
              Use for {snapshot.checkpoints[nearIdx].name}
            </button>
          )}
          <button
            type="button"
            className="ghost-btn"
            onClick={() => onDiscard(stray)}
          >
            Discard
          </button>
        </div>
      </section>
    );
  });
}
