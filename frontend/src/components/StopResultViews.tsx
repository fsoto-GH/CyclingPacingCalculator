/**
 * Nearby-stop search results as the split map and the transit map show
 * them: list header, list row, map popup and the hours-unknown dialog.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { UnitSystem } from "../types";
import {
  AMENITY_FA_ICONS,
  AMENITY_LABELS,
  stopTypeHasHours,
  type NearbyAmenity,
  type WeekHours,
} from "../calculator/nearbyStops";
import { fmtDist } from "../calculator/mapUtils";
import { fmtCourseDist, onCourseText } from "../calculator/stopSearchSummary";
import type { ResultSort } from "../calculator/resultSort";
import type { ResultEta } from "../calculator/resultEta";
import {
  fmtDayHours,
  formatHoursCompact,
  groupWeekHours,
  googleMapsSearchUrl,
  googlePlaceUrl,
} from "../calculator/stopResultFormat";
import type { StopPickQuestion, StopTarget } from "./useStopPicker";
import { scrollRowIntoList } from "./useResultFocus";
import type { DistanceFilter } from "./useDistanceFilter";
import type { MoreResults } from "./useMoreResults";

/** A stop type's icon; places of no known stop type get a map pin. */
export function AmenityFaIcon({
  amenity,
  className,
}: {
  amenity: string;
  className?: string;
}) {
  const fa = AMENITY_FA_ICONS[amenity] ?? "fa-location-dot";
  return (
    <i
      className={`fa-solid ${fa}${className ? " " + className : ""}`}
      aria-hidden="true"
    />
  );
}

function amenityLabel(a: NearbyAmenity): string {
  return AMENITY_LABELS[a.amenity] ?? (a.amenity || "Place");
}

/**
 * "0.19 mi", or "0.19 mi off route · at mi 84.2" for along-route results,
 * or "0.95 mi away · on course at mi 53.1, 0.80 mi past split end" for an
 * around result that sits on the course.
 */
function distanceText(
  a: NearbyAmenity,
  unitSystem: UnitSystem,
  away: boolean,
): string {
  const d = fmtDist(a.distanceM, unitSystem);
  if (a.routeKm != null)
    return `${d} off route · at ${fmtCourseDist(a.routeKm, unitSystem)}`;
  const base = away ? `${d} away` : d;
  return a.onCourse
    ? `${base} · ${onCourseText(a.onCourse, unitSystem)}`
    : base;
}

