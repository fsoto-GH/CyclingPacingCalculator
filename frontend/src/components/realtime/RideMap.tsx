import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Circle,
  MapContainer,
  Marker,
  Pane,
  Polyline,
  Popup,
  TileLayer,
  useMapEvents,
} from "react-leaflet";
import { divIcon, latLngBounds, type LatLngBoundsLiteral } from "leaflet";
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
import { minutesText } from "./rideFormat";
import { rideLeg, type RideLeg, type RidePin } from "./rideMapLeg";
import {
  directionsUrl,
  riderPlace,
  shortDistance,
  targetText,
  type RiderPlace,
} from "./riderPlace";
import { useNow } from "./useNow";
import { useRiderLocation, type LocationMode } from "./useRiderLocation";

const FIT = { padding: [28, 28] as [number, number], maxZoom: 15 };
/** With the rider on it, close enough in to tell streets apart. */
const FIT_RIDER = { padding: [36, 36] as [number, number], maxZoom: 17 };
/** A position this rough, in metres, says little near a stop. */
const ROUGH_M = 200;
/** How long the last place along the route is a good guess for the next. */
const RECENT_MS = 5 * 60_000;

interface RideMapProps {
  snapshot: RideSnapshot;
  latestIdx: RideStatus["latestIdx"];
  nextIdx: RideStatus["nextIdx"];
  /** The route that is loaded, which may not be this ride's. */
  gpxTrack: GpxTrackPoint[] | null;
  /** When the last checkpoint was left and the next is expected (UTC ISO). */
  leftAt: string | null;
  dueAt: string | null;
}

