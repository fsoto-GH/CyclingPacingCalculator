import { applyUpdate, useUpdateReady } from "../pwa";

/** Says that a new version is stored, with a button to switch to it. */
export default function UpdateNotice() {
  if (!useUpdateReady()) return null;
  return (
    <div className="gpx-file-field" role="status">
      <div className="gpx-file-meta">
        <span className="gpx-file-label">
          <i className="fa-solid fa-arrows-rotate" aria-hidden="true" /> New
          version ready
        </span>
        <span className="gpx-file-stats">
          Your current plan stays as it is.
        </span>
      </div>
      <button type="button" className="ghost-btn" onClick={applyUpdate}>
        Reload
      </button>
    </div>
  );
}
