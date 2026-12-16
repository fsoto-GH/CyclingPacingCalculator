import { useEffect, useRef, useState, type ReactNode } from "react";

export interface OverflowItem {
  key: string;
  label: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  title?: string;
  /** Colour family, matching the desktop button (reset, import, save, forecast). */
  tone?: string;
}

/**
 * The "⋯" button of the course header on a phone: holds the actions that
 * don't get a fixed slot. Lists only what the current tab offers.
 */
export function HeaderOverflowMenu({ items }: { items: OverflowItem[] }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="hdr-overflow" ref={rootRef}>
      <button
        type="button"
        className="segments-toggle-btn hdr-overflow-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        title="More actions"
        disabled={items.length === 0}
        onClick={() => setOpen((o) => !o)}
      >
        <i className="fa-solid fa-ellipsis" />
      </button>
      {open && (
        <div className="hdr-overflow-menu" role="menu">
          {items.map((it) => (
            <button
              key={it.key}
              type="button"
              role="menuitem"
              className={`hdr-overflow-item${it.tone ? ` hdr-overflow-item--${it.tone}` : ""}`}
              disabled={it.disabled}
              title={it.title}
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
