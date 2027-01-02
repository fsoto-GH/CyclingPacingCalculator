import { useEffect, useRef } from "react";
import type { CourseForm as CourseFormState } from "../types";
import { TitleWithHelp } from "./HelpLink";

export interface ExampleEntry {
  name: string;
  description: string;
  form: CourseFormState;
  /** URL of a bundled GPX file to load alongside this example (relative to app root). */
  gpxUrl?: string;
  url_name: string; // if supplied via url query param, this example will be auto-loaded on app start
}

interface ExampleModalProps {
  open: boolean;
  onClose: () => void;
  examples: ExampleEntry[];
  onSelect: (form: CourseFormState, gpxUrl?: string, urlName?: string) => void;
}

export default function ExampleModal({
  open,
  onClose,
  examples,
  onSelect,
}: ExampleModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  function handleSelect(
    form: CourseFormState,
    gpxUrl?: string,
    urlName?: string,
  ) {
    onSelect(form, gpxUrl, urlName);
    onClose();
  }

  return (
    <dialog ref={dialogRef} className="legend-modal" onClose={onClose}>
      <div className="legend-header">
        <TitleWithHelp help="examples">
          <h2>Load an Example</h2>
        </TitleWithHelp>
        <button className="legend-close" onClick={onClose} aria-label="Close">
          <i className="fas fa-times" />
        </button>
      </div>
      <div className="legend-body">
        <div className="example-list">
          {examples.map((ex, i) => (
            <div key={i} className="example-card">
              <div className="example-card-info">
                <strong>{ex.name}</strong>
                <p>{ex.description}</p>
              </div>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => handleSelect(ex.form, ex.gpxUrl, ex.url_name)}
              >
                Load
              </button>
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}
