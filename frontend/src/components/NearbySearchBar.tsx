import { useEffect, useRef, useState } from "react";
import type { StopSearchMode } from "../amenityContext";
import { WARN_INDEX, fmtStep, stepsForUnit } from "../calculator/searchRadius";
import {
  describeSearch,
  describeTypes,
  type StopSearchAnchorKind,
  type StopSearchAnchorOption,
  type StopSearchCriteria,
  type StopSearchPanel,
  type StopSearchWhere,
} from "../calculator/stopSearchSummary";
import {
  sameSearch,
  type RecentStopSearch,
} from "../calculator/recentStopSearches";
import { STOP_CATEGORY_BY_KEY } from "../calculator/stopCategories";
import type { UnitSystem } from "../types";
import { StopTypeChecks } from "./StopTypeChecks";

interface NearbySearchBarProps extends StopSearchCriteria {
  unitSystem: UnitSystem;
  onModeChange: (mode: StopSearchMode) => void;
  onTypesChange: (types: Set<string>) => void;
  onTextChange: (text: string) => void;
  onRadiusChange: (radiusM: number) => void;
  onWhereChange: (where: StopSearchWhere) => void;
  /** Text search needs Google Places. */
  canText: boolean;
  /** Along-the-split search needs Google Places and a signed-in rider. */
  canAlong: boolean;
  googlePlaces: boolean;
  loading: boolean;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  panel: StopSearchPanel;
  onPanelChange: (panel: StopSearchPanel) => void;
  /** Lays the bar out for a narrow map. */
  narrow: boolean;
  /**
   * Docks the bar as a strip across the top of the map pane instead of
   * floating it over the map. Its height is published on the map canvas as
   * --nsb-dock-h so controls on the map can sit below it.
   */
  docked?: boolean;
  onSearch: () => void;
  /** The radius option under the pointer, to draw on the map; null when none. */
  onPreviewRadius?: (radiusM: number | null) => void;
  /** The search-point menu's choices, and the one in use. */
  anchorOptions: StopSearchAnchorOption[];
  anchorKind: StopSearchAnchorKind;
  onAnchorChange: (kind: StopSearchAnchorKind) => void;
  /**
   * Where Along this split can start, and the one in use. "end" stands for
   * the whole split.
   */
  alongOptions?: StopSearchAnchorOption[];
  alongKind?: StopSearchAnchorKind;
  /** Starts picking a search point on the route. */
  onPickPoint?: () => void;
  /**
   * Changes each time the map asks the rider to type: the text box then
   * takes the focus and briefly glows.
   */
  focusTextRequest?: number;
  /** Recent searches on this device, newest first. */
  recentSearches: RecentStopSearch[];
  onRecent: (search: RecentStopSearch) => void;
  onClearRecent: () => void;
  /** Starred searches from the user settings, in the order saved. */
  savedSearches: RecentStopSearch[];
  /** Whether the bar's current search is one of them. */
  currentSaved: boolean;
  /** True when no more searches can be saved. */
  savedFull: boolean;
  onToggleSave: () => void;
  onRemoveSaved: (search: RecentStopSearch) => void;
}

function searchLabel(r: RecentStopSearch): string {
  return r.mode === "text" ? (r.text ?? "") : describeTypes(new Set(r.types));
}

function searchTitle(r: RecentStopSearch): string {
  return r.mode === "text"
    ? `“${r.text ?? ""}”`
    : (r.types ?? [])
        .map((t) => STOP_CATEGORY_BY_KEY[t]?.label ?? t)
        .join(", ");
}

function searchChipKey(r: RecentStopSearch): string {
  return `${r.mode}:${r.text ?? ""}:${(r.types ?? []).join(",")}`;
}

/**
 * The stop search bar on a split's map. Expanded, it edits the criteria
 * (stop types or text, radius, around a point or along the split); collapsed,
 * it is a pill that still says what the search looks for.
 */
