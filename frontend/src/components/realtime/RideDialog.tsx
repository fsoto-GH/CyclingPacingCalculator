import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * The app's modal dialog, open for as long as it is mounted. Escape and the
 * close button both call `onClose`, unless it is `locked` while a request
 * runs. A field marked `data-autofocus` gets the focus.
 */
export default function RideDialog({
  title,
  onClose,
  locked = false,
  children,
}: {
  title: string;
  onClose: () => void;
  locked?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.open) el.showModal();
    // After showModal, which puts the focus on the first button itself.
    el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      // Closing first hands the focus back to the button that opened it.
      if (el.open) el.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="legend-modal confirm-modal ride-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (locked) e.preventDefault();
      }}
      onClose={() => {
        if (ref.current?.open) return;
        // Browsers let a second Escape through whatever onCancel says.
        if (locked) ref.current?.showModal();
        else onClose();
      }}
    >
      <div className="legend-header">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="legend-close"
          onClick={onClose}
          disabled={locked}
          aria-label="Close"
        >
          <i className="fas fa-times" />
        </button>
      </div>
      <div className="legend-body">{children}</div>
    </dialog>
  );
}
