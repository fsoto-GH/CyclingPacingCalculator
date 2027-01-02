import { useState } from "react";
import { useUndoCountdown } from "../hooks/useUndoCountdown";
import type { IntermediateRestStopForm, RestStopForm } from "../types";
import { isHiddenWithDetails } from "../calculator/hiddenStops";

const UNDO_MS = 8000;
/** Matches the undo-fade-out animation in App.css. */
const LEAVE_MS = 250;

/**
 * Under a switched-off stop that still holds details: says so, and clears
 * them in one click with a short Undo.
 */
export function HiddenStopHint<
  T extends RestStopForm | IntermediateRestStopForm,
>({
  value,
  empty,
  onChange,
  note = "Hidden — details kept",
}: {
  value: T;
  /** A cleared stop. */
  empty: () => T;
  onChange: (next: T) => void;
  note?: string;
}) {
  const [undo, setUndo] = useState<T | null>(null);

  // Pauses while the pointer or focus is on the note; fades out at the end.
  const { leaving, paused, bind } = useUndoCountdown(
    undo,
    UNDO_MS,
    LEAVE_MS,
    () => setUndo(null),
  );

  if (undo && !value.enabled) {
    return (
      <div
        className={`rs-hidden-hint rs-hidden-hint--undo${paused ? " undo-paused" : ""}${
          leaving ? " rs-hidden-hint--leaving" : ""
        }`}
        role="status"
        {...bind}
      >
        <span>Details cleared</span>
        <button
          type="button"
          className="undo-icon-btn"
          aria-label="Undo clear"
          title="Undo"
          onClick={() => {
            onChange(undo);
            setUndo(null);
          }}
        >
          <i className="fa-solid fa-arrow-rotate-left" aria-hidden="true" />
        </button>
        <span
          className="undo-timer"
          style={{ animationDuration: `${UNDO_MS}ms` }}
          aria-hidden="true"
        />
      </div>
    );
  }
  if (!isHiddenWithDetails(value)) return null;
  const label = value.name.trim() || value.address.trim();
  return (
    <div className="rs-hidden-hint">
      <i className="fa-solid fa-eye-slash" aria-hidden="true" /> {note}
      {label && (
        <>
          {" "}
          (<span className="rs-hidden-hint__name">{label}</span>)
        </>
      )}{" "}
      ·{" "}
      <button
        type="button"
        className="rs-hidden-hint__btn"
        onClick={() => {
          setUndo(value);
          onChange(empty());
        }}
      >
        Clear
      </button>
    </div>
  );
}
