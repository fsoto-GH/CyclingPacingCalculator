import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FieldErrorContext } from "./FieldError";

export type TransitPanelTab = "transit" | "stop" | "results";

/** What the layout hands the map so its stop list lands in the Results tab. */
export interface TransitListProps {
  listPlacement: "external";
  listHost: HTMLElement | null;
  onResultsChange: (count: number | null) => void;
  onShowList: () => void;
  onStopPicked: () => void;
}

interface Props {
  /** Field id prefix, e.g. seg2; stop fields use `${prefix}-transit-rs`. */
  prefix: string;
  transitFields: ReactNode;
  stopFields: ReactNode;
  /** 1 when the rest stop is on, for the Stop tab's badge. */
  stopSet: number;
  /** The map, or null when there is no GPX track to draw. */
  renderMap: ((list: TransitListProps) => ReactNode) | null;
}

/**
 * A transit leg laid out like a split: a tabbed side panel (Transit, Stop and,
 * once the map has search results, Results) beside the map. Without a map the
 * panel is shown alone; on a narrow container the map stacks below it.
 */
export default function TransitLegLayout({
  prefix,
  transitFields,
  stopFields,
  stopSet,
  renderMap,
}: Props) {
  const [tab, setTab] = useState<TransitPanelTab>("transit");
  const [resultsCount, setResultsCount] = useState<number | null>(null);
  const [resultsHost, setResultsHost] = useState<HTMLDivElement | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 900,
  );
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (document.fullscreenElement) return;
      setIsNarrow(entry.contentRect.width < 700);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [colWidth, setColWidth] = useState(380);
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    function onMove(e: MouseEvent) {
      const d = dragRef.current;
      if (!d) return;
      setColWidth(Math.min(539, Math.max(350, d.width + e.clientX - d.x)));
    }
    function onUp() {
      dragRef.current = null;
      handleRef.current?.classList.remove("active");
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
  }, []);

  const fieldErrors = useContext(FieldErrorContext);
  const tabErrors = useMemo(() => {
    let transit = false;
    let stop = false;
    for (const key of Object.keys(fieldErrors)) {
      if (!key.startsWith(`${prefix}-`)) continue;
      if (key.startsWith(`${prefix}-transit-rs`)) stop = true;
      else if (
        key.startsWith(`${prefix}-transit-`) ||
        key === `${prefix}-sleep-time`
      )
        transit = true;
    }
    return { transit, stop };
  }, [fieldErrors, prefix]);

  const resultsAvailable = renderMap !== null && resultsCount !== null;
  const activeTab: TransitPanelTab =
    tab === "results" && !resultsAvailable ? "stop" : tab;

  const tabButton = (
    t: TransitPanelTab,
    label: string,
    badge: number | null,
    hasError: boolean,
  ) => (
    <button
      type="button"
      role="tab"
      id={`${prefix}-ttab-${t}`}
      aria-selected={activeTab === t}
      aria-controls={`${prefix}-tpanel`}
      className={`split-panel-tab${activeTab === t ? " split-panel-tab--active" : ""}`}
      onClick={() => setTab(t)}
    >
      {label}
      {badge !== null && badge > 0 && (
        <span className="split-panel-tab-badge">{badge}</span>
      )}
      {hasError && (
        <span
          className="split-panel-tab-error"
          title="This tab has a field to fix"
          aria-label="has errors"
        />
      )}
    </button>
  );

  const panel = (
    <div className="split-panel">
      <div className="split-panel-tabs" role="tablist">
        {tabButton("transit", "Transit", null, tabErrors.transit)}
        {tabButton("stop", "Stop", stopSet, tabErrors.stop)}
        {resultsAvailable &&
          tabButton("results", "Results", resultsCount, false)}
      </div>
      <div
        id={`${prefix}-tpanel`}
        role="tabpanel"
        aria-labelledby={`${prefix}-ttab-${activeTab}`}
        className={`split-panel-body split-panel-body--${activeTab}`}
      >
        {/* Same stacking as the split panel: both panes share one grid cell
            so the panel keeps the taller one's height. */}
        <div
          className={`split-panel-pane split-panel-pane--split${activeTab === "transit" ? " split-panel-pane--active" : ""}`}
          aria-hidden={activeTab !== "transit"}
        >
          {transitFields}
        </div>
        <div
          className={`split-panel-pane${activeTab === "stop" ? " split-panel-pane--active" : ""}`}
          aria-hidden={activeTab !== "stop"}
        >
          {stopFields}
        </div>
        {activeTab === "results" && (
          <div ref={setResultsHost} className="split-panel-results" />
        )}
      </div>
    </div>
  );

  if (!renderMap) {
    return (
      <div ref={rootRef} className="split-body transit-leg">
        {panel}
      </div>
    );
  }

  const map = renderMap({
    listPlacement: "external",
    listHost: activeTab === "results" ? resultsHost : null,
    onResultsChange: (count) => {
      setResultsCount(count);
      if (count !== null) setTab("results");
    },
    onShowList: () => setTab("results"),
    onStopPicked: () => setTab("stop"),
  });

  return (
    <div
      ref={rootRef}
      className={`split-two-pane transit-leg${isNarrow ? " split-two-pane--stacked" : ""}`}
    >
      <div
        className="split-form-col"
        style={isNarrow ? undefined : { width: colWidth }}
      >
        {panel}
      </div>
      {!isNarrow && (
        <div
          ref={handleRef}
          className="split-resize-handle"
          onMouseDown={(e) => {
            dragRef.current = { x: e.clientX, width: colWidth };
            handleRef.current?.classList.add("active");
            e.preventDefault();
          }}
        />
      )}
      <div className="split-map-col">{map}</div>
    </div>
  );
}
