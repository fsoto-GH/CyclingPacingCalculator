import type { SyncState } from "../../realtime/types";
import { syncText } from "./rideFormat";

const ICON: Record<SyncState["kind"], string> = {
  synced: "fa-check",
  pending: "fa-cloud-arrow-up",
  sending: "fa-rotate",
  error: "fa-triangle-exclamation",
};

/** Whether the logged times have reached the server, with a retry. */
export default function SyncStatus({
  sync,
  onRetry,
}: {
  sync: SyncState;
  onRetry: () => void;
}) {
  return (
    <div className={`ride-sync ride-sync--${sync.kind}`}>
      <span>
        <i className={`fa-solid ${ICON[sync.kind]}`} aria-hidden="true" />{" "}
        {syncText(sync)}
      </span>
      {(sync.kind === "pending" || sync.kind === "error") && (
        <button type="button" className="ride-link-btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
