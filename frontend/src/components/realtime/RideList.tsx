import { useState } from "react";
import type { RideSummaryDto } from "../../realtime/types";
import ConfirmModal from "../ConfirmModal";
import { messageOf } from "./errorMessage";
import RideDialog from "./RideDialog";

export interface RideListProps {
  rides: RideSummaryDto[] | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onGoToRaceSheet: () => void;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

export default function RideList({
  rides,
  loading,
  error,
  onRefresh,
  onOpen,
  onRename,
  onDelete,
  onGoToRaceSheet,
}: RideListProps) {
  const [renaming, setRenaming] = useState<RideSummaryDto | null>(null);
  const [deleting, setDeleting] = useState<RideSummaryDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const remove = async (ride: RideSummaryDto) => {
    setDeleting(null);
    setBusy(true);
    setDeleteError(null);
    try {
      await onDelete(ride.id);
    } catch (err) {
      setDeleteError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ride-tab">
      <div className="ride-head">
        <h2 className="ride-name">Rides</h2>
        <button
          type="button"
          className="gpx-refresh-btn"
          onClick={onRefresh}
          disabled={loading}
          title="Refresh rides"
          aria-label="Refresh rides"
        >
          <i className={`fas fa-rotate${loading ? " fa-spin" : ""}`} />
        </button>
      </div>

      {(error || deleteError) && (
        <div className="error-banner ride-error" role="alert">
          <p className="ride-error-text">{deleteError ?? error}</p>
          {!deleteError && (
            <button type="button" className="ghost-btn" onClick={onRefresh}>
              Try again
            </button>
          )}
        </div>
      )}

      {rides === null ? (
        !error && (
          <div className="map-loading" role="status">
            Loading rides…
          </div>
        )
      ) : rides.length === 0 ? (
        !error && (
          <div className="projections-empty ride-empty">
            <i className="fas fa-stopwatch" aria-hidden="true" />
            <p>
              No rides yet. When you&apos;re ready to go, use <b>Start ride</b> on
              the Race Sheet. It copies the plan&apos;s checkpoints here so you can
              log your times against them.
            </p>
            <button type="button" className="ghost-btn" onClick={onGoToRaceSheet}>
              Go to Race Sheet
            </button>
          </div>
        )
      ) : (
        <ul className="example-list ride-rides">
          {rides.map((r) => (
            <li key={r.id} className="example-card">
              <div className="example-card-info">
                <strong className="race-plan-title">{r.name}</strong>
                <p className="gpx-search-meta">
                  {/* As on the card, the start isn't counted. */}
                  {r.finished_at ? `Finished ${day(r.finished_at)}` : `Created ${day(r.created_at)}`}
                  {" · "}
                  {Math.max(0, r.logged_count - 1)} of {r.checkpoint_count - 1} logged
                </p>
              </div>
              <div className="race-plan-actions">
                <button type="button" className="ghost-btn" aria-label={`Open ${r.name}`} onClick={() => onOpen(r.id)}>
                  Open
                </button>
                <button type="button" className="ghost-btn" aria-label={`Rename ${r.name}`} onClick={() => setRenaming(r)}>
                  Rename
                </button>
                <button
                  type="button"
                  className="ghost-btn race-plan-delete-btn"
                  aria-label={`Delete ${r.name}`}
                  title="Delete ride"
                  disabled={busy}
                  onClick={() => setDeleting(r)}
                >
                  <i className="fas fa-trash" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {renaming && (
        <RenameDialog
          ride={renaming}
          onRename={onRename}
          onClose={() => setRenaming(null)}
        />
      )}
      <ConfirmModal
        open={deleting !== null}
        title="Delete ride?"
        message={`"${deleting?.name ?? ""}" and its logged times will be deleted for good. The plan it came from isn't affected.`}
        confirmLabel="Delete"
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

function RenameDialog({
  ride,
  onRename,
  onClose,
}: {
  ride: RideSummaryDto;
  onRename: (id: string, name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(ride.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onRename(ride.id, name.trim());
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  return (
    <RideDialog title="Rename ride" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="ride-rename">Name</label>
          <input
            id="ride-rename"
            type="text"
            value={name}
            maxLength={255}
            data-autofocus
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-modal__actions ride-dialog-actions">
          <button type="button" className="ghost-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="action-btn action-btn-primary"
            disabled={busy || !name.trim()}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </RideDialog>
  );
}
