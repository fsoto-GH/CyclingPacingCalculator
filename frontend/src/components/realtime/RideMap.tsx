import { memo, useEffect, useMemo, useState } from "react";
import {
  MapContainer,
  Marker,
  Pane,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import { divIcon, type LatLngBoundsLiteral } from "leaflet";
import { getGoogleTileUrlTemplate } from "../../calculator/googleTileSession";
import {
  GOOGLE_TILE_LAYER_KEYS,
  MAP_TILE_LAYERS,
  tileZoomProps,
} from "../../calculator/mapTileLayers";
import {
  decimateTrack,
  makeRestStopIcon,
  MapVisibilityInvalidator,
  ScrollWheelActivator,
} from "../../calculator/mapUtils";
import type { RideSnapshot, RideStatus } from "../../realtime/types";
import type { GpxTrackPoint, UnitSystem } from "../../types";
import { SEGMENT_COLORS } from "../../utils";
import RouteDistanceMarkers from "../RouteDistanceMarkers";
import { usePhoneScreen } from "../useExpandedMap";
import { useMapStyle } from "../useMapStyle";
import { rideLeg, type RideLeg, type RidePin } from "./rideMapLeg";

const FIT = { padding: [28, 28] as [number, number], maxZoom: 15 };

interface RideMapProps {
  snapshot: RideSnapshot;
  latestIdx: RideStatus["latestIdx"];
  nextIdx: RideStatus["nextIdx"];
  /** The route that is loaded, which may not be this ride's. */
  gpxTrack: GpxTrackPoint[] | null;
}

/** The way to the next checkpoint. Closed at first on the phone. */
const RideMap = memo(function RideMap({
  snapshot,
  latestIdx,
  nextIdx,
  gpxTrack,
}: RideMapProps) {
  const phone = usePhoneScreen();
  const [open, setOpen] = useState(!phone);
  const leg = useMemo(
    () => rideLeg(snapshot, { latestIdx, nextIdx }, gpxTrack),
    [snapshot, latestIdx, nextIdx, gpxTrack],
  );
  if (!leg) return null;
  return (
    <section className="ride-map" aria-label="Map">
      <button
        type="button"
        className="ride-map-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <i
          className={`fas ${open ? "fa-chevron-down" : "fa-chevron-right"}`}
          aria-hidden="true"
        />{" "}
        Map to {snapshot.checkpoints[leg.to].name}
      </button>
      {open && (
        <>
          <LegMap
            leg={leg}
            gpxTrack={gpxTrack}
            unitSystem={snapshot.unitSystem}
            segIdx={snapshot.checkpoints[leg.to].segIdx ?? 0}
          />
          {!leg.line && (
            <p className="ride-muted ride-map-note">
              The line shows once this plan&apos;s route is loaded.
            </p>
          )}
        </>
      )}
    </section>
  );
});

export default RideMap;

function LegMap({
  leg,
  gpxTrack,
  unitSystem,
  segIdx,
}: {
  leg: RideLeg;
  gpxTrack: GpxTrackPoint[] | null;
  unitSystem: UnitSystem;
  segIdx: number;
}) {
  const [mapStyle, setMapStyle] = useMapStyle();
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);
  useEffect(() => {
    setGoogleUrl(null);
    if (!GOOGLE_TILE_LAYER_KEYS.has(mapStyle)) return;
    let live = true;
    const type = mapStyle.replace("google", "").toLowerCase() as Parameters<
      typeof getGoogleTileUrlTemplate
    >[0];
    getGoogleTileUrlTemplate(type).then(
      (url) => live && setGoogleUrl(url),
      () => live && setMapStyle("osm"),
    );
    return () => {
      live = false;
    };
  }, [mapStyle, setMapStyle]);
  const tileUrl = GOOGLE_TILE_LAYER_KEYS.has(mapStyle)
    ? googleUrl
    : MAP_TILE_LAYERS[mapStyle].url;

  // One finger scrolls the page past the map; two move and zoom it.
  const [touch] = useState(
    () => !!window.matchMedia?.("(pointer: coarse)").matches,
  );
  const { line, pins } = leg;
  const bounds = useMemo(
    () => boundsOf([...pins.map((p) => p.at), ...(line?.points ?? [])]),
    [pins, line],
  );
  const course = useMemo(
    () => (line && gpxTrack ? decimateTrack(gpxTrack) : null),
    [line, gpxTrack],
  );
  const avoid = useMemo(
    () => pins.map(({ at: [lat, lon] }) => ({ lat, lon })),
    [pins],
  );
  const color = SEGMENT_COLORS[segIdx % SEGMENT_COLORS.length];

  return (
    <div className="course-map-container ride-map-canvas">
      <MapContainer
        bounds={bounds}
        boundsOptions={FIT}
        dragging={!touch}
        style={{ height: "100%", width: "100%" }}
      >
        <Pane name="route-lines" style={{ zIndex: 393 }} />
        <MapVisibilityInvalidator />
        <ScrollWheelActivator />
        <FitTo bounds={bounds} />
        {tileUrl && (
          <TileLayer
            key={mapStyle}
            url={tileUrl}
            attribution={MAP_TILE_LAYERS[mapStyle].attribution}
            {...tileZoomProps(mapStyle)}
          />
        )}
        {course && (
          <Polyline
            positions={course}
            pathOptions={{ color: "#64748b", weight: 3, opacity: 0.6 }}
            pane="route-lines"
          />
        )}
        {line && gpxTrack && (
          <>
            <Polyline
              positions={line.points}
              pathOptions={{
                color,
                weight: 4,
                opacity: 0.9,
                dashArray: leg.transit ? "12 12" : undefined,
              }}
              pane="route-lines"
            />
            <RouteDistanceMarkers
              gpxTrack={gpxTrack}
              startKm={line.startKm}
              endKm={line.endKm}
              unitSystem={unitSystem}
              avoid={avoid}
            />
          </>
        )}
        {pins.map((pin) => (
          <Marker
            key={pin.role}
            position={pin.at}
            icon={iconOf(pin, color)}
            zIndexOffset={pin.stop ? 1000 : 0}
          >
            <Popup>
              <strong>{pin.name}</strong>
              {pin.stop?.address && (
                <>
                  <br />
                  {pin.stop.address}
                </>
              )}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

/** Shows the leg again when it changes, and on the button. */
function FitTo({ bounds }: { bounds: LatLngBoundsLiteral }) {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds, FIT);
  }, [map, bounds]);
  return (
    <div className="map-controls-stack">
      <button
        type="button"
        className="map-reset-btn"
        title="Reset view"
        aria-label="Reset map view"
        onClick={(e) => {
          e.stopPropagation();
          map.fitBounds(bounds, FIT);
        }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <path d="M15 3l2.3 2.3-2.89 2.87 1.42 1.42L18.7 6.7 21 9V3h-6zM3 9l2.3-2.3 2.87 2.89 1.42-1.42L6.7 5.3 9 3H3v6zm6 12l-2.3-2.3 2.89-2.87-1.42-1.42L5.3 17.3 3 15v6h6zm12-6l-2.3 2.3-2.87-2.89-1.42 1.42 2.89 2.87L15 21h6v-6z" />
        </svg>
      </button>
    </div>
  );
}

function boundsOf(points: [number, number][]): LatLngBoundsLiteral {
  const lats = points.map(([lat]) => lat);
  const lons = points.map(([, lon]) => lon);
  // Not Math.min(...lats): a leg can have thousands of points.
  const min = (v: number[]) => v.reduce((a, b) => Math.min(a, b));
  const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b));
  return [
    [min(lats), min(lons)],
    [max(lats), max(lons)],
  ];
}

function iconOf({ role }: RidePin, color: string) {
  if (role === "stop") return makeRestStopIcon();
  if (role === "way")
    return divIcon({
      html: '<div class="split-intermediate-stop-pin"><i class="fa-solid fa-location-dot"></i></div>',
      className: "",
      iconSize: [20, 28],
      iconAnchor: [10, 27],
      popupAnchor: [0, -24],
    });
  // The one ahead is large, in the colour of its segment.
  const size = role === "to" ? " route-endpoint-pin--lg" : "";
  return divIcon({
    html: `<div class="route-endpoint-pin${size}" style="--marker-color:${role === "to" ? color : "#94a3b8"}"><i class="fa-solid fa-location-pin"></i></div>`,
    className: "",
    iconSize: [22, 30],
    iconAnchor: [11, 29],
    popupAnchor: [0, -26],
  });
}
