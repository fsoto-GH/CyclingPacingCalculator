import { useEffect, useRef } from "react";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" for a choice that loses something. */
  tone?: "danger" | "primary";
  /** A third choice, between the two. */
  other?: { label: string; onSelect: () => void };
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Continue",
  cancelLabel = "Cancel",
  tone = "danger",
  other,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal confirm-modal"
      onClose={onCancel}
    >
      <div className="legend-header">
        <h2>{title}</h2>
        <button className="legend-close" onClick={onCancel} aria-label="Close">
          <i className="fas fa-times" />
        </button>
      </div>
      <div className="legend-body">
        <p className="confirm-modal__message">{message}</p>
        <div className="confirm-modal__actions">
          <button type="button" className="ghost-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          {other && (
            <button
              type="button"
              className="ghost-btn"
              onClick={other.onSelect}
            >
              {other.label}
            </button>
          )}
          <button
            type="button"
            className={`ghost-btn ${tone === "danger" ? "confirm-modal__confirm-btn" : "ghost-btn--primary"}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