export default function NearbySearchBar(props: NearbySearchBarProps) {
  const {
    unitSystem,
    mode,
    types,
    text,
    radiusM,
    where,
    anchorLabel,
    alongLabel,
    canText,
    canAlong,
    googlePlaces,
    loading,
    expanded,
    panel,
    narrow,
    docked = false,
  } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    const canvas = el?.parentElement;
    if (!docked || !el || !canvas) return;
    const publish = () =>
      canvas.style.setProperty("--nsb-dock-h", `${el.offsetHeight}px`);
    publish();
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(publish);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      canvas.style.removeProperty("--nsb-dock-h");
    };
  }, [docked, expanded]);
  const anchorClass = `nsb-anchor${narrow ? " nsb-anchor--narrow" : ""}${docked ? " nsb-anchor--docked" : ""}`;
  const textRef = useRef<HTMLInputElement>(null);
  const [textGlow, setTextGlow] = useState(false);
  const { focusTextRequest } = props;
  useEffect(() => {
    if (!focusTextRequest) return;
    const input = textRef.current;
    if (!input) return;
    input.focus();
    input.select();
    setTextGlow(true);
    const t = setTimeout(() => setTextGlow(false), 1600);
    return () => clearTimeout(t);
  }, [focusTextRequest]);
  const steps = stepsForUnit(unitSystem);
  const canSearch = mode === "text" ? text.trim().length > 0 : types.size > 0;

  const { onPanelChange, onPreviewRadius } = props;
  // Close an open panel on a click outside the bar or on Escape.
  useEffect(() => {
    if (!panel) return;
    const close = () => {
      onPanelChange(null);
      onPreviewRadius?.(null);
    };
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [panel, onPanelChange, onPreviewRadius]);

  const summary = describeSearch(props, unitSystem);
  // A saved search shows once, among the saved ones.
  const recent = props.recentSearches.filter(
    (r) => !props.savedSearches.some((sv) => sameSearch(sv, r)),
  );

  if (!expanded && docked) {
    return (
      <div className={anchorClass} ref={rootRef}>
        <button
          type="button"
          className="nsb-dock-rest"
          onClick={() => props.onExpandedChange(true)}
          title="Edit the stop search"
          aria-label={`Stop search: ${summary}. Edit`}
        >
          <span className="nsb-dock-rest-field">
            <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
            <span className="nsb-pill-text">{summary}</span>
          </span>
          <i className="fa-solid fa-chevron-down" aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (!expanded) {
    return (
      <div className={anchorClass} ref={rootRef}>
        <button
          type="button"
          className="nsb-pill"
          onClick={() => props.onExpandedChange(true)}
          title="Edit the stop search"
          aria-label={`Stop search: ${summary}. Edit`}
        >
          <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
          <span className="nsb-pill-text">{summary}</span>
          <i className="fa-solid fa-chevron-down" aria-hidden="true" />
        </button>
      </div>
    );
  }

  const togglePanel = (p: Exclude<StopSearchPanel, null>) => {
    props.onPanelChange(panel === p ? null : p);
    if (p === "radius") props.onPreviewRadius?.(null);
  };

  const aroundButton = (
    <button
      type="button"
      aria-pressed={where === "around"}
      aria-expanded={where === "around" ? panel === "anchor" : undefined}
      title={where === "around" ? "Change the search point" : undefined}
      onClick={() => {
        if (where !== "around") {
          props.onWhereChange("around");
          return;
        }
        togglePanel("anchor");
      }}
    >
      <i className="fa-solid fa-location-dot" aria-hidden="true" /> Around{" "}
      {anchorLabel}
      {where === "around" && (
        <i
          className="fa-solid fa-chevron-down nsb-seg-caret"
          aria-hidden="true"
        />
      )}
    </button>
  );

  const anchorChoices =
    where === "along" ? (props.alongOptions ?? []) : props.anchorOptions;
  const anchorChosen =
    where === "along" ? (props.alongKind ?? "end") : props.anchorKind;

  const hint =
    where === "along"
      ? "Text search, up to 20 results along the route."
      : mode === "text"
        ? "Google can include strong matches beyond the radius."
        : null;

  return (
    <div className={anchorClass} ref={rootRef}>
      <div className="nsb" role="search" aria-label="Stop search">
        <div className="nsb-row">
          {canText && (
            <div className="nsb-seg" role="group" aria-label="Search by">
              <button
                type="button"
                aria-pressed={mode === "types"}
                disabled={where === "along"}
                title={
                  where === "along"
                    ? "Along this split searches by text"
                    : undefined
                }
                onClick={() => props.onModeChange("types")}
              >
                Stop types
              </button>
              <button
                type="button"
                aria-pressed={mode === "text"}
                onClick={() => {
                  props.onModeChange("text");
                  props.onPanelChange(null);
                  setTimeout(() => textRef.current?.focus(), 0);
                }}
              >
                Text
              </button>
            </div>
          )}
          {mode === "text" ? (
            <div className={`nsb-text${textGlow ? " nsb-text--glow" : ""}`}>
              <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
              <input
                ref={textRef}
                type="text"
                aria-label="Search for"
                placeholder="e.g. Walmart, Starbucks, bike shop"
                value={text}
                onChange={(e) => props.onTextChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canSearch && !loading)
                    props.onSearch();
                }}
              />
              {text && (
                <button
                  type="button"
                  className="nsb-clear"
                  aria-label="Clear text"
                  onClick={() => {
                    props.onTextChange("");
                    textRef.current?.focus();
                  }}
                >
                  ✕
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="nsb-types-btn"
              aria-expanded={panel === "types"}
              onClick={() => togglePanel("types")}
            >
              <span className="nsb-types-text">{describeTypes(types)}</span>
              <i className="fa-solid fa-chevron-down" aria-hidden="true" />
            </button>
          )}
          {where === "around" && (
            <button
              type="button"
              className="nsb-radius-btn"
              aria-expanded={panel === "radius"}
              aria-label={`Search radius ${fmtStep(radiusM, unitSystem)}`}
              onClick={() => togglePanel("radius")}
            >
              <i className="fa-solid fa-circle-dot" aria-hidden="true" />
              {fmtStep(radiusM, unitSystem)}
            </button>
          )}
          <button
            type="button"
            className="nsb-search-btn"
            disabled={!canSearch || loading}
            title={
              canSearch
                ? undefined
                : mode === "text"
                  ? "Type what to search for"
                  : "Pick at least one stop type"
            }
            onClick={props.onSearch}
          >
            {loading ? "Searching…" : "Search"}
          </button>
          <button
            type="button"
            className="nsb-save-btn"
            aria-pressed={props.currentSaved}
            disabled={!canSearch || (!props.currentSaved && props.savedFull)}
            aria-label={
              props.currentSaved
                ? "Remove from saved searches"
                : "Save this search"
            }
            title={
              props.currentSaved
                ? "Remove from saved searches"
                : props.savedFull
                  ? "Saved searches are full; remove one first"
                  : "Save this search"
            }
            onClick={props.onToggleSave}
          >
            <i
              className={`fa-${props.currentSaved ? "solid" : "regular"} fa-star`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            className="nsb-collapse"
            aria-label="Collapse the stop search"
            title="Collapse"
            onClick={() => {
              props.onPanelChange(null);
              props.onPreviewRadius?.(null);
              props.onExpandedChange(false);
            }}
          >
            <i className="fa-solid fa-chevron-up" aria-hidden="true" />
          </button>
        </div>
        <div className="nsb-row nsb-row--where">
          {canAlong ? (
            <div
              className="nsb-seg nsb-seg--small"
              role="group"
              aria-label="Search where"
            >
              {aroundButton}
              <button
                type="button"
                aria-pressed={where === "along"}
                aria-expanded={
                  where === "along" ? panel === "anchor" : undefined
                }
                title={
                  where === "along"
                    ? "Change where the search starts"
                    : undefined
                }
                onClick={() => {
                  if (where !== "along") {
                    props.onWhereChange("along");
                    props.onPanelChange(null);
                    return;
                  }
                  togglePanel("anchor");
                }}
              >
                Along {alongLabel ?? "this split"}
                {where === "along" && (
                  <i
                    className="fa-solid fa-chevron-down nsb-seg-caret"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          ) : (
            <div className="nsb-seg nsb-seg--small">{aroundButton}</div>
          )}
          {hint && <span className="nsb-hint">{hint}</span>}
        </div>

        {panel === "types" && mode === "types" && (
          <div className="nsb-panel nsb-panel--types">
            <StopTypeChecks
              selected={types}
              onChange={props.onTypesChange}
              googlePlaces={googlePlaces}
            />
            <div className="nsb-panel-footer">
              <button
                type="button"
                className="nsb-done-btn"
                onClick={() => props.onPanelChange(null)}
              >
                Done
              </button>
            </div>
          </div>
        )}
        {(props.savedSearches.length > 0 || recent.length > 0) &&
          panel === null && (
            <div className="nsb-row nsb-row--recent">
              <div className="nsb-recent-chips">
                {props.savedSearches.length > 0 && (
                  <div
                    className="nsb-chip-group"
                    role="group"
                    aria-label="Saved searches"
                  >
                    <span className="nsb-recent-label">Saved:</span>
                    {props.savedSearches.map((r) => (
                      <span key={searchChipKey(r)} className="nsb-saved-chip">
                        <button
                          type="button"
                          className="nsb-recent-chip"
                          disabled={loading}
                          title={`Search for ${searchTitle(r)}`}
                          onClick={() => props.onRecent(r)}
                        >
                          <i className="fa-solid fa-star" aria-hidden="true" />
                          {searchLabel(r)}
                        </button>
                        <button
                          type="button"
                          className="nsb-saved-remove"
                          aria-label={`Remove saved search ${searchLabel(r)}`}
                          title="Remove from saved searches"
                          onClick={() => props.onRemoveSaved(r)}
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {recent.length > 0 && (
                  <div
                    className="nsb-chip-group"
                    role="group"
                    aria-label="Recent searches"
                  >
                    <span className="nsb-recent-label">Recent:</span>
                    {recent.map((r) => (
                      <button
                        key={searchChipKey(r)}
                        type="button"
                        className="nsb-recent-chip"
                        disabled={loading}
                        title={`Search for ${searchTitle(r)}`}
                        onClick={() => props.onRecent(r)}
                      >
                        {r.mode === "types" && (
                          <i
                            className="fa-solid fa-layer-group"
                            aria-hidden="true"
                          />
                        )}
                        {searchLabel(r)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {recent.length > 0 && (
                <button
                  type="button"
                  className="nsb-recent-clear"
                  onClick={props.onClearRecent}
                  title="Forget recent searches on this device"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        {panel === "anchor" && (
          <div
            className="nsb-panel nsb-panel--anchor"
            role="group"
            aria-label={
              where === "along" ? "Search along from" : "Search around"
            }
          >
            <div className="nsb-panel-title">
              {where === "along" ? "Search along from" : "Search around"}
            </div>
            {anchorChoices.map((o) => (
              <button
                key={o.kind}
                type="button"
                className="nsb-anchor-option"
                aria-pressed={o.kind === anchorChosen}
                disabled={!o.available}
                onClick={() => {
                  props.onAnchorChange(o.kind);
                  props.onPanelChange(null);
                }}
              >
                <span>
                  {o.kind === anchorChosen ? "✓ " : ""}
                  {o.label}
                </span>
                <span className="nsb-anchor-detail">{o.detail}</span>
              </button>
            ))}
            {props.onPickPoint && (
              <button
                type="button"
                className="nsb-anchor-option nsb-anchor-pick"
                onClick={() => {
                  props.onPanelChange(null);
                  props.onPickPoint?.();
                }}
              >
                <i className="fa-solid fa-crosshairs" aria-hidden="true" /> Pick
                a point on the route…
              </button>
            )}
          </div>
        )}
        {panel === "radius" && where === "around" && (
          <div
            className="nsb-panel nsb-panel--radius"
            role="group"
            aria-label="Search radius"
            onPointerLeave={() => props.onPreviewRadius?.(null)}
          >
            {steps.map((s, i) => {
              const selected = Math.abs(s - radiusM) < 1;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={selected}
                  className="nsb-radius-option"
                  onPointerEnter={() =>
                    props.onPreviewRadius?.(selected ? null : s)
                  }
                  onFocus={() => props.onPreviewRadius?.(selected ? null : s)}
                  onClick={() => {
                    props.onRadiusChange(s);
                    props.onPanelChange(null);
                    props.onPreviewRadius?.(null);
                  }}
                >
                  <span>
                    {selected ? "✓ " : ""}
                    {fmtStep(s, unitSystem)}
                  </span>
                  {i >= WARN_INDEX && (
                    <span className="nsb-radius-note">slower</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
