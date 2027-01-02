import type { RideSnapshot, RideStatus } from "../../realtime/types";
import { staleHoursText, stopOf, warningText } from "./rideFormat";

/**
 * Directly under the ahead/behind status: a closed stop ahead that changes
 * what to buy now. Further affected stops are a link down to the list.
 */
export default function RideWarning({
  status,
  snapshot,
  onShowMore,
}: {
  status: RideStatus;
  snapshot: RideSnapshot;
  onShowMore: () => void;
}) {
  const { warning: w, moreAffected } = status;
  if (!w && moreAffected === 0) return null;
  if (!w)
    return (
      <p className="ride-more-only">
        <button type="button" className="ride-link-btn" onClick={onShowMore}>
          +{moreAffected} later {moreAffected === 1 ? "stop" : "stops"} closed
          or closing soon
        </button>
      </p>
    );
  const { title, body } = warningText(w, snapshot, status.latestIdx);
  const refs = [w.stockUpAt, ...w.closed, w.nextOpen];
  const stale = staleHoursText(refs.map((r) => r && stopOf(r, snapshot)));
  return (
    <section className="ride-warning" aria-label="Closed stops ahead">
      <h3>
        <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
        {title}
      </h3>
      <p>{body}</p>
      {stale && <p className="ride-stale">{stale}</p>}
      {moreAffected > 0 && (
        <button type="button" className="ride-link-btn" onClick={onShowMore}>
          +{moreAffected} more later
        </button>
      )}
    </section>
  );
}
