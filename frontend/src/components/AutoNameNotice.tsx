import { useEffect } from "react";
import type { AutoNameItem } from "../calculator/autoName";

const UNDO_MS = 10000;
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
  useEffect(() => {
    if (renamedCount === null) return;
    const t = setTimeout(onUndoExpired, UNDO_MS);
    return () => clearTimeout(t);
  }, [renamedCount, onUndoExpired]);

  if (renamedCount !== null) {
    return (
      <div className="an-notice an-notice--done" role="status">
        <span>
          Renamed {renamedCount} {renamedCount === 1 ? "item" : "items"}.
        </span>
        <button type="button" className="an-link-btn" onClick={onUndo}>
          Undo
        </button>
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