/** Week hours for a popup: a badge when 24/7 or closed, else a table. */
export function PopupHoursGrid({ hours }: { hours: WeekHours }) {
  if (hours.every((h) => h.mode === "24h")) {
    return (
      <span className="popup-hours-badge popup-hours-badge--open">
        <i className="fa-solid fa-clock" aria-hidden="true" /> Open 24/7
      </span>
    );
  }
  if (hours.every((h) => h.mode === "closed")) {
    return (
      <span className="popup-hours-badge popup-hours-badge--closed">
        <i className="fa-solid fa-clock" aria-hidden="true" /> Closed
      </span>
    );
  }
  return (
    <table className="popup-hours-table">
      <tbody>
        {groupWeekHours(hours).map(({ label, entry }) => (
          <tr
            key={label}
            className={`popup-hours-row popup-hours-row--${entry.mode}`}
          >
            <td className="popup-hours-day">{label}</td>
            <td className="popup-hours-time">{fmtDayHours(entry)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Moving the split end to a result on the course. The main action also
 * makes the place the rest stop (riders moving the end onto a place mean to
 * stop there); moving the end alone is the quieter option.
 */
export interface MoveEndAction {
  /** The new end's course position, e.g. "mi 53.1". */
  at: string;
  /** Move the end and set the place as the rest stop; absent when the map
   *  has no rest stop to set. */
  onStopHere?: () => void;
  onMoveOnly: () => void;
  /** The split's current rest stop, when it is set and is another place:
   *  moving the end alone keeps it. */
  keepsRest?: string | null;
}

/** A result's map popup, with a button per stop it can be used as. */

export function StopResultPopup({
  a,
  unitSystem,
  targets,
  onPick,
  moveEnd,
  eta = null,
}: {
  a: NearbyAmenity;
  unitSystem: UnitSystem;
  targets: StopTarget[];
  onPick: (a: NearbyAmenity, key: StopTarget["key"]) => void;
  moveEnd?: MoveEndAction;
  eta?: ResultEta | null;
}) {
  return (
    <div className="split-map-popup">
      <div className="split-map-popup-title">
        <AmenityFaIcon
          amenity={a.amenity}
          className="split-map-popup-type-icon"
        />
        {a.placeId ? (
          <a
            href={googlePlaceUrl(a.placeId)}
            target="_blank"
            rel="noopener noreferrer"
            className="split-map-popup-name-link"
          >
            <strong>{a.name}</strong>
          </a>
        ) : (
          <strong>{a.name}</strong>
        )}
      </div>
      <div className="split-map-popup-type-badge">{amenityLabel(a)}</div>
      <div className="split-map-popup-meta">
        <i
          className="fa-solid fa-location-dot split-map-popup-row-icon"
          aria-hidden="true"
        />
        {distanceText(a, unitSystem, true)}
      </div>
      {a.address && (
        <div className="split-map-popup-addr" title={a.address}>
          {a.address}
        </div>
      )}
      {eta && (
        <div className="split-map-popup-eta">
          <ResultEtaChip eta={eta} long />
        </div>
      )}
      <div className="split-map-popup-hours">
        {a.hours ? (
          <PopupHoursGrid hours={a.hours} />
        ) : a.rawHours ? (
          <span className="split-map-popup-hours-raw">
            <i
              className="fa-solid fa-clock split-map-popup-row-icon"
              aria-hidden="true"
            />
            {a.rawHours}
          </span>
        ) : null}
      </div>
      {targets.length > 0 && (
        <div className="split-map-popup-btn-row">
          {targets.map((t) => (
            <button
              key={t.key}
              type="button"
              className="split-map-popup-btn split-map-popup-btn--grow"
              onClick={() => onPick(a, t.key)}
            >
              <i className={`fa-solid ${t.icon}`} aria-hidden="true" />{" "}
              {t.popupLabel}
            </button>
          ))}
        </div>
      )}
      {moveEnd && (
        <div className="split-map-popup-move-end">
          {moveEnd.onStopHere && (
            <button
              type="button"
              className="split-map-popup-btn split-map-popup-btn--primary"
              onClick={moveEnd.onStopHere}
            >
              <i className="fa-solid fa-flag-checkered" aria-hidden="true" />{" "}
              Stop here: end split at {moveEnd.at} + rest stop
            </button>
          )}
          {moveEnd.onStopHere ? (
            <button
              type="button"
              className="split-map-popup-link-btn"
              onClick={moveEnd.onMoveOnly}
            >
              Move end only
              {moveEnd.keepsRest
                ? ` (keeps ${moveEnd.keepsRest} as rest stop)`
                : ""}
            </button>
          ) : (
            <button
              type="button"
              className="split-map-popup-btn"
              onClick={moveEnd.onMoveOnly}
            >
              <i className="fa-solid fa-flag-checkered" aria-hidden="true" />{" "}
              Move split end to {moveEnd.at}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Results list header: count, what was searched, Scout link, and the list's
 * own controls. Hide only puts the list away: the pins stay on the map.
 * Clear takes the results off the map as well.
 */
export function StopResultsHeader({
  count,
  summary,
  scoutUrl,
  onHide,
  onClear,
  onEditSearch,
  filter,
  unitSystem,
  sort,
}: {
  count: number;
  summary: string | null;
  /** The "within" limit; the count then reads "3 of 12". */
  filter?: DistanceFilter;
  /** The list's order. */
  sort?: ResultSortControl;
  unitSystem?: UnitSystem;
  scoutUrl: string;
  onHide?: () => void;
  onClear?: () => void;
  /** Opens the search bar (the phone sheet stands in for its pill). */
  onEditSearch?: () => void;
}) {
  return (
    <div className="split-map-amenity-header">
      <div className="split-map-amenity-heading">
        <span className="split-map-amenity-count">
          {filter?.limitM != null && filter.shown
            ? `${filter.shown.length} of ${count} stops`
            : `${count} stop${count !== 1 ? "s" : ""} found`}
        </span>
        {summary && (
          <span className="split-map-amenity-context" title={summary}>
            {summary}
          </span>
        )}
        {((filter && unitSystem && filter.steps.length > 0) || sort) && (
          <div className="split-map-amenity-controls">
            {filter && unitSystem && filter.steps.length > 0 && (
              <DistanceFilterSelect filter={filter} unitSystem={unitSystem} />
            )}
            {sort && <ResultSortSelect sort={sort} />}
          </div>
        )}
      </div>
      <div className="split-map-amenity-header-actions">
        {onEditSearch && (
          <button
            type="button"
            className="split-map-amenity-action-btn"
            onClick={onEditSearch}
            title="Change the search"
            aria-label="Change the search"
          >
            <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
          </button>
        )}
        <a
          href={scoutUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="split-map-amenity-action-btn split-map-amenity-scout-link"
          title="Scout stops in Google Maps"
        >
          <i className="fa-solid fa-map" aria-hidden="true" /> Scout
        </a>
        {onClear && (
          <button
            type="button"
            className="split-map-amenity-action-btn split-map-amenity-action-btn--clear"
            onClick={onClear}
            title="Clear these results from the map"
          >
            Clear
          </button>
        )}
        {onHide && (
          <button
            type="button"
            className="split-map-amenity-action-btn"
            onClick={onHide}
            title="Hide the list (the pins stay on the map)"
          >
            Hide
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The end of a Google text search's list: loads its next page (20 more, up
 * to 60). Each page is another paid Google request, so it waits to be asked.
 */
export function ShowMoreResults({ more }: { more: MoreResults }) {
  if (more.failed) {
    return (
      <div
        className="split-map-amenity-more split-map-amenity-more--failed"
        role="status"
      >
        Couldn't load more results. Search again to retry.
      </div>
    );
  }
  if (!more.hasMore) return null;
  return (
    <div className="split-map-amenity-more">
      <button
        type="button"
        className="split-map-amenity-action-btn"
        onClick={more.loadMore}
        disabled={more.loading}
      >
        {more.loading ? (
          <>
            <i className="fa-solid fa-spinner fa-spin" aria-hidden="true" />{" "}
            Loading…
          </>
        ) : (
          "Show more results"
        )}
      </button>
    </div>
  );
}

/** A step of the "within" menu: "0.25 mi", "500 m", "2 km". */
function fmtStep(m: number, unitSystem: UnitSystem): string {
  const trim = (n: number) =>
    n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (unitSystem === "imperial") return `${trim(m / 1609.344)} mi`;
  return m < 1000 ? `${Math.round(m)} m` : `${trim(m / 1000)} km`;
}

export interface ResultSortControl {
  value: ResultSort;
  set: (s: ResultSort) => void;
  /** Along-route results: the search's order is riding order. */
  route: boolean;
  /** Sorting by open status needs the plan's arrival times. */
  etaAvailable: boolean;
}

/** Orders the list: as found, by distance, or by open status at the ETA. */
function ResultSortSelect({ sort }: { sort: ResultSortControl }) {
  return (
    <label
      className={`split-map-amenity-filter${sort.value !== "default" ? " split-map-amenity-filter--on" : ""}`}
    >
      <span>Sort</span>
      <select
        value={sort.value}
        onChange={(e) => sort.set(e.target.value as ResultSort)}
        aria-label="Sort results"
      >
        <option value="default">
          {sort.route ? "riding order" : "best match"}
        </option>
        <option value="distance">
          {sort.route ? "off route" : "distance"}
        </option>
        {sort.etaAvailable && <option value="eta">open at ETA</option>}
      </select>
    </label>
  );
}

/**
 * Narrows results already found by distance from the search point, or off
 * the route for along-route results. Pins outside the limit leave the map.
 */
function DistanceFilterSelect({
  filter,
  unitSystem,
}: {
  filter: DistanceFilter;
  unitSystem: UnitSystem;
}) {
  const label = filter.route ? "Off route" : "Within";
  return (
    <label
      className={`split-map-amenity-filter${filter.limitM != null ? " split-map-amenity-filter--on" : ""}`}
    >
      <span>{label}</span>
      <select
        value={filter.limitM ?? ""}
        onChange={(e) =>
          filter.setLimitM(
            e.target.value === "" ? null : Number(e.target.value),
          )
        }
        aria-label={
          filter.route
            ? "Show results this far off the route"
            : "Show results within"
        }
      >
        <option value="">any distance</option>
        {filter.steps.map((m) => (
          <option key={m} value={m}>
            {filter.route ? "≤ " : ""}
            {fmtStep(m, unitSystem)}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The "use this result" control. With one stop to fill it is a plain button
 * named for it; with more, a Use menu listing them. Shows ✓ briefly after a
 * pick.
 */
function UseControl({
  a,
  targets,
  onPick,
  flashed,
}: {
  a: NearbyAmenity;
  targets: StopTarget[];
  onPick: (a: NearbyAmenity, key: StopTarget["key"]) => void;
  flashed: (id: number, key: StopTarget["key"]) => boolean;
}) {
  // Where the open menu sits, in window coordinates: fixed positioning keeps
  // it clear of the scrolling list that would otherwise clip it.
  const [open, setOpen] = useState<{
    top?: number;
    bottom?: number;
    right: number;
  } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const done = targets.some((t) => flashed(a.id, t.key));

  // Close on a click elsewhere, Escape, or any scroll (the menu is fixed in
  // place, so it would drift off its button).
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    const close = () => setOpen(null);
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [isOpen]);

  if (targets.length === 1) {
    const t = targets[0];
    return (
      <button
        type="button"
        className={`split-map-amenity-use-btn${done ? " split-map-amenity-use-btn--used" : ""}`}
        onClick={() => onPick(a, t.key)}
      >
        {done ? "✓" : t.label}
      </button>
    );
  }

  const toggle = () => {
    if (open) {
      setOpen(null);
      return;
    }
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    const right = window.innerWidth - r.right;
    // Open upward when the window has no room below the button.
    const needed = 34 * targets.length + 16;
    setOpen(
      window.innerHeight - r.bottom < needed
        ? { bottom: window.innerHeight - r.top + 4, right }
        : { top: r.bottom + 4, right },
    );
  };

  return (
    <div className="stop-use" ref={wrapRef}>
      <button
        type="button"
        className={`split-map-amenity-use-btn${done ? " split-map-amenity-use-btn--used" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        onClick={toggle}
      >
        {done ? (
          "✓"
        ) : (
          <>
            Use <i className="fa-solid fa-caret-down" aria-hidden="true" />
          </>
        )}
      </button>
      {open && (
        <div
          className="stop-use__menu"
          role="menu"
          style={{ top: open.top, bottom: open.bottom, right: open.right }}
        >
          {targets.map((t) => (
            <button
              key={t.key}
              type="button"
              role="menuitem"
              className="stop-use__item"
              onClick={() => {
                setOpen(null);
                onPick(a, t.key);
              }}
            >
              <i className={`fa-solid ${t.icon}`} aria-hidden="true" /> Set as{" "}
              {t.popupLabel}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * When the rider would get to a result and whether it is open then:
 * "ETA 1:31 PM CDT · Open". Grey when the place's hours aren't known.
 */
export function ResultEtaChip({
  eta,
  long = false,
}: {
  eta: ResultEta;
  /** Adds that day's hours and how near opening or closing. */
  long?: boolean;
}) {
  const extra = long
    ? [
        eta.nearDetail,
        eta.hoursLabel && eta.status !== "closed" ? eta.hoursLabel : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const tip = [
    `Estimated arrival ${eta.time}`,
    eta.hoursLabel ? `hours that day: ${eta.hoursLabel}` : "hours unknown",
    eta.nearDetail,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      className={`eta-badge result-eta ${eta.status ? `eta-${eta.status}` : "eta-unknown"}`}
      title={tip}
    >
      ETA {eta.time}
      {eta.statusWord ? ` · ${eta.statusWord}` : " · hours unknown"}
      {extra && <span className="result-eta-extra"> ({extra})</span>}
    </span>
  );
}

/**
 * One result in the list: name and type, then distance and hours, and the
 * ETA with whether it's open then. The address is in the map popup.
 */
export function StopResultRow({
  a,
  unitSystem,
  outside = false,
  targets,
  onPick,
  flashed,
  onOpen,
  openLabel,
  selected = false,
  eta = null,
}: {
  a: NearbyAmenity;
  unitSystem: UnitSystem;
  /** Arrival and open status, when the plan has been calculated. */
  eta?: ResultEta | null;
  /**
   * Shows the result: its place card in the phone sheet, its pin's popup
   * elsewhere. The name area becomes a button.
   */
  onOpen?: () => void;
  /** Screen-reader label for that button. */
  openLabel?: string;
  /** Its pin is the one open on the map: the row is highlighted. */
  selected?: boolean;
  /** Beyond the search radius (Google text search can return these). */
  outside?: boolean;
  targets: StopTarget[];
  onPick: (a: NearbyAmenity, key: StopTarget["key"]) => void;
  flashed: (id: number, key: StopTarget["key"]) => boolean;
}) {
  const hours = a.hours ? (
    <span className="split-map-amenity-hours" title={a.rawHours ?? undefined}>
      {formatHoursCompact(a.hours)}
    </span>
  ) : a.rawHours ? (
    <span
      className="split-map-amenity-hours split-map-amenity-hours--raw"
      title={a.rawHours}
    >
      {a.rawHours}
    </span>
  ) : !stopTypeHasHours(a.amenity) ? null : (
    <span className="split-map-amenity-no-hours">
      <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" /> Hours
      unknown
    </span>
  );
  const rowRef = useRef<HTMLDivElement>(null);
  // A pin clicked on the map brings its row into the list's view.
  useEffect(() => {
    if (selected && rowRef.current) scrollRowIntoList(rowRef.current);
  }, [selected]);
  return (
    <div
      ref={rowRef}
      className={`split-map-amenity-row${outside ? " split-map-amenity-row--outside" : ""}${selected ? " split-map-amenity-row--selected" : ""}`}
      aria-current={selected || undefined}
    >
      <span className="split-map-amenity-icon">
        <AmenityFaIcon amenity={a.amenity} />
      </span>
      <div
        className={`split-map-amenity-info${onOpen ? " split-map-amenity-info--open" : ""}`}
        {...(onOpen
          ? {
              role: "button",
              tabIndex: 0,
              "aria-label": openLabel ?? `Show details for ${a.name}`,
              onClick: onOpen,
              onKeyDown: (e: ReactKeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpen();
                }
              },
            }
          : {})}
      >
        <span className="split-map-amenity-name" title={a.address || undefined}>
          {a.name}{" "}
          <span className="split-map-amenity-cat">· {amenityLabel(a)}</span>
        </span>
        <span className="split-map-amenity-line2">
          <span className="split-map-amenity-meta">
            {distanceText(a, unitSystem, false)}
          </span>
          {hours && <span className="split-map-amenity-sep"> · </span>}
          {hours}
        </span>
        {eta && (
          <span className="split-map-amenity-line3">
            <ResultEtaChip eta={eta} />
          </span>
        )}
      </div>
      {targets.length > 0 && (
        <UseControl a={a} targets={targets} onPick={onPick} flashed={flashed} />
      )}
    </div>
  );
}

/**
 * Asks before using a result as a stop: when its opening hours aren't
 * known, and when it would replace a stop already set. Both questions share
 * one dialog.
 */
export function StopConfirmDialog({
  question: { stop, hoursUnknown, replaces },
  onUseAnyway,
  onCancel,
}: {
  question: StopPickQuestion;
  onUseAnyway: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal?.();
  }, []);
  return (
    <dialog
      ref={ref}
      className="legend-modal no-hours-confirm"
      onClose={onCancel}
    >
      <div className="legend-header">
        <h2>{replaces ? `Replace ${replaces.noun}?` : "Hours Unknown"}</h2>
        <button
          className="legend-close"
          onClick={() => ref.current?.close()}
          aria-label="Close"
        >
          ✕
        </button>
      </div>
      <div className="legend-body no-hours-confirm__body">
        {replaces && (
          <p>
            <strong>{stop.name}</strong> will replace{" "}
            <strong>{replaces.name}</strong> as this split's {replaces.noun}.
          </p>
        )}
        {hoursUnknown && (
          <>
            <p>
              <strong>{stop.name}</strong> has no listed hours in OpenStreetMap.
              Visit its Google Maps page to look up hours, then enter them
              manually after adding the stop.
            </p>
            <a
              href={googleMapsSearchUrl(
                stop.name,
                stop.lat,
                stop.lon,
                stop.placeId,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="no-hours-confirm__maps-link"
            >
              <i className="fa-solid fa-map" aria-hidden="true" /> Open Google
              Maps to look up hours
            </a>
          </>
        )}
      </div>
      <div className="legend-footer">
        <button
          type="button"
          className="action-btn action-btn-export"
          onClick={() => {
            onUseAnyway();
            ref.current?.close();
          }}
        >
          {replaces ? "Replace" : "Use Anyway"}
        </button>
      </div>
    </dialog>
  );
}

/**
 * The stop list as a bottom sheet over the expanded map on a phone. Open, it
 * covers the lower part of the map (the handle toggles a taller sheet);
 * hidden, it leaves a strip naming the results so the pins never lose their
 * list.
 */
export function ResultsSheet({
  open,
  count,
  summary,
  onOpen,
  onEditSearch,
  card = null,
  children,
}: {
  open: boolean;
  count: number;
  summary: string | null;
  onOpen: () => void;
  onEditSearch: () => void;
  /** A place card shown in place of the list while a stop is chosen. */
  card?: ReactNode;
  children: ReactNode;
}) {
  const [tall, setTall] = useState(false);
  if (!open) {
    return (
      <div className="stop-sheet-peek">
        <button
          type="button"
          className="stop-sheet-peek-open"
          onClick={onOpen}
          aria-label="Show the stop list"
        >
          <span className="stop-sheet-peek-text">
            <span className="stop-sheet-peek-count">
              {count} stop{count !== 1 ? "s" : ""} on the map
            </span>
            {summary && (
              <span className="stop-sheet-peek-summary">{summary}</span>
            )}
          </span>
          <i className="fa-solid fa-chevron-up" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="stop-sheet-peek-search"
          onClick={onEditSearch}
          title="Change the search"
          aria-label="Change the search"
        >
          <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
        </button>
      </div>
    );
  }
  return (
    <section
      className={`stop-sheet${card ? " stop-sheet--card" : tall ? " stop-sheet--tall" : ""}`}
      aria-label={card ? "Stop details" : "Stop results"}
    >
      <button
        type="button"
        className="stop-sheet-handle"
        onClick={() => setTall((v) => !v)}
        aria-label={tall ? "Shrink the list" : "Expand the list"}
        title={tall ? "Shrink the list" : "Expand the list"}
      >
        <span />
      </button>
      <div className="stop-sheet-body">{card ?? children}</div>
    </section>
  );
}

/**
 * One result as a card in the phone sheet: its details, hours and stop
 * buttons, with a way back to the list and through the other results.
 */
export function PlaceCard({
  a,
  index,
  total,
  unitSystem,
  targets,
  onPick,
  onBack,
  onStep,
  moveEnd,
  eta = null,
}: {
  a: NearbyAmenity;
  index: number;
  total: number;
  unitSystem: UnitSystem;
  targets: StopTarget[];
  onPick: (a: NearbyAmenity, key: StopTarget["key"]) => void;
  onBack: () => void;
  onStep: (delta: 1 | -1) => void;
  moveEnd?: MoveEndAction;
  eta?: ResultEta | null;
}) {
  return (
    <div className="place-card">
      <div className="place-card-nav">
        <button type="button" className="place-card-back" onClick={onBack}>
          <i className="fa-solid fa-chevron-left" aria-hidden="true" /> {total}{" "}
          stop{total !== 1 ? "s" : ""}
        </button>
        {total > 1 && (
          <div className="place-card-step">
            <span className="place-card-pos">
              {index + 1} of {total}
            </span>
            <button
              type="button"
              onClick={() => onStep(-1)}
              aria-label="Previous stop"
            >
              <i className="fa-solid fa-chevron-left" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onStep(1)}
              aria-label="Next stop"
            >
              <i className="fa-solid fa-chevron-right" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <StopResultPopup
        a={a}
        unitSystem={unitSystem}
        targets={targets}
        onPick={onPick}
        moveEnd={moveEnd}
        eta={eta}
      />
      <a
        className="place-card-gmaps"
        href={googleMapsSearchUrl(a.name, a.lat, a.lon, a.placeId)}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open in Google Maps ↗
      </a>
    </div>
  );
}
