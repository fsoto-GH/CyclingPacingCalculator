import type { NearbyAmenity } from "../calculator/nearbyStops";

/**
 * Credits the sources behind a list of nearby stops: Google Maps for Places
 * results, OpenStreetMap contributors for OSM ones.
 */
export function ResultCredits({
  results,
}: {
  results: readonly NearbyAmenity[];
}) {
  const google = results.some((r) => r.source === "google");
  const osm = results.some((r) => r.source === "osm");
  if (!google && !osm) return null;
  return (
    <div className="split-map-amenity-credit">
      {google && <span>Places data: Google Maps</span>}
      {osm && (
        <span>
          Map data ©{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenStreetMap contributors
          </a>
        </span>
      )}
    </div>
  );
}
