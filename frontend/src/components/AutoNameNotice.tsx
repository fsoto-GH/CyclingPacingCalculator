import { useEffect, useRef, useState } from "react";
import type { AutoNameItem } from "../calculator/autoName";

const UNDO_MS = 10000;
/** Matches the an-roll-up animation in App.css. */
const LEAVE_MS = 320;
const MAX_LISTED = 5;

function itemLabel(it: AutoNameItem): string {
  return it.kind === "segment"
    ? `Segment ${it.segIdx + 1}`
    : `Split ${it.segIdx + 1}.${(it.splitIdx ?? 0) + 1}`;
}

/**
 * Above the segments: auto-names that no longer match their places, with one
 * click to rename, review or keep them; after a rename, a short Undo.
 */
export function AutoNameNotice({
  outdated,
  renamedCount,
  onRename,
  onReview,
  onKeep,
  onDismiss,
  onUndo,
  onUndoExpired,
}: {
  outdated: AutoNameItem[];
  /** Names just changed; shows Undo while set. */
  renamedCount: number | null;
  onRename: () => void;
  onReview: () => void;
  onKeep: () => void;
  onDismiss: () => void;
  onUndo: () => void;
  onUndoExpired: () => void;
}) {
  // The Undo window pauses while the pointer or focus is on the banner; when
  // it runs out the banner rolls up, then clears.
  const [leaving, setLeaving] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const remaining = useRef(UNDO_MS);
  useEffect(() => {
    remaining.current = UNDO_MS;
    setLeaving(false);
  }, [renamedCount]);
  useEffect(() => {
    if (renamedCount === null || paused || leaving) return;
    const started = Date.now();
    const t = setTimeout(() => setLeaving(true), remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [renamedCount, paused, leaving]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(onUndoExpired, LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving, onUndoExpired]);

  if (renamedCount !== null) {
    const cls = ["an-notice", "an-notice--done"];
    if (paused) cls.push("an-notice--paused");
    if (leaving) cls.push("an-notice--leaving");
    return (
      <div
        className={cls.join(" ")}
        role="status"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      >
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
          className="an-undo-timer"
          style={{ animationDuration: `${UNDO_MS}ms` }}
          aria-hidden="true"
        />
      </div>
    );
  }
  if (outdated.length === 0) return null;

  const n = outdated.length;
  return (
    <div className="an-notice" role="status">
      <div className="an-notice-head">
        <strong>
          {n} auto-{n === 1 ? "name may be" : "names may be"} out of date
        </strong>
        <span className="an-muted">
          A place at one end changed, or the numbering moved.
        </span>
        <button
          type="button"
          className="an-notice-close"
          aria-label="Hide until something changes"
          title="Hide until something changes"
          onClick={onDismiss}
        >
          ✕
        </button>
      </div>
      <ul className="an-notice-list">
        {outdated.slice(0, MAX_LISTED).map((it) => (
          <li key={it.id}>
            <span className="an-notice-item">{itemLabel(it)}</span>
            <span className="an-notice-old">{it.currentName}</span>
            <span aria-hidden="true">→</span>
            <span className="an-notice-new">{it.proposed}</span>
          </li>
        ))}
        {n > MAX_LISTED && <li className="an-muted">and {n - MAX_LISTED} more</li>}
      </ul>
      <div className="an-notice-actions">
        <button type="button" className="action-btn an-btn-ghost" onClick={onKeep}>
          Keep current names
        </button>
        <button type="button" className="action-btn an-btn-ghost" onClick={onReview}>
          Review in Auto-Name
        </button>
        <button type="button" className="action-btn action-btn-export" onClick={onRename}>
          Rename {n}
        </button>
      </div>
    </div>
  );
}
