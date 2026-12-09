import { useEffect, useState } from "react";
import type { IntermediateRestStopForm, RestStopForm } from "../types";
import { isHiddenWithDetails } from "../calculator/hiddenStops";

const UNDO_MS = 8000;

/**
 * Under a switched-off stop that still holds details: says so, and clears
 * them in one click with a short Undo.
 */
export function HiddenStopHint<T extends RestStopForm | IntermediateRestStopForm>({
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

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  if (undo && !value.enabled) {
    return (
      <div className="rs-hidden-hint" role="status">
        Details cleared{" "}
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
