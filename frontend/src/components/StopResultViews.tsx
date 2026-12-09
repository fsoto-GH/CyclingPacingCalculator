/**
 * Nearby-stop search results as the split map and the transit map show
 * them: list header, list row, map popup and the hours-unknown dialog.
 */
import { useEffect, useRef } from "react";
import type { UnitSystem } from "../types";
import {
  AMENITY_FA_ICONS,
  AMENITY_LABELS,
  stopTypeHasHours,
  type NearbyAmenity,
  type WeekHours,
} from "../calculator/nearbyStops";
import { fmtDist } from "../calculator/mapUtils";
import { fmtCourseDist } from "../calculator/stopSearchSummary";
import {
  fmtDayHours,
  formatHoursCompact,
  groupWeekHours,
  googleMapsSearchUrl,
  googlePlaceUrl,
} from "../calculator/stopResultFormat";
import type { StopTarget } from "./useStopPicker";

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

/** "0.19 mi", or "0.19 mi off route · at mi 84.2" for along-route results. */
function distanceText(
  a: NearbyAmenity,
  unitSystem: UnitSystem,
  away: boolean,
): string {
  const d = fmtDist(a.distanceM, unitSystem);
  if (a.routeKm != null)
    return `${d} off route · at ${fmtCourseDist(a.routeKm, unitSystem)}`;
  return away ? `${d} away` : d;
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

/** A result's map popup, with a button per stop it can be used as. */
export function StopResultPopup({
  a,
  unitSystem,
  targets,
  onPick,
}: {
  a: NearbyAmenity;
  unitSystem: UnitSystem;
  targets: StopTarget[];
  onPick: (a: NearbyAmenity, key: StopTarget["key"]) => void;
}) {
  return (
    <div className="split-map-popup">
      <div className="split-map-popup-title">
        <AmenityFaIcon amenity={a.amenity} className="split-map-popup-type-icon" />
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
}: {
  count: number;
  summary: string | null;
  scoutUrl: string;
  onHide?: () => void;
  onClear?: () => void;
}) {
  return (
    <div className="split-map-amenity-header">
      <div className="split-map-amenity-heading">
        <span className="split-map-amenity-count">
          {count} stop{count !== 1 ? "s" : ""} found
        </span>
        {summary && (
          <span className="split-map-amenity-context" title={summary}>
            {summary}
          </span>
        )}
      </div>
      <div className="split-map-amenity-header-actions">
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

/** One result in the list, with a button per stop it can be used as. */
export function StopResultRow({
  a,
  unitSystem,
  outside = false,
  targets,
  onPick,
  flashed,
}: {
  a: NearbyAmenity;
  unitSystem: UnitSystem;
  /** Beyond the search radius (Google text search can return these). */
  outside?: boolean;
  targets: StopTarget[];
  onPick: (a: NearbyAmenity, key: StopTarget["key"]) => void;
  flashed: (id: number, key: StopTarget["key"]) => boolean;
}) {
  return (
    <div
      className={`split-map-amenity-row${outside ? " split-map-amenity-row--outside" : ""}`}
    >
      <span className="split-map-amenity-icon">
        <AmenityFaIcon amenity={a.amenity} />
      </span>
      <div className="split-map-amenity-info">
        <span className="split-map-amenity-name">{a.name}</span>
        <span className="split-map-amenity-meta">
          {amenityLabel(a)} · {distanceText(a, unitSystem, false)}
        </span>
        {a.hours ? (
          <span
            className="split-map-amenity-hours"
            title={a.rawHours ?? undefined}
          >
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
            <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" />{" "}
            Hours unknown
          </span>
        )}
        {a.address && (
          <span className="split-map-amenity-addr" title={a.address}>
            {a.address}
          </span>
        )}
      </div>
      {targets.length > 0 && (
        <div className="split-map-amenity-use-col">
          {targets.map((t) => {
            const done = flashed(a.id, t.key);
            return (
              <button
                key={t.key}
                type="button"
                className={`split-map-amenity-use-btn${done ? " split-map-amenity-use-btn--used" : ""}`}
                onClick={() => onPick(a, t.key)}
              >
                {done ? "✓" : t.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Asks before using a result whose opening hours aren't known. */
export function NoHoursConfirmDialog({
  stop,
  onUseAnyway,
  onCancel,
}: {
  stop: NearbyAmenity;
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
        <h2>Hours Unknown</h2>
        <button
          className="legend-close"
          onClick={() => ref.current?.close()}
          aria-label="Close"
        >
          ✕
        </button>
      </div>
      <div className="legend-body no-hours-confirm__body">
        <p>
          <strong>{stop.name}</strong> has no listed hours in OpenStreetMap.
          Visit its Google Maps page to look up hours, then enter them manually
          after adding the stop.
        </p>
        <a
          href={googleMapsSearchUrl(stop.name, stop.lat, stop.lon, stop.placeId)}
          target="_blank"
          rel="noopener noreferrer"
          className="no-hours-confirm__maps-link"
        >
          <i className="fa-solid fa-map" aria-hidden="true" /> Open Google Maps
          to look up hours
        </a>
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
          Use Anyway
        </button>
      </div>
    </dialog>
  );
}
