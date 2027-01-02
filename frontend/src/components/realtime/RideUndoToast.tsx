import { createPortal } from "react-dom";
import { useUndoCountdown } from "../../hooks/useUndoCountdown";
import type { Checkin } from "../../realtime/types";

const UNDO_MS = 10_000;
/** Matches the an-toast-out animation in App.css. */
const LEAVE_MS = 260;

/** A tap on a "now" button, and what it replaced. */
export interface LoggedTap {
  idx: number;
  before: Checkin | null;
  text: string;
}

/** After a time is logged with one tap: about 10 seconds to take it back. */
export default function RideUndoToast({
  tap,
  onUndo,
  onExpired,
}: {
  tap: LoggedTap | null;
  onUndo: (tap: LoggedTap) => void;
  onExpired: () => void;
}) {
  const { leaving, paused, bind } = useUndoCountdown(
    tap,
    UNDO_MS,
    LEAVE_MS,
    onExpired,
  );
  if (!tap) return null;
  return createPortal(
    <div
      className={`an-toast ride-toast${paused ? " undo-paused" : ""}${leaving ? " an-toast--leaving" : ""}`}
      role="status"
      {...bind}
    >
      <i className="fa-solid fa-check an-toast-icon" aria-hidden="true" />
      <span>{tap.text}</span>
      <button
        type="button"
        className="an-undo-btn ride-undo-btn"
        onClick={() => onUndo(tap)}
      >
        Undo
      </button>
      {/* Drains over the Undo window; stops while paused, starts over on a new tap. */}
      <span
        key={`${tap.idx}-${tap.text}`}
        className="undo-timer"
        style={{ animationDuration: `${UNDO_MS}ms` }}
        aria-hidden="true"
      />
    </div>,
    document.body,
  );
}
