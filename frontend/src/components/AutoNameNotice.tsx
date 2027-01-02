import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AutoNameItem } from "../calculator/autoName";
import { useUndoCountdown } from "../hooks/useUndoCountdown";

const UNDO_MS = 10000;
/** Matches the an-toast-out animation in App.css. */
const LEAVE_MS = 260;
const MAX_LISTED = 5;

function itemLabel(it: AutoNameItem): string {
  return it.kind === "segment"
    ? `Segment ${it.segIdx + 1}`
    : `Split ${it.segIdx + 1}.${(it.splitIdx ?? 0) + 1}`;
}

/**
 * Beside the Auto-Name button: a count of auto-names that no longer match
 * their places. It opens a small panel to rename, review or keep them, so
 * the page below never moves.
 */
export function AutoNameOutdatedBadge({
  outdated,
  onRename,
  onReview,
  onKeep,
  onDismiss,
}: {
  outdated: AutoNameItem[];
  onRename: () => void;
  onReview: () => void;
  onKeep: () => void;
  /** Hide the count until the list changes. */
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);

  // Closes on a click elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const n = outdated.length;
  if (n === 0) return null;
  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const title = `${n} auto-${n === 1 ? "name may be" : "names may be"} out of date`;

  return (
    <span className="an-outdated" ref={wrapRef}>
      <button
        type="button"
        className={`segments-toggle-btn an-outdated-btn${open ? " an-outdated-btn--open" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={title}
        title={title}
        onClick={() => setOpen((o) => !o)}
      >
        <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
        {n}
      </button>
      {open && (
        <div className="an-outdated-pop" role="dialog" aria-label={title}>
          <div className="an-notice-head">
            <strong>{title}</strong>
            <button
              type="button"
              className="an-notice-close"
              aria-label="Hide until something changes"
              title="Hide until something changes"
              onClick={act(onDismiss)}
            >
              ✕
            </button>
          </div>
          <span className="an-muted">
            A place at one end changed, or the numbering moved.
          </span>
          <ul className="an-notice-list">
            {outdated.slice(0, MAX_LISTED).map((it) => (
              <li key={it.id}>
                <span className="an-notice-item">{itemLabel(it)}</span>
                <span className="an-notice-old">{it.currentName}</span>
                <span aria-hidden="true">→</span>
                <span className="an-notice-new">{it.proposed}</span>
              </li>
            ))}
            {n > MAX_LISTED && (
              <li className="an-muted">and {n - MAX_LISTED} more</li>
            )}
          </ul>
          <div className="an-notice-actions">
            <button
              type="button"
              className="action-btn an-btn-ghost"
              onClick={act(onKeep)}
            >
              Keep current names
            </button>
            <button
              type="button"
              className="action-btn an-btn-ghost"
              onClick={act(onReview)}
            >
              Review in Auto-Name
            </button>
            <button
              type="button"
              className="action-btn action-btn-export"
              onClick={act(onRename)}
            >
              Rename {n}
            </button>
          </div>
        </div>
      )}
    </span>
  );
}

/**
 * After a rename: a message floating at the bottom of the screen with an
 * Undo button. A bar shows the time left, pausing while the pointer or
 * focus is on it; at the end it slides away.
 */
export function AutoNameUndoToast({
  renamedCount,
  onUndo,
  onUndoExpired,
}: {
  /** Names just changed; shows while set. */
  renamedCount: number | null;
  onUndo: () => void;
  onUndoExpired: () => void;
}) {
  const { leaving, paused, bind } = useUndoCountdown(
    renamedCount,
    UNDO_MS,
    LEAVE_MS,
    onUndoExpired,
  );
  if (renamedCount === null) return null;

  const cls = ["an-toast"];
  if (paused) cls.push("undo-paused");
  if (leaving) cls.push("an-toast--leaving");
  return createPortal(
    <div className={cls.join(" ")} role="status" {...bind}>
      <i className="fa-solid fa-tags an-toast-icon" aria-hidden="true" />
      <span>
        Renamed {renamedCount} {renamedCount === 1 ? "item" : "items"}.
      </span>
      <button
        type="button"
        className="an-undo-btn"
        aria-label="Undo rename"
        title="Undo"
        onClick={onUndo}
      >
        <i className="fa-solid fa-arrow-rotate-left" aria-hidden="true" />
      </button>
      {/* Drains over the Undo window; stops while paused. */}
      <span
        className="undo-timer"
        style={{ animationDuration: `${UNDO_MS}ms` }}
        aria-hidden="true"
      />
    </div>,
    document.body,
  );
}
