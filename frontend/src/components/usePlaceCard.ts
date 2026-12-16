import { useEffect, useState, type RefObject } from "react";
import type { Map as LeafletMap } from "leaflet";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import { useResultsVersion } from "./useMoreResults";

/**
 * Which result the phone sheet's place card shows, and moving the map so that
 * stop sits in the part of the map the sheet leaves uncovered.
 */
export function usePlaceCard(
  amenities: NearbyAmenity[] | null,
  mapRef: RefObject<LeafletMap | null>,
  active: boolean,
) {
  const [cardId, setCardId] = useState<number | null>(null);
  // A new search, cleared results or leaving the sheet layout close the
  // card ("Show more" keeps it).
  const version = useResultsVersion(amenities);
  useEffect(() => {
    setCardId(null);
  }, [version, active]);

  const index =
    cardId === null || !amenities
      ? -1
      : amenities.findIndex((a) => a.id === cardId);

  function reveal(a: NearbyAmenity) {
    const map = mapRef.current;
    if (!map || !Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return;
    try {
      // The sheet covers about the lower half: aim for the middle of the rest.
      const zoom = map.getZoom();
      const offset = map.getSize().y * 0.22;
      const point = map.project([a.lat, a.lon], zoom).add([0, offset]);
      map.panTo(map.unproject(point, zoom), { animate: true });
    } catch {
      // Map not ready (hidden or unmounting): the card still opens.
    }
  }

  function show(a: NearbyAmenity) {
    setCardId(a.id);
    reveal(a);
  }

  function step(delta: 1 | -1) {
    if (!amenities || amenities.length === 0 || index < 0) return;
    const next = (index + delta + amenities.length) % amenities.length;
    show(amenities[next]);
  }

  return {
    /** The result on the card, or null when the sheet shows the list. */
    stop: active && index >= 0 && amenities ? amenities[index] : null,
    index,
    show,
    step,
    close: () => setCardId(null),
  };
}
