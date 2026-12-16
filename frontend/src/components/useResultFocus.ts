import { useEffect, useRef, useState, type RefObject } from "react";
import type { Map as LeafletMap, Marker as LeafletMarker } from "leaflet";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import { useResultsVersion } from "./useMoreResults";

/**
 * Links the result list and the map pins (outside the phone sheet): clicking
 * a row opens its pin's popup, as a pin click does, and the open pin's row is
 * highlighted and scrolled into its list's view.
 */
export function useResultFocus(
  amenities: NearbyAmenity[] | null,
  mapRef: RefObject<LeafletMap | null>,
) {
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const markers = useRef(new Map<number, LeafletMarker>());
  // A new search or cleared results drop the selection ("Show more" keeps it).
  const version = useResultsVersion(amenities);
  useEffect(() => {
    setFocusedId(null);
  }, [version]);

  const focused =
    focusedId === null || !amenities
      ? null
      : (amenities.find((a) => a.id === focusedId) ?? null);

  /** Row click: open the pin's popup (Leaflet pans it into view). */
  function focus(a: NearbyAmenity) {
    const marker = markers.current.get(a.id);
    const map = mapRef.current;
    if (!marker || !map) return;
    try {
      if (!map.getBounds().contains(marker.getLatLng())) {
        map.panTo(marker.getLatLng(), { animate: true });
      }
      marker.openPopup();
    } catch {
      // Map hidden or unmounting: nothing to show.
    }
  }

  /** Ref callback for a result's Marker. */
  function markerRef(id: number) {
    return (m: LeafletMarker | null) => {
      if (m) markers.current.set(id, m);
      else markers.current.delete(id);
    };
  }

  /** Popup events for a result's Marker: the open popup is the selection. */
  function markerHandlers(a: NearbyAmenity) {
    return {
      popupopen: () => setFocusedId(a.id),
      popupclose: () => setFocusedId((id) => (id === a.id ? null : id)),
    };
  }

  return { focused, focus, markerRef, markerHandlers };
}

/**
 * Scrolls a row into view inside its scrolling list or panel without moving
 * the page (scrollIntoView would also scroll the window).
 */
export function scrollRowIntoList(row: HTMLElement) {
  let box = row.parentElement;
  while (box && box !== document.body) {
    const { overflowY } = getComputedStyle(box);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      box.scrollHeight > box.clientHeight
    ) {
      // A sticky header at the top of the box covers rows under it.
      let inset = 0;
      const stuck = box.querySelectorAll<HTMLElement>(
        ".split-panel-tabs, .split-map-amenity-header",
      );
      for (const el of Array.from(stuck)) {
        if (!el.contains(row) && getComputedStyle(el).position === "sticky") {
          inset += el.getBoundingClientRect().height;
        }
      }
      const r = row.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.top < b.top + inset) box.scrollTop -= b.top + inset - r.top + 8;
      else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
      return;
    }
    box = box.parentElement;
  }
}