/** The way to the next checkpoint. Closed at first on the phone. */
const RideMap = memo(function RideMap({
  snapshot,
  latestIdx,
  nextIdx,
  gpxTrack,
  leftAt,
  dueAt,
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
            leftAt={leftAt}
            dueAt={dueAt}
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
  leftAt,
  dueAt,
}: {
  leg: RideLeg;
  gpxTrack: GpxTrackPoint[] | null;
  unitSystem: UnitSystem;
  segIdx: number;
  leftAt: string | null;
  dueAt: string | null;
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

  const rider = useRiderLocation();
  const { fix, heading, stop } = rider;
  /** The rider moved the map, so it is left where it is. */
  const [moved, setMoved] = useState(false);
  const lastPlace = useRef<{ km: number; at: number } | null>(null);
  const place = useMemo(() => {
    if (!fix) return null;
    const last = lastPlace.current;
    const expected =
      last && Math.abs(fix.at - last.at) < RECENT_MS
        ? last.km
        : expectedKm(leg, leftAt, dueAt, fix.at);
    return riderPlace(fix, leg, gpxTrack, expected);
    // A new estimate alone isn't a new place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fix, leg, gpxTrack]);
  useEffect(() => {
    if (fix && place && place.km !== null)
      lastPlace.current = { km: place.km, at: fix.at };
  }, [fix, place]);

  // Arrived: the next leg starts as a whole, without the rider on it.
  const legKey = `${leg.from}-${leg.to}`;
  const shownLeg = useRef(legKey);
  useEffect(() => {
    if (shownLeg.current === legKey) return;
    shownLeg.current = legKey;
    lastPlace.current = null;
    setMoved(false);
    stop();
  }, [legKey, stop]);

  const riderView = useMemo(
    () =>
      fix && place
        ? boundsOf([[fix.lat, fix.lon], place.next.pin.at, ...place.ahead])
        : null,
    [fix, place],
  );
  const onLocate = () => {
    // Back to the rider first, if the map was moved away from them.
    if (moved && rider.mode === "follow") return setMoved(false);
    setMoved(false);
    if (rider.mode === "off") rider.locate();
    else if (rider.mode === "once") rider.follow();
    else rider.stop();
  };
  const riderIcon = useMemo(() => iconOfRider(heading), [heading]);

  return (
    <>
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
          <View
            leg={bounds}
            rider={moved ? null : riderView}
            onMoved={() => setMoved(true)}
          >
            <LocateButton
              mode={rider.mode}
              waiting={rider.waiting && !fix}
              moved={moved}
              onClick={onLocate}
            />
          </View>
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
          {fix && (
            <>
              <Circle
                center={[fix.lat, fix.lon]}
                radius={fix.accuracyM}
                interactive={false}
                pathOptions={{ color: "#2563eb", weight: 1, fillOpacity: 0.12 }}
              />
              <Marker
                position={[fix.lat, fix.lon]}
                icon={riderIcon}
                interactive={false}
                keyboard={false}
                zIndexOffset={2000}
              />
            </>
          )}
        </MapContainer>
      </div>
      <div role="status">
        {rider.error ? (
          <p className="ride-map-note ride-note ride-note--error">
            {rider.error}
          </p>
        ) : (
          rider.waiting &&
          !fix && (
            <p className="ride-muted ride-map-note">Finding your position…</p>
          )
        )}
      </div>
      {fix && place && (
        <Where
          place={place}
          unitSystem={unitSystem}
          accuracyM={fix.accuracyM}
          at={fix.at}
          following={rider.mode === "follow"}
          onUpdate={() => {
            setMoved(false);
            rider.locate();
          }}
        />
      )}
    </>
  );
}

/** How far along the leg the plan has the rider at a time. */
function expectedKm(
  { line }: RideLeg,
  leftAt: string | null,
  dueAt: string | null,
  at: number,
): number | null {
  if (!line || !leftAt || !dueAt) return null;
  const left = Date.parse(leftAt);
  const part = (at - left) / Math.max(1, Date.parse(dueAt) - left);
  return (
    line.startKm + Math.min(1, Math.max(0, part)) * (line.endKm - line.startKm)
  );
}

/** What the map shows in words, as it can be hard to read on the road. */
function Where({
  place,
  unitSystem,
  accuracyM,
  at,
  following,
  onUpdate,
}: {
  place: RiderPlace;
  unitSystem: UnitSystem;
  accuracyM: number;
  at: number;
  following: boolean;
  onUpdate: () => void;
}) {
  const { nowMs } = useNow();
  const minutes = Math.floor((nowMs - at) / 60_000);
  const within = `within ${shortDistance(Math.max(accuracyM, 15), unitSystem)}`;
  return (
    <div className="ride-where">
      {place.offRouteM !== null && place.km === null && (
        <p className="ride-note">
          <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
          {shortDistance(place.offRouteM, unitSystem)} off the route. Distances
          are in a straight line.
        </p>
      )}
      <ul>
        {place.targets.map((t) => (
          <li key={t.pin.role}>{targetText(t, unitSystem)}</li>
        ))}
      </ul>
      <p className="ride-muted">
        {accuracyM > ROUGH_M
          ? `Rough position, ${within}. Precise location may be off for this browser.`
          : following
            ? `Following you, ${within}`
            : `${minutes < 1 ? "Just now" : `${minutesText(minutes)} ago`}, ${within}`}
      </p>
      <div className="ride-where-links">
        {!following && (
          <button type="button" className="ride-link-btn" onClick={onUpdate}>
            Update
          </button>
        )}
        <a
          className="ride-link-btn"
          href={directionsUrl(place.next.pin)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Directions to {place.next.pin.name} ↗
        </a>
      </div>
    </div>
  );
}

function LocateButton({
  mode,
  waiting,
  moved,
  onClick,
}: {
  mode: LocationMode;
  waiting: boolean;
  moved: boolean;
  onClick: () => void;
}) {
  const label =
    mode === "off"
      ? "Show my location"
      : mode === "once"
        ? "Follow my location"
        : moved
          ? "Back to my location"
          : "Stop following";
  const icon = waiting
    ? "fa-spinner fa-spin"
    : mode === "follow"
      ? "fa-location-arrow"
      : "fa-location-crosshairs";
  return (
    <button
      type="button"
      className={`map-reset-btn ride-locate-btn ride-locate-btn--${mode}${moved ? " ride-locate-btn--moved" : ""}`}
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <i className={`fa-solid ${icon}`} aria-hidden="true" />
    </button>
  );
}

/**
 * What the map shows: the whole leg, or the rider and what is next for them.
 * Following, it moves only when one of them gets near the edge, or once it can
 * zoom in, not at every step.
 */
function View({
  leg,
  rider,
  onMoved,
  children,
}: {
  leg: LatLngBoundsLiteral;
  rider: LatLngBoundsLiteral | null;
  onMoved: () => void;
  children: ReactNode;
}) {
  /** This moves the map, not the rider. */
  const own = useRef(false);
  const map = useMapEvents({
    dragstart: onMoved,
    zoomstart: () => {
      if (!own.current) onMoved();
    },
    moveend: () => {
      own.current = false;
    },
  });
  const fit = (bounds: LatLngBoundsLiteral, options: typeof FIT) => {
    own.current = true;
    // Jumps: an animation would still be running at the next position.
    map.fitBounds(bounds, { ...options, animate: false });
    own.current = false;
  };

  useEffect(() => {
    fit(leg, FIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, leg]);

  const hadRider = useRef(false);
  useEffect(() => {
    const first = !hadRider.current;
    hadRider.current = rider !== null;
    if (!rider) return;
    const bounds = latLngBounds(rider);
    const inView = map.getBounds().pad(-0.1).contains(bounds);
    const roomy = Math.min(
      map.getBoundsZoom(bounds.pad(0.15), false),
      FIT_RIDER.maxZoom,
    );
    if (first || !inView || roomy > map.getZoom()) fit(rider, FIT_RIDER);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, rider]);

  return (
    <div className="map-controls-stack">
      <button
        type="button"
        className="map-reset-btn"
        title="Reset view"
        aria-label="Reset map view"
        onClick={(e) => {
          e.stopPropagation();
          onMoved();
          fit(leg, FIT);
        }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <path d="M15 3l2.3 2.3-2.89 2.87 1.42 1.42L18.7 6.7 21 9V3h-6zM3 9l2.3-2.3 2.87 2.89 1.42-1.42L6.7 5.3 9 3H3v6zm6 12l-2.3-2.3 2.89-2.87-1.42-1.42L5.3 17.3 3 15v6h6zm12-6l-2.3 2.3-2.87-2.89-1.42 1.42 2.89 2.87L15 21h6v-6z" />
        </svg>
      </button>
      {children}
    </div>
  );
}

/** A blue dot, with an arrow when the direction is known. */
function iconOfRider(heading: number | null) {
  const arrow =
    heading === null
      ? ""
      : `<svg viewBox="0 0 44 44" width="44" height="44" style="transform:rotate(${Math.round(heading)}deg)"><path d="M22 1l8 20-8-5-8 5z" fill="#2563eb" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`;
  return divIcon({
    html: `<div class="ride-rider">${arrow}<span></span></div>`,
    className: "",
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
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
