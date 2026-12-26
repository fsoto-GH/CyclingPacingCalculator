import { useMemo, useState } from "react";
import { useRides } from "../../realtime/useRides";
import type { RideSnapshot } from "../../realtime/types";
import { CalcError } from "../../calculator/courseProcessor";
import { clock, zoneAbbr } from "./rideFormat";
import RideDialog from "./RideDialog";
import { messageOf } from "./errorMessage";

export interface StartRideDialogProps {
  open: boolean;
  userId: string | null;
  defaultName: string;
  /** Builds the checkpoints from the plan as it is now. May throw. */
  buildSnapshot: () => RideSnapshot;
  sourcePlanId: string | null;
  onClose: () => void;
  onStarted: (rideId: string) => void;
}

export default function StartRideDialog(props: StartRideDialogProps) {
  // Mounted only while open, so each opening starts from the current plan.
  return props.open ? <StartRideForm {...props} /> : null;
}

function buildError(err: unknown): string {
  if (err instanceof CalcError && err.validationErrors.length > 0)
    return err.validationErrors.join(" ");
  return "This plan can't be calculated, so a ride can't be started from it.";
}

/** "14 hours" or "531 days" for a start more than 12 hours ago, else null. */
function longAgo(ms: number): string | null {
  const hours = Math.floor(ms / 3_600_000);
  if (ms <= 12 * 3_600_000) return null;
  return hours < 48 ? `${hours} hours` : `${Math.floor(hours / 24)} days`;
}

function StartRideForm({
  userId,
  defaultName,
  buildSnapshot,
  sourcePlanId,
  onClose,
  onStarted,
}: StartRideDialogProps) {
  const { startRide } = useRides(userId);
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What the ride will hold, worked out once when the dialog opens. It is
  // built again on Start, so the ride is always frozen at that moment.
  const [preview] = useState<{ snapshot?: RideSnapshot; error?: string }>(() => {
    try {
      return { snapshot: buildSnapshot() };
    } catch (err) {
      return { error: buildError(err) };
    }
  });
  const start = preview.snapshot?.checkpoints[0];
  const [startedAgo] = useState(() =>
    start?.plannedDeparture ? longAgo(Date.now() - Date.parse(start.plannedDeparture)) : null,
  );
  const untimed = useMemo(
    () =>
      preview.snapshot?.checkpoints.filter(
        (cp) => cp.intermediateStop && !cp.intermediateStop.plannedEta,
      ).length ?? 0,
    [preview.snapshot],
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim() || !preview.snapshot) return;
    setBusy(true);
    setError(null);
    let snapshot: RideSnapshot;
    try {
      snapshot = buildSnapshot();
    } catch (err) {
      setError(buildError(err));
      setBusy(false);
      return;
    }
    try {
      const ride = await startRide({ name: name.trim(), sourcePlanId, snapshot });
      onStarted(ride.id);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <RideDialog title="Start ride" onClose={onClose} locked={busy}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="ride-name">Name</label>
          <input
            id="ride-name"
            type="text"
            value={name}
            maxLength={255}
            required
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {start?.plannedDeparture && preview.snapshot && (
          <dl className="ride-facts">
            <div>
              <dt>Planned start</dt>
              <dd>
                {new Date(start.plannedDeparture).toLocaleDateString("en-US", {
                  timeZone: start.timezone,
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
                , {clock(start.plannedDeparture, start.timezone)}{" "}
                {zoneAbbr(start.plannedDeparture, start.timezone)}
              </dd>
            </div>
            <div>
              <dt>Checkpoints</dt>
              <dd>{preview.snapshot.checkpoints.length - 1}</dd>
            </div>
          </dl>
        )}
        {startedAgo && (
          <p className="ride-note" role="status">
            <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
            This plan started {startedAgo} ago, so everything will show as
            overdue. Change the start time on the Course tab first.
          </p>
        )}
        <p className="ride-muted">
          The ride keeps a copy of the plan as it is now. Later edits to the
          plan won&apos;t change it.
        </p>
        {untimed > 0 && (
          <p className="ride-note">
            <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
            {untimed} {untimed === 1 ? "stop" : "stops"} along the way can&apos;t
            be timed. Load the route first to see when you reach{" "}
            {untimed === 1 ? "it" : "them"}.
          </p>
        )}
        {(preview.error ?? error) && (
          <p className="field-error" role="alert">
            {preview.error ?? error}
          </p>
        )}
        <div className="confirm-modal__actions ride-dialog-actions">
          <button type="button" className="ghost-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="action-btn action-btn-primary"
            disabled={busy || !name.trim() || !preview.snapshot}
          >
            {busy ? "Starting…" : "Start ride"}
          </button>
        </div>
      </form>
    </RideDialog>
  );
}
