import type { RideConflictError } from "../../realtime/planUpdate";
import RideDialog from "./RideDialog";
import { checkpointCount } from "./rideFormat";

const WHAT_CHANGED = {
  start: "You changed the start time.",
  places: "You moved or removed a checkpoint you've already passed.",
  finished: "This changes the times or stops of a finished ride.",
};

/** Saving the plan would leave its ride with times that don't fit. */
export default function RideConflictDialog({
  conflict,
  planName,
  busy,
  onSaveCopy,
  onErase,
  onClose,
}: {
  conflict: RideConflictError;
  planName: string;
  busy: boolean;
  onSaveCopy: () => void;
  onErase: () => void;
  onClose: () => void;
}) {
  const { reason, loggedCount } = conflict;
  const times =
    loggedCount > 0 ? `, with times at ${checkpointCount(loggedCount)}` : "";
  return (
    <RideDialog title="This plan has a ride" onClose={onClose} locked={busy}>
      <p>
        {WHAT_CHANGED[reason]} {planName} already has a ride{times}, and it
        wouldn&apos;t fit the changed plan.
      </p>
      <p>
        <b>Save as a copy</b> keeps both. You&apos;ll be on the copy, which has
        no ride yet. The ride stays with the original plan.
      </p>
      <p>
        <b>Erase ride and update</b> deletes the ride
        {loggedCount > 0 && " and its times"} for good.
      </p>
      <div className="confirm-modal__actions ride-dialog-actions">
        <button
          type="button"
          className="ghost-btn"
          onClick={onClose}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="button"
          className="ghost-btn ghost-btn--danger"
          onClick={onErase}
          disabled={busy}
        >
          {busy ? "Updating…" : "Erase ride and update"}
        </button>
        <button
          type="button"
          className="action-btn action-btn-primary"
          data-autofocus
          onClick={onSaveCopy}
          disabled={busy}
        >
          Save as a copy
        </button>
      </div>
    </RideDialog>
  );
}
