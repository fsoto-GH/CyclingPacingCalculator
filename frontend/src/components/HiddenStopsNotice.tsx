import type { HiddenStop } from "../calculator/hiddenStops";

/**
 * Plan-wide note listing stops that are switched off but still hold
 * details, each a link to its split, with one button to clear them all.
 */
export function HiddenStopsNotice({
  stops,
  canUndo,
  onGoTo,
  onRemoveAll,
  onUndo,
}: {
  stops: HiddenStop[];
  /** True right after Remove all, to offer putting them back. */
  canUndo: boolean;
  onGoTo: (stop: HiddenStop) => void;
  onRemoveAll: () => void;
  onUndo: () => void;
}) {
  if (stops.length === 0) {
    if (!canUndo) return null;
    return (
      <div
        className="hidden-stops-notice hidden-stops-notice--undo"
        role="status"
      >
        <span>Hidden stop details removed.</span>
        <button
          type="button"
          className="undo-icon-btn"
          aria-label="Undo remove"
          title="Undo"
          onClick={onUndo}
        >
          <i className="fa-solid fa-arrow-rotate-left" aria-hidden="true" />
        </button>
      </div>
    );
  }
  const n = stops.length;
  return (
    <div className="hidden-stops-notice">
      <p className="hidden-stops-notice__title">
        <i className="fa-solid fa-eye-slash" aria-hidden="true" /> {n} hidden
        stop{n === 1 ? "" : "s"} still {n === 1 ? "has" : "have"} details saved
        in this plan
      </p>
      <ul className="hidden-stops-notice__list">
        {stops.map((s) => (
          <li key={`${s.segIdx}-${s.splitIdx}-${s.kind}`}>
            <button
              type="button"
              className="hidden-stops-notice__link"
              onClick={() => onGoTo(s)}
              title="Show this stop"
            >
              {s.where}
            </button>
            {" — "}
            {s.kind === "rest" ? "Rest stop" : "Intermediate stop"}:{" "}
            <span className="hidden-stops-notice__name">{s.stopName}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="ghost-btn hidden-stops-notice__remove"
        onClick={onRemoveAll}
      >
        <i className="fa-solid fa-eraser" aria-hidden="true" /> Remove{" "}
        {n === 1 ? "it" : `all ${n}`}
      </button>
    </div>
  );
}
