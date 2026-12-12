import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Marker,
  Pane,
  Popup,
  Circle,
  useMap,
  useMapEvents,
  AttributionControl,
} from "react-leaflet";
import { createPortal } from "react-dom";
import { divIcon, latLng } from "leaflet";
import type {
  FitBoundsOptions,
  LatLngBoundsExpression,
  LatLngExpression,
  Map as LeafletMap,
} from "leaflet";
import type {
  GpxTrackPoint,
  HourlyWeatherPoint,
  UnitSystem,
  RestStopForm,
  IntermediateRestStopForm,
} from "../types";
import {
  sliceTrackPoints,
  interpolateLatLon,
  placeOnTrack,
  aheadScanKm,
  courseAheadInCircle,
  NEAR_COURSE_M,
} from "../calculator/gpxParser";
import { sortResults, type ResultSort } from "../calculator/resultSort";
import {
  ROAD_COLORS,
  SURFACE_COLORS,
  roadGroup,
  surfaceClass,
  type SurfaceRoadStats,
} from "../calculator/surfaceRoad";
import SurfaceRoadPanel from "./SurfaceRoadPanel";
import { LIGHT_COLORS, lightAlong } from "../calculator/sun";
import {
  useRouteColourMode,
  type RouteColourMode,
} from "./useRouteColourMode";
import {
  resultEta,
  type ResultEta,
  type ResultEtaContext,
} from "../calculator/resultEta";
import {
  queryNearbyAmenities,
  fromApiResult,
  sortByHoursThenDistance,
  unavailableNotice,
} from "../calculator/nearbyStops";
import {
  fmtDist,
  MapVisibilityInvalidator,
  useRestStopGeocode,
  useIntermediateStopGeocode,
} from "../calculator/mapUtils";
import {
  MAP_TILE_LAYERS,
  MapTileLayerKey,
  GOOGLE_TILE_LAYER_KEYS,
  tileZoomProps,
} from "../calculator/mapTileLayers";
import { getGoogleTileUrlTemplate } from "../calculator/googleTileSession";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import {
  searchKey,
  type RecentStopSearch,
} from "../calculator/recentStopSearches";
import NearbySearchBar from "./NearbySearchBar";
import {
  asStored,
  type SearchWhat,
  useSearchBarLayout,
  useStopSearchCriteria,
} from "./useStopSearchBar";
import {
  describeSearch,
  fmtCourseDist,
  type StopSearchAnchorKind,
  type StopSearchAnchorOption,
  type StopSearchWhere,
} from "../calculator/stopSearchSummary";
import { ResultCredits } from "./ResultCredits";
import {
  amenityPin,
  googleMapsSearchUrl,
  scoutMapsUrl,
  applyAmenityAsStop,
  replacedStopName,
} from "../calculator/stopResultFormat";
import {
  stopPickQuestion,
  useStopPicker,
  type StopPickQuestion,
  type StopTarget,
} from "./useStopPicker";
import {
  StopConfirmDialog,
  StopResultPopup,
  StopResultRow,
  ShowMoreResults,
  StopResultsHeader,
  ResultsSheet,
  PlaceCard,
  type MoveEndAction,
} from "./StopResultViews";
import { useExpandedMap, usePhoneScreen } from "./useExpandedMap";
import { usePlaceCard } from "./usePlaceCard";
import { useResultFocus } from "./useResultFocus";
import { useDistanceFilter } from "./useDistanceFilter";
import { useMoreResults, type ResultOrder } from "./useMoreResults";
import { useAppSettings } from "../AppSettingsContext";
import {
  searchAlongRoute,
  searchPlacesText,
  type NearbyAmenityResult,
} from "../api";
import { encodePolyline, sampleTrackForRoute } from "../utils";

// ── Constants ────────────────────────────────────────────────────────────────

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The point a split map searches around. */
type SearchAnchor =
  | { kind: "end" }
  | { kind: "rest" }
  | { kind: "intermediate" }
  | { kind: "point"; lat: number; lon: number; km: number | null };

function decimateTrack(track: GpxTrackPoint[]): [number, number][] {
  if (track.length === 0) return [];
  const result: [number, number][] = [[track[0].lat, track[0].lon]];
  const MIN_KM = 0.05;
  let prevKm = track[0].cumDist;
  for (let i = 1; i < track.length; i++) {
    if (track[i].cumDist - prevKm >= MIN_KM) {
      result.push([track[i].lat, track[i].lon]);
      prevKm = track[i].cumDist;
    }
  }
  const last = track[track.length - 1];
  result.push([last.lat, last.lon]);
  return result;
}


/** Forward azimuth in degrees (0 = north, clockwise). */
function computeBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** SVG arrowhead DivIcon rotated to face `bearingDeg` (0 = north). */
function makeArrowIcon(bearingDeg: number) {
  return divIcon({
    html: `<svg viewBox="0 0 24 24" width="22" height="22" xmlns="http://www.w3.org/2000/svg"
      style="transform:rotate(${bearingDeg}deg);transform-origin:50% 50%;display:block;overflow:visible">
      <polygon points="12,2 21,21 12,16 3,21"
        fill="#6b8aff" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>
    </svg>`,
    className: "",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

/** Dashed-circle icon shown when the split distance is undefined. */
function makeUndefinedEndpointIcon() {
  return divIcon({
    html: `<div style="width:22px;height:22px;border-radius:50%;border:2px dashed #94a3b8;background:rgba(30,30,46,0.75);display:flex;align-items:center;justify-content:center;box-sizing:border-box;"><span style="color:#94a3b8;font-size:13px;font-weight:700;line-height:1">?</span></div>`,
    className: "",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function makeRestStopIcon() {
  return divIcon({
    html: '<div class="split-rest-stop-pin"><i class="fa-solid fa-location-dot"></i></div>',
    className: "",
    iconSize: [20, 28],
    iconAnchor: [10, 27],
    popupAnchor: [0, -24],
  });
}

function makeIntermediateStopIcon() {
  return divIcon({
    html: '<div class="split-intermediate-stop-pin"><i class="fa-solid fa-location-dot"></i></div>',
    className: "",
    iconSize: [20, 28],
    iconAnchor: [10, 27],
    popupAnchor: [0, -24],
  });
}


/** Small distance label pinned to the route. */
function makeTickIcon(label: string) {
  return divIcon({
    html: `<div class="split-map-tick-label">${label}</div>`,
    className: "",
    iconSize: [0, 0],
    iconAnchor: [0, 9],
  });
}

// ── Inner child — must live inside MapContainer ───────────────────────────────

/** Interval between markers in km at given Leaflet zoom level. */
function getIntervalKm(zoom: number, unitSystem: UnitSystem): number {
  if (unitSystem === "imperial") {
    const MI = 1.60934;
    if (zoom >= 14) return 1 * MI;
    if (zoom >= 13) return 2 * MI;
    if (zoom >= 12) return 5 * MI;
    if (zoom >= 11) return 10 * MI;
    if (zoom >= 10) return 20 * MI;
    return 50 * MI;
  }
  if (zoom >= 14) return 1;
  if (zoom >= 13) return 2;
  if (zoom >= 12) return 5;
  if (zoom >= 11) return 10;
  if (zoom >= 10) return 25;
  return 50;
}

/** Subtle route-direction arrow (smaller, white — distinct from the endpoint indicator). */
function makeRouteArrowIcon(bearingDeg: number) {
  return divIcon({
    html: `<svg viewBox="0 0 24 24" width="16" height="16" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(${bearingDeg}deg);transform-origin:50% 50%;display:block;overflow:visible"><polygon points="12,2 20,20 12,15 4,20" fill="rgba(255,255,255,0.70)" stroke="rgba(0,0,0,0.40)" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
    className: "",
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

/**
 * Zoom-adaptive distance labels and direction arrows, covering the full split
 * from startKm to endKm. Anchored at endKm so labels align consistently.
 */
function ZoomableMarkers({
  gpxTrack,
  startKm,
  endKm,
  unitSystem,
}: {
  gpxTrack: GpxTrackPoint[];
  startKm: number;
  endKm: number;
  unitSystem: UnitSystem;
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  const [viewport, setViewport] = useState({
    s: -90,
    n: 90,
    w: -180,
    e: 180,
  });

  const readViewport = useCallback(() => {
    try {
      const b = map.getBounds();
      const s = b.getSouth();
      const n = b.getNorth();
      const w = b.getWest();
      const e = b.getEast();
      if (
        !Number.isFinite(s) ||
        !Number.isFinite(n) ||
        !Number.isFinite(w) ||
        !Number.isFinite(e)
      ) {
        return null;
      }
      return { s, n, w, e };
    } catch {
      return null;
    }
  }, [map]);

  useEffect(() => {
    const update = () => {
      setZoom(map.getZoom());
      const nextViewport = readViewport();
      if (nextViewport) setViewport(nextViewport);
    };

    update();
    map.on("zoomend moveend resize load", update);
    return () => {
      map.off("zoomend moveend resize load", update);
    };
  }, [map, readViewport]);

  // Stage 1: precompute all positions within [startKm, endKm] — reruns on zoom/unit/split change
  const allMarkers = useMemo(() => {
    const intervalKm = getIntervalKm(zoom, unitSystem);
    const dLabel = unitSystem === "imperial" ? "mi" : "km";
    const firstN = Math.ceil((startKm - endKm) / intervalKm);
    const lastN = 0; // endKm itself

    const dist: Array<{ km: number; lat: number; lon: number; label: string }> =
      [];
    for (let n = firstN; n <= lastN; n++) {
      const km = endKm + n * intervalKm;
      const pt = interpolateLatLon(gpxTrack, km);
      if (!pt) continue;
      const userDist = unitSystem === "imperial" ? km / 1.60934 : km;
      dist.push({
        km,
        lat: pt.lat,
        lon: pt.lon,
        label: `${userDist.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${dLabel}`,
      });
    }

    const arrow: Array<{
      km: number;
      lat: number;
      lon: number;
      bearing: number;
    }> = [];
    for (let n = firstN; n < lastN; n++) {
      const km = endKm + (n + 0.5) * intervalKm;
      const pt = interpolateLatLon(gpxTrack, km);
      const ptAhead = interpolateLatLon(gpxTrack, km + 0.3);
      if (!pt || !ptAhead) continue;
      arrow.push({
        km,
        lat: pt.lat,
        lon: pt.lon,
        bearing: computeBearing(pt.lat, pt.lon, ptAhead.lat, ptAhead.lon),
      });
    }

    return { dist, arrow };
  }, [gpxTrack, startKm, endKm, zoom, unitSystem]);

  // Stage 2: cheap viewport filter — O(n) bounds check, no interpolation — reruns on pan
  const { distMarkers, arrowMarkers } = useMemo(() => {
    const pad = 0.02; // ~2 km buffer so markers preload just before entering view
    const { s, n, w, e } = viewport;
    const inView = (lat: number, lon: number) =>
      lat >= s - pad && lat <= n + pad && lon >= w - pad && lon <= e + pad;
    return {
      distMarkers: allMarkers.dist.filter((m) => inView(m.lat, m.lon)),
      arrowMarkers: allMarkers.arrow.filter((m) => inView(m.lat, m.lon)),
    };
  }, [allMarkers, viewport]);

  return (
    <>
      {distMarkers.map((m) => (
        <Marker
          key={`tick-${m.km}`}
          position={[m.lat, m.lon]}
          icon={makeTickIcon(m.label)}
          interactive={false}
          pane="route-labels"
        />
      ))}
      {arrowMarkers.map((m) => (
        <Marker
          key={`arrow-${m.km}`}
          position={[m.lat, m.lon]}
          icon={makeRouteArrowIcon(m.bearing)}
          interactive={false}
          pane="route-labels"
        />
      ))}
    </>
  );
}

/** While picking a search point, hands each map click to `onPick`. */
function PickPointHandler({
  onPick,
}: {
  onPick: (lat: number, lon: number) => void;
}) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function FitBounds({
  bounds,
  options,
}: {
  bounds: LatLngBoundsExpression;
  options: () => FitBoundsOptions;
}) {
  const map = useMap();
  const hasFitRef = useRef(false);
  useEffect(() => {
    if (hasFitRef.current) return;
    const container = map.getContainer();
    const fitIfVisible = () => {
      if (hasFitRef.current) return;
      const { width, height } = container.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      try {
        map.fitBounds(bounds, options());
        hasFitRef.current = true;
      } catch {
        // Silently ignore: can fire during unmount (StrictMode double-remove)
        // or when bounds are degenerate (e.g. Infinity from an empty polyline).
      }
    };

    fitIfVisible();
    if (hasFitRef.current) return;

    const ro = new ResizeObserver(() => {
      fitIfVisible();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [map, bounds]);
  return null;
}

// Scroll wheel zoom is disabled until the user clicks inside the map,
// and re-disabled whenever the mouse leaves — prevents accidental zoom
// while scrolling the page past the map.
function ScrollWheelActivator() {
  const map = useMap();
  useEffect(() => {
    map.scrollWheelZoom.disable();
    const el = map.getContainer();
    const enable = () => map.scrollWheelZoom.enable();
    const disable = () => map.scrollWheelZoom.disable();
    el.addEventListener("click", enable);
    el.addEventListener("mouseleave", disable);
    return () => {
      el.removeEventListener("click", enable);
      el.removeEventListener("mouseleave", disable);
    };
  }, [map]);
  return null;
}

// ── Main component ────────────────────────────────────────────────────────────

interface SplitEndpointMapProps {
  gpxTrack: GpxTrackPoint[];
  startKm: number;
  endKm: number;
  endLat: number;
  endLon: number;
  endpointDefined?: boolean;
  unitSystem: UnitSystem;
  restStop?: RestStopForm | null;
  onSelectStop?: (patch: Partial<RestStopForm>) => void;
  onSelectIntermediateStop?: (patch: Partial<IntermediateRestStopForm>) => void;
  onAddressLoading?: (loading: boolean) => void;
  /** Hourly weather points for this split's wind overlay. */
  splitHourlyWeather?: HourlyWeatherPoint[] | null;
  /** Intermediate rest stop to display along the split route. */
  intermediateStop?: IntermediateRestStopForm | null;
  /** Pre-computed km position along the track for the intermediate stop. */
  intermediateKm?: number | null;
  /** Called when user clicks the route polyline to place an intermediate stop. */
  onPolylineClick?: (km: number, lat: number, lon: number) => void;
  /** Enables Planning-only controls such as Search along route. */
  showPlanningControls?: boolean;
  /**
   * Where the result list goes: under the map (default), docked beside it,
   * or "external": into listHost, an element the parent owns (a side panel
   * tab). External lists show whenever listHost is set; the parent decides.
   */
  listPlacement?: "below" | "side" | "external";
  listHost?: HTMLElement | null;
  /** The number of results on the map, or null when none are shown. */
  onResultsChange?: (count: number | null) => void;
  /** External list: the map wants the list shown (list button, repeat search). */
  onShowList?: () => void;
  /**
   * Moves the split end to a course km. Offered on a result that sits on
   * the course; the parent keeps later split ends in place.
   */
  onMoveEnd?: (km: number, restPatch?: Partial<RestStopForm>) => void;
  /** The end can't move to or past this km (the next split's end). */
  moveEndMaxKm?: number | null;
  /** The split's timing, to show each result's ETA and open status. */
  etaContext?: ResultEtaContext | null;
  /**
   * Surface and road breakdown for this split (RideWithGPS routes). When
   * given, a Surface & roads section sits under the map and the route can be
   * coloured by surface or road type.
   */
  surfaceRoad?: SurfaceRoadStats | null;
  /**
   * When the rider starts the split and stops riding it (UTC ms), and the zone
   * to show times in. With surfaceRoad, adds a Light row (day, dawn/dusk,
   * dark at the ETAs) to the Surface & roads section.
   */
  lightTiming?: { startMs: number; endMs: number; tz: string } | null;
}

export default function SplitEndpointMap({
  gpxTrack,
  startKm,
  endKm,
  endLat,
  endLon,
  endpointDefined = true,
  unitSystem,
  restStop,
  onSelectStop,
  onSelectIntermediateStop,
  splitHourlyWeather,
  intermediateStop,
  intermediateKm,
  onPolylineClick,
  showPlanningControls = false,
  listPlacement = "below",
  listHost = null,
  onResultsChange,
  onShowList,
  onMoveEnd,
  moveEndMaxKm = null,
  etaContext = null,
  surfaceRoad = null,
  lightTiming = null,
}: SplitEndpointMapProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { expanded, toggle: toggleExpanded } = useExpandedMap(rootRef);
  const phone = usePhoneScreen();
  // Expanded, the map shows its own list: a bottom sheet on a phone, docked
  // beside the map on a wider screen. Otherwise the parent decides.
  const placement: "below" | "side" | "external" | "sheet" = expanded
    ? phone
      ? "sheet"
      : "side"
    : listPlacement;
  const externalList = placement === "external";
  const [showNearby, setShowNearby] = useState(false);
  const [showList, setShowList] = useState(false);
  // Expanding brings the list along (it was in the parent's tab, or hidden).
  useEffect(() => {
    if (expanded) setShowList(true);
  }, [expanded]);
  // True while the list is open because a search opened it (a repeat or a
  // route search), not because the rider did. The next new search closes it.
  const listAutoOpenedRef = useRef(false);
  // Read through a ref: search callbacks made earlier must see the current
  // placement (the form can be turned on or off after a search starts).
  const listModeRef = useRef({ externalList, onShowList });
  listModeRef.current = { externalList, onShowList };
  const autoOpenList = useCallback(() => {
    if (listModeRef.current.externalList) {
      listModeRef.current.onShowList?.();
      return;
    }
    listAutoOpenedRef.current = true;
    setShowList(true);
  }, []);
  /** A new (not repeated) search: undo an earlier automatic list open. */
  const closeAutoOpenedList = () => {
    if (externalList || !listAutoOpenedRef.current) return;
    listAutoOpenedRef.current = false;
    setShowList(false);
  };
  const [showMarkers, setShowMarkers] = useState(true);
  const [pendingClick, setPendingClick] = useState<{
    lat: number;
    lon: number;
  } | null>(null);
  const {
    user,
    enableServerFunctions,
    enableGoogleMaps,
    enableGooglePlaces,
    userSettings,
  } = useAppSettings();
  const [amenities, setAmenities] = useState<NearbyAmenity[] | null>(null);
  // "Show more" for text and along-route searches (Google pages of 20).
  const more = useMoreResults(setAmenities);
  const { start: startPages, stop: stopPages } = more;
  const [searchKind, setSearchKind] = useState<"nearby" | "text" | "route">(
    "nearby",
  );
  // Radius of the last text search. Google treats it as a preference, so
  // results beyond it are kept but marked.
  const [textRadiusM, setTextRadiusM] = useState<number | null>(null);
  const isOutsideRadius = (a: NearbyAmenity) =>
    searchKind === "text" && textRadiusM != null && a.distanceM > textRadiusM;
  // The search criteria are shared by every split map; where a map searches
  // (its anchor, or along its route) is its own.
  const canAlong =
    showPlanningControls &&
    !!user &&
    enableServerFunctions &&
    enableGooglePlaces;
  const [where, setWhere] = useState<StopSearchWhere>("around");
  const effectiveWhere: StopSearchWhere = canAlong ? where : "around";
  const [searchError, setSearchError] = useState<string | null>(null);
  const {
    radiusM,
    selectedTypes,
    textQuery,
    setSearchMode,
    mode: effectiveMode,
    currentWhat,
    remember: rememberSearch,
    applySearch,
    barProps,
  } = useStopSearchCriteria({
    // Along the split searches by text only.
    forceText: effectiveWhere === "along",
    onSyncError: setSearchError,
  });
  const [anchor, setAnchor] = useState<SearchAnchor>({ kind: "end" });
  // Describes the search behind the listed results.
  const [lastSummary, setLastSummary] = useState("");
  // True while the rider is picking a search point on the route.
  const [picking, setPicking] = useState(false);
  // Bumped to make the bar focus its text box (see NearbySearchBar).
  const [focusTextRequest, setFocusTextRequest] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchAbortRef = useRef<AbortController | null>(null);
  // What the last search looked for, where: running it again while its
  // results are on screen (or still loading) only shows them again.
  // Cleared when a search fails, so a retry always asks again.
  const lastRunRef = useRef<string | null>(null);
  // Remember the lat/lon centre used for the most-recent search so modal
  // re-searches (which don't pass new coords) use the same anchor.
  const searchCenterRef = useRef({ lat: endLat, lon: endLon });
  const [showWindOverlay, setShowWindOverlay] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapTileLayerKey>(() => {
    const def = userSettings.defaultMapStyle ?? "osm";
    return GOOGLE_TILE_LAYER_KEYS.has(def) && !enableGoogleMaps ? "osm" : def;
  });
  const [resolvedGoogleUrl, setResolvedGoogleUrl] = useState<string | null>(
    null,
  );
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const {
    barExpanded,
    setBarExpanded,
    barPanel,
    setBarPanel,
    previewRadiusM,
    setPreviewRadiusM,
    narrowMap,
    barDocked,
    fitOptions,
    circleFitPadding,
  } = useSearchBarLayout(canvasRef);


  // Rest stop coordinates come from form state (set by Overpass selection or
  // the forward-geocode effect below). Reads are passive — writes happen via
  // onSelectStop so state stays in the parent.
  const restStopCoords = useMemo(() => {
    if (restStop?.enabled && restStop?.lat != null && restStop?.lon != null) {
      return { lat: restStop.lat, lon: restStop.lon };
    }
    return null;
  }, [restStop?.enabled, restStop?.lat, restStop?.lon]);
  const restStopIcon = useMemo(() => makeRestStopIcon(), []);
  const intermediateStopIcon = useMemo(() => makeIntermediateStopIcon(), []);

  // Intermediate stop coordinates: prefer stored lat/lon (set by geocoder or
  // map-click coordinate parse) so that changing the address field moves the
  // pin immediately. Fall back to track-derived position only when lat/lon
  // haven't been set yet (e.g. distance edited manually before map is opened).
  const intermediateStopCoords = useMemo(() => {
    if (!intermediateStop?.enabled) return null;
    if (intermediateStop.lat != null && intermediateStop.lon != null) {
      return { lat: intermediateStop.lat, lon: intermediateStop.lon };
    }
    if (intermediateKm != null) {
      const pt = interpolateLatLon(gpxTrack, intermediateKm);
      if (pt) return { lat: pt.lat, lon: pt.lon };
    }
    return null;
  }, [
    intermediateStop?.enabled,
    intermediateStop?.lat,
    intermediateStop?.lon,
    intermediateKm,
    gpxTrack,
  ]);

  // Geocode the rest stop address when the map mounts or the address changes,
  // but only when coords are not already set. This keeps the logic local to the
  // map so it only runs when the user actually opens the split's map panel.
  useRestStopGeocode(restStop, onSelectStop);
  useIntermediateStopGeocode(intermediateStop, onSelectIntermediateStop);

  const isFirstEndpointRender = useRef(true);
  // Set by "Move split end here": the next endpoint move keeps the results.
  const keepResultsOnMoveRef = useRef(false);


  // Abort any in-flight search on unmount
  useEffect(
    () => () => {
      searchAbortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (!GOOGLE_TILE_LAYER_KEYS.has(mapStyle)) {
      setResolvedGoogleUrl(null);
      return;
    }
    const type =
      mapStyle === "googleRoadmap"
        ? "roadmap"
        : mapStyle === "googleSatellite"
          ? "satellite"
          : mapStyle === "googleDark"
            ? "dark"
            : "terrain";
    setResolvedGoogleUrl(null);
    let cancelled = false;
    getGoogleTileUrlTemplate(type)
      .then((url) => {
        if (!cancelled) setResolvedGoogleUrl(url);
      })
      .catch(() => {
        if (!cancelled) setMapStyle("osm");
      });
    return () => {
      cancelled = true;
    };
  }, [mapStyle]);

  // When the endpoint moves, clear cached results so user re-searches.
  // A move made from a result keeps them, relabelled against the new end,
  // so the rider can go on to pick that place as the rest stop.
  useEffect(() => {
    if (isFirstEndpointRender.current) {
      isFirstEndpointRender.current = false;
      return;
    }
    if (keepResultsOnMoveRef.current) {
      keepResultsOnMoveRef.current = false;
      const r = textRadiusM ?? radiusM;
      setAmenities((prev) => (prev ? markOnCourse(prev, r) : prev));
      lastRunRef.current = null;
      return;
    }
    setAmenities(null);
    setShowNearby(false);
    setSearchError(null);
    searchAbortRef.current?.abort();
    lastRunRef.current = null;
  }, [endLat, endLon]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track slice: full split from startKm to endKm
  const polyline = useMemo(() => {
    const slice = sliceTrackPoints(gpxTrack, startKm, endKm);
    return decimateTrack(slice);
  }, [gpxTrack, startKm, endKm]);

  // Route coloured by surface or road type: one line per run of points in
  // the same class, each starting where the last ended so there are no gaps.
  const [routeColour, setRouteColour] = useRouteColourMode();
  const lightStartMs = lightTiming?.startMs;
  const lightEndMs = lightTiming?.endMs;
  const lightTz = lightTiming?.tz;
  const light = useMemo(() => {
    if (
      !surfaceRoad ||
      !gpxTrack ||
      lightStartMs == null ||
      lightEndMs == null ||
      !lightTz
    ) {
      return null;
    }
    const runs = lightAlong(gpxTrack, startKm, endKm, lightStartMs, lightEndMs);
    return runs.length ? { runs, tz: lightTz } : null;
  }, [surfaceRoad, gpxTrack, startKm, endKm, lightStartMs, lightEndMs, lightTz]);
  // "Light" is only offered with timing (the Race Sheet); elsewhere it's plain.
  const routeMode: RouteColourMode =
    routeColour === "light" && !light ? "plain" : routeColour;
  const colouredRoute = useMemo(() => {
    if (!surfaceRoad || routeMode === "plain") return null;
    const slice = sliceTrackPoints(gpxTrack, startKm, endKm);
    const runs = light?.runs ?? [];
    let r = 0;
    const colourOf = (p: GpxTrackPoint) => {
      if (routeMode === "surface") return SURFACE_COLORS[surfaceClass(p.surface)];
      if (routeMode === "road") return ROAD_COLORS[roadGroup(p.road)];
      // Points come in course order, so walk the runs along with them.
      while (r < runs.length - 1 && p.cumDist >= runs[r].endKm) r++;
      return LIGHT_COLORS[runs[r].light];
    };
    const lines: { color: string; positions: [number, number][] }[] = [];
    for (let i = 0; i < slice.length; i++) {
      const p = slice[i];
      const color = colourOf(p);
      const last = lines[lines.length - 1];
      if (last && last.color === color) {
        last.positions.push([p.lat, p.lon]);
      } else {
        const start: [number, number][] = last
          ? [last.positions[last.positions.length - 1]]
          : [];
        lines.push({ color, positions: [...start, [p.lat, p.lon]] });
      }
    }
    return lines.filter((l) => l.positions.length >= 2);
  }, [surfaceRoad, routeMode, light, gpxTrack, startKm, endKm]);

  // Arrow icon: bearing computed from points 150 m before → 50 m after endpoint
  const arrowIcon = useMemo(() => {
    const p1 = interpolateLatLon(gpxTrack, endKm - 0.15);
    const p2 = interpolateLatLon(gpxTrack, endKm + 0.05) ?? {
      lat: endLat,
      lon: endLon,
    };
    if (!p1) return null;
    const deg = computeBearing(p1.lat, p1.lon, p2.lat, p2.lon);
    return makeArrowIcon(deg);
  }, [gpxTrack, endKm, endLat, endLon]);

  // Bounds: fit the full split polyline; expands to include rest stop coords
  const bounds = useMemo<LatLngBoundsExpression>(() => {
    const pad = 0.002; // ~220 m padding
    if (polyline.length === 0) {
      return [
        [endLat - pad, endLon - pad],
        [endLat + pad, endLon + pad],
      ];
    }
    let minLat = Infinity,
      maxLat = -Infinity,
      minLon = Infinity,
      maxLon = -Infinity;
    for (const [lat, lon] of polyline) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
    if (restStopCoords) {
      minLat = Math.min(minLat, restStopCoords.lat);
      maxLat = Math.max(maxLat, restStopCoords.lat);
      minLon = Math.min(minLon, restStopCoords.lon);
      maxLon = Math.max(maxLon, restStopCoords.lon);
    }
    if (intermediateStopCoords) {
      minLat = Math.min(minLat, intermediateStopCoords.lat);
      maxLat = Math.max(maxLat, intermediateStopCoords.lat);
      minLon = Math.min(minLon, intermediateStopCoords.lon);
      maxLon = Math.max(maxLon, intermediateStopCoords.lon);
    }
    return [
      [minLat - pad, minLon - pad],
      [maxLat + pad, maxLon + pad],
    ];
  }, [polyline, endLat, endLon, restStopCoords, intermediateStopCoords]);

  const pointFor = (a: SearchAnchor) => {
    if (a.kind === "point")
      return {
        lat: a.lat,
        lon: a.lon,
        label: a.km != null ? fmtCourseDist(a.km, unitSystem) : "route point",
      };
    if (a.kind === "rest" && restStopCoords)
      return { ...restStopCoords, label: "rest stop" };
    if (a.kind === "intermediate" && intermediateStopCoords)
      return { ...intermediateStopCoords, label: "intermediate stop" };
    return { lat: endLat, lon: endLon, label: "split end" };
  };
  const anchorPoint = pointFor(anchor);

  // The course past the split end that the around circle covers, drawn so
  // a stop a little way ahead on course reads as on course. It follows the
  // radius under the pointer while the rider picks one.
  const aroundCircleShown =
    !!onSelectStop &&
    effectiveWhere === "around" &&
    (barExpanded || (showNearby && amenities !== null));
  const aheadRadiusM =
    onSelectStop && effectiveWhere === "around" && previewRadiusM != null
      ? previewRadiusM
      : aroundCircleShown
        ? radiusM
        : null;
  const courseAhead = useMemo(() => {
    if (aheadRadiusM == null) return null;
    const { points, endKm: toKm } = courseAheadInCircle(
      gpxTrack,
      endKm,
      { lat: anchorPoint.lat, lon: anchorPoint.lon },
      aheadRadiusM,
    );
    if (points.length < 2) return null;
    const last = points[points.length - 1];
    return {
      line: decimateTrack(points),
      end: { lat: last.lat, lon: last.lon, km: toKm },
    };
  }, [gpxTrack, endKm, anchorPoint.lat, anchorPoint.lon, aheadRadiusM]);

  // Along this split starts at the search point when it lies partway along
  // the split (a picked point or the intermediate stop), so a rider can
  // search, say, from mi 50 to the end. Otherwise it covers the whole split.
  const anchorKm =
    anchor.kind === "point"
      ? (anchor.km ??
        placeOnTrack(gpxTrack, anchor.lat, anchor.lon, startKm, endKm)?.km ??
        null)
      : anchor.kind === "intermediate"
        ? (intermediateKm ?? null)
        : null;
  const alongFromKm =
    anchorKm != null && anchorKm > startKm + 0.05 && anchorKm < endKm - 0.05
      ? anchorKm
      : startKm;
  // The stretch an along search covers, drawn as a band under the route,
  // and where it starts when that is partway along the split.
  const alongBand = useMemo(
    () => decimateTrack(sliceTrackPoints(gpxTrack, alongFromKm, endKm)),
    [gpxTrack, alongFromKm, endKm],
  );
  const alongStart =
    alongFromKm > startKm ? interpolateLatLon(gpxTrack, alongFromKm) : null;
  const alongLabel =
    alongFromKm > startKm
      ? `${fmtCourseDist(alongFromKm, unitSystem)} → end`
      : undefined;

  const anchorOptions: StopSearchAnchorOption[] = [
    ...(anchor.kind === "point"
      ? [
          {
            kind: "point" as const,
            label: "Route point",
            detail: anchorPoint.label,
            available: true,
          },
        ]
      : []),
    {
      kind: "end",
      label: "Split end",
      detail: fmtCourseDist(endKm, unitSystem),
      available: true,
    },
    {
      kind: "rest",
      label: "Rest stop",
      detail: restStopCoords ? restStop?.name || "set" : "not set",
      available: !!restStopCoords,
    },
    {
      kind: "intermediate",
      label: "Intermediate stop",
      detail: intermediateStopCoords
        ? intermediateStop?.name ||
          (intermediateKm != null
            ? fmtCourseDist(intermediateKm, unitSystem)
            : "set")
        : "not set",
      available: !!intermediateStopCoords,
    },
  ];

  // Where Along this split can start: the whole split, the intermediate
  // stop, or a picked route point. The rest stop is at the split end, so it
  // would mean the whole split too.
  const alongOptions: StopSearchAnchorOption[] = [
    ...anchorOptions.filter((o) => o.kind === "point"),
    {
      kind: "end",
      label: "Whole split",
      detail: `${fmtCourseDist(startKm, unitSystem)} → end`,
      available: true,
    },
    ...anchorOptions.filter((o) => o.kind === "intermediate"),
  ];

  const changeAnchor = (kind: StopSearchAnchorKind) => {
    if (kind === "end" || kind === "rest" || kind === "intermediate")
      setAnchor({ kind });
  };

  /** Makes the route point nearest a map click the search point. */
  const pickPoint = (lat: number, lon: number) => {
    setPicking(false);
    const place = placeOnTrack(gpxTrack, lat, lon, startKm, endKm);
    if (!place) return;
    const onRoute = interpolateLatLon(gpxTrack, place.km);
    setAnchor({
      kind: "point",
      lat: onRoute?.lat ?? lat,
      lon: onRoute?.lon ?? lon,
      km: place.km,
    });
    setBarExpanded(true);
  };

  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicking(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [picking]);


  const handleSearchAlongRoute = useCallback(
    (query: string, fromKm: number) => {
      const shouldPingBackend =
        !!user && enableServerFunctions && enableGooglePlaces;
      if (!shouldPingBackend) {
        setSearchError("You do not have permission to use this feature.");
        return;
      }

      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearchLoading(true);
      setSearchError(null);

      // Google has no way to search part of a route, so send only the
      // stretch from fromKm to the split end.
      const slice = sliceTrackPoints(gpxTrack, fromKm, endKm);
      const sampled = sampleTrackForRoute(slice, 1.0);
      const encodedPolyline = encodePolyline(sampled);

      stopPages();
      // Google gives no distances for route searches: measure each place
      // from the split's track and list them in riding order.
      const onTrack = (raw: NearbyAmenityResult[]): NearbyAmenity[] =>
        raw.map((r) => {
          const a = fromApiResult(r);
          const place = placeOnTrack(gpxTrack, a.lat, a.lon, fromKm, endKm);
          if (!place) return a;
          const offRouteM = Math.round(place.offRouteM);
          return {
            ...a,
            distanceM: offRouteM,
            routeKm: place.km,
            // Close enough to end the split there.
            onCourse:
              offRouteM <= NEAR_COURSE_M
                ? { km: place.km, fromEndKm: place.km - endKm, offRouteM }
                : undefined,
          };
        });
      const ridingOrder: ResultOrder = (a, b) =>
        (a.routeKm ?? Infinity) - (b.routeKm ?? Infinity) ||
        a.distanceM - b.distanceM;

      searchAlongRoute(query, encodedPolyline, ctrl.signal)
        .then((page) => {
          if (ctrl.signal.aborted) return;
          const results = onTrack(page.results).sort(ridingOrder);
          startPages(
            (token, signal) =>
              searchAlongRoute(
                query,
                encodedPolyline,
                signal,
                undefined,
                undefined,
                token,
              ).then((p) => ({
                results: onTrack(p.results),
                next: p.nextPageToken,
              })),
            page.nextPageToken,
            ridingOrder,
          );
          setSearchKind("route");
          setAmenities(results);
          setShowNearby(true);
          autoOpenList();
        })
        .catch((err: unknown) => {
          if ((err as { name?: string }).name === "AbortError") return;
          lastRunRef.current = null;
          setSearchError(
            "Route search failed. Check your connection and try again.",
          );
        })
        .finally(() => setSearchLoading(false));
    },
    [
      gpxTrack,
      endKm,
      user,
      enableServerFunctions,
      enableGooglePlaces,
      autoOpenList,
      startPages,
      stopPages,
    ],
  );

  // Around results on or near the course get their course position, so a
  // place a mile off the split end shows as on course ahead, not a detour,
  // and the split end can move to it.
  // The course looked at runs from the split start to as far past its end
  // as the search circle could reach along it.
  const markOnCourse = useCallback(
    (list: NearbyAmenity[], r: number): NearbyAmenity[] => {
      const toKm = endKm + aheadScanKm(r);
      return list.map((a) => {
        const place = placeOnTrack(gpxTrack, a.lat, a.lon, startKm, toKm);
        // Recomputed in full: a relabel after the end moves drops old ones.
        return {
          ...a,
          onCourse:
            place && place.offRouteM <= NEAR_COURSE_M
              ? {
                  km: place.km,
                  fromEndKm: place.km - endKm,
                  offRouteM: Math.round(place.offRouteM),
                }
              : undefined,
        };
      });
    },
    [gpxTrack, startKm, endKm],
  );

  const handleSearch = useCallback(
    async (
      overrideRadius?: number,
      overrideTypes?: Set<string>,
      anchorLat?: number,
      anchorLon?: number,
    ) => {
      const searchRadius = overrideRadius ?? radiusM;
      const searchTypes = overrideTypes ?? selectedTypes;
      // Use provided anchor or fall back to the last-used centre
      const lat = anchorLat ?? searchCenterRef.current.lat;
      const lon = anchorLon ?? searchCenterRef.current.lon;
      searchCenterRef.current = { lat, lon };

      const all = [...searchTypes];
      if (all.length === 0) {
        setSearchError("NO_TYPES");
        return;
      }

      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearchLoading(true);
      setSearchError(null);
      // Stop-type searches come in one piece: no more pages.
      stopPages();

      try {
        const found = await queryNearbyAmenities(
          lat,
          lon,
          searchRadius,
          enableServerFunctions,
          enableGooglePlaces,
          user,
          ctrl.signal,
          all,
        );
        if (ctrl.signal.aborted) return;
        const results = sortByHoursThenDistance(
          markOnCourse(found.results, searchRadius),
        );
        setSearchError(unavailableNotice(found.unavailable));
        setSearchKind("nearby");
        setAmenities(results);
        setShowNearby(true);
      } catch (err: unknown) {
        lastRunRef.current = null;
        const msg = (err as { message?: string }).message ?? "";
        if (msg.startsWith("OVERPASS_OOM:")) {
          setSearchError(
            "Search exceeded available memory — try a smaller radius or fewer stop types.",
          );
        } else {
          setSearchError("Search failed. Check your connection and try again.");
        }
      } finally {
        setSearchLoading(false);
      }
    },
    [
      radiusM,
      selectedTypes,
      enableServerFunctions,
      enableGooglePlaces,
      user,
      stopPages,
      markOnCourse,
    ],
  );

  const runTextSearch = useCallback(
    (query: string, lat: number, lon: number, r: number) => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearchLoading(true);
      setSearchError(null);
      stopPages();
      searchPlacesText(query, lat, lon, r, ctrl.signal)
        .then((page) => {
          if (ctrl.signal.aborted) return;
          const results = markOnCourse(page.results.map(fromApiResult), r);
          results.sort((a, b) => a.distanceM - b.distanceM);
          startPages(
            (token, signal) =>
              searchPlacesText(query, lat, lon, r, signal, token).then((p) => ({
                results: markOnCourse(p.results.map(fromApiResult), r),
                next: p.nextPageToken,
              })),
            page.nextPageToken,
          );
          setSearchKind("text");
          setAmenities(results);
          setShowNearby(true);
        })
        .catch((err: unknown) => {
          if ((err as { name?: string }).name === "AbortError") return;
          lastRunRef.current = null;
          setSearchError(
            "Text search failed. Check your connection and try again.",
          );
        })
        .finally(() => setSearchLoading(false));
    },
    [startPages, stopPages, markOnCourse],
  );

  /**
   * Says whether this search is the one already on screen or loading. If so,
   * shows its results again and returns true, so no second request goes out.
   */
  const repeatOfLast = (key: string): boolean => {
    if (key !== lastRunRef.current) return false;
    if (searchLoading) return true;
    if (amenities === null) return false;
    setShowNearby(true);
    autoOpenList();
    return true;
  };

  /** Searches around one point. */
  const searchAround = (
    point: { lat: number; lon: number; label: string },
    what: SearchWhat = currentWhat(),
  ) => {
    if (what.mode === "text" && !what.text.trim()) {
      setBarExpanded(true);
      return;
    }
    if (what.mode === "types" && what.types.size === 0) {
      setBarExpanded(true);
      setBarPanel("types");
      return;
    }
    // Fit the search circle in view, clear of the search bar (at the top on
    // a wide map, a pill at the bottom on a narrow one).
    mapRef.current?.fitBounds(
      latLng(point.lat, point.lon).toBounds(radiusM * 2),
      { animate: false, ...circleFitPadding() },
    );
    const key = `around:${point.lat.toFixed(6)},${point.lon.toFixed(6)}:${radiusM}:${searchKey(asStored(what))}`;
    if (repeatOfLast(key)) return;
    closeAutoOpenedList();
    lastRunRef.current = key;
    searchCenterRef.current = { lat: point.lat, lon: point.lon };
    setTextRadiusM(radiusM);
    setLastSummary(
      describeSearch(
        { ...what, radiusM, where: "around", anchorLabel: point.label },
        unitSystem,
      ),
    );
    rememberSearch(what);
    if (what.mode === "text")
      runTextSearch(what.text.trim(), point.lat, point.lon, radiusM);
    else handleSearch(radiusM, new Set(what.types), point.lat, point.lon);
  };

  /** Runs a search from the bar: along the split or around its point. */
  const runSearch = (
    searchWhere: StopSearchWhere,
    what: SearchWhat = currentWhat(),
  ) => {
    setBarPanel(null);
    setPreviewRadiusM(null);
    if (searchWhere === "along") {
      if (!what.text.trim()) return;
      const key = `along:${alongFromKm}-${endKm}:${searchKey(asStored({ ...what, mode: "text" }))}`;
      if (repeatOfLast(key)) {
        if (narrowMap) setBarExpanded(false);
        return;
      }
      closeAutoOpenedList();
      lastRunRef.current = key;
      setLastSummary(
        describeSearch(
          {
            ...what,
            mode: "text",
            radiusM,
            where: "along",
            anchorLabel: anchorPoint.label,
            alongLabel,
          },
          unitSystem,
        ),
      );
      rememberSearch({ ...what, mode: "text" });
      handleSearchAlongRoute(what.text.trim(), alongFromKm);
    } else {
      searchAround(anchorPoint, what);
    }
    if (narrowMap) setBarExpanded(false);
  };

  /** A recent-search chip: make it the bar's criteria and run it. */
  const runRecent = (r: RecentStopSearch) => {
    const what = applySearch(r);
    // Along the split searches by text only.
    const searchWhere = r.mode === "types" ? "around" : effectiveWhere;
    setWhere(searchWhere);
    runSearch(searchWhere, what);
  };

  /**
   * The Route Point popup's Along button: start Along this split at that
   * point. It doesn't search, so the rider can type what to look for first.
   */
  const alongFrom = (a: SearchAnchor) => {
    setAnchor(a);
    setWhere("along");
    setSearchMode("text");
    setBarPanel(null);
    setBarExpanded(true);
    setFocusTextRequest((n) => n + 1);
  };

  /** A clicked route point as a search point, with its course position. */
  const pendingPoint = (p: { lat: number; lon: number }): SearchAnchor => ({
    kind: "point",
    lat: p.lat,
    lon: p.lon,
    km: placeOnTrack(gpxTrack, p.lat, p.lon, startKm, endKm)?.km ?? null,
  });

  /** A popup's Nearby Stops button: make that point the anchor and search. */
  const searchFrom = (a: SearchAnchor) => {
    setAnchor(a);
    setWhere("around");
    searchAround(pointFor(a));
  };

  // A result can be used as the split's rest stop, or as its intermediate
  // stop when the split has one.
  const stopTargets: StopTarget[] = [
    ...(onSelectStop
      ? [
          {
            key: "main" as const,
            label: "Rest",
            popupLabel: "Rest Stop",
            icon: "fa-bookmark",
            select: onSelectStop,
            current: restStop,
            noun: "rest stop",
          },
        ]
      : []),
    ...(onSelectIntermediateStop
      ? [
          {
            key: "intermediate" as const,
            label: "Interm.",
            popupLabel: "Intermediate",
            icon: "fa-location-dot",
            select: (patch: Partial<RestStopForm>) =>
              onSelectIntermediateStop(
                patch as Partial<IntermediateRestStopForm>,
              ),
            current: intermediateStop,
            noun: "intermediate stop",
          },
        ]
      : []),
  ];
  const picker = useStopPicker(stopTargets, mapRef);

  // "Stop here": move the split end to a result and make it the rest stop,
  // as one change (the parent applies both together). Asks first when the
  // place's hours are unknown or it would replace the rest stop, like the
  // Rest button does.
  const [stopHereConfirm, setStopHereConfirm] =
    useState<StopPickQuestion | null>(null);
  const stopHere = (a: NearbyAmenity) => {
    const km = a.onCourse?.km;
    if (!onMoveEnd || km == null) return;
    keepResultsOnMoveRef.current = true;
    mapRef.current?.flyTo([a.lat, a.lon], 14, { animate: false });
    // Called once: at once, or after a reverse geocode fills the address.
    applyAmenityAsStop(a, (patch) => onMoveEnd(km, patch));
  };
  const askStopHere = (a: NearbyAmenity) => {
    mapRef.current?.closePopup();
    card.close();
    const question = stopPickQuestion(
      a,
      stopTargets.find((t) => t.key === "main"),
    );
    if (question) setStopHereConfirm(question);
    else stopHere(a);
  };

  // When the rider would reach a result, and whether it's open then.
  const etaOf = (a: NearbyAmenity): ResultEta | null =>
    etaContext ? resultEta(a, etaContext) : null;

  // Moving the split end to a result on the course, when the new end stays
  // inside the split's start and the next split's end.
  const moveEndFor = (a: NearbyAmenity): MoveEndAction | undefined => {
    const c = a.onCourse;
    if (!onMoveEnd || !c || Math.abs(c.fromEndKm) < 0.05) return undefined;
    if (c.km <= startKm + 0.05) return undefined;
    if (moveEndMaxKm != null && c.km >= moveEndMaxKm - 0.05) return undefined;
    return {
      at: fmtCourseDist(c.km, unitSystem),
      onStopHere: onSelectStop ? () => askStopHere(a) : undefined,
      onMoveOnly: () => {
        keepResultsOnMoveRef.current = true;
        mapRef.current?.closePopup();
        card.close();
        onMoveEnd(c.km);
      },
      keepsRest: replacedStopName(restStop, a),
    };
  };
  // Phone sheet: a tapped pin or row opens its place card in the sheet.
  // The list's "within" limit; the pins and list show what it keeps.
  const distanceFilter = useDistanceFilter(
    amenities,
    searchKind === "route",
    unitSystem,
  );
  // The list's order; pins don't change. Open-at-ETA needs the plan's times.
  const [sortBy, setSortBy] = useState<ResultSort>("default");
  const activeSort: ResultSort =
    sortBy === "eta" && !etaContext ? "default" : sortBy;
  const shownAmenities = distanceFilter.shown
    ? sortResults(distanceFilter.shown, activeSort, etaOf)
    : distanceFilter.shown;
  const card = usePlaceCard(shownAmenities, mapRef, placement === "sheet");
  // Elsewhere a row click opens its pin's popup and the open pin's row is lit.
  const focus = useResultFocus(shownAmenities, mapRef);
  const selectedStop =
    placement === "sheet" ? card.stop : focus.focused;
  const cardPick = (a: NearbyAmenity, key: StopTarget["key"]) => {
    picker.pick(a, key);
    card.close();
    setShowList(false);
  };

  // Guard against NaN coordinates — can occur transiently when the parent
  // re-renders with an incomplete profile (e.g. during tab switch).
  // Returning null prevents Leaflet from throwing "Invalid LatLng (NaN, NaN)".
  const resultCount = showNearby && amenities !== null ? amenities.length : null;
  const onResultsChangeRef = useRef(onResultsChange);
  onResultsChangeRef.current = onResultsChange;
  // Tell the parent when results land or go away. A new search reports even
  // when the count is unchanged, since amenities is a new array.
  useEffect(() => {
    onResultsChangeRef.current?.(resultCount);
  }, [resultCount, amenities]);

  if (!Number.isFinite(endLat) || !Number.isFinite(endLon)) {
    return <div className="split-endpoint-map" />;
  }

  const listShown =
    showNearby && amenities !== null && (externalList ? !!listHost : showList);
  // The sheet takes the search pill's place; its search button lowers the
  // sheet to its strip and opens the bar at the top of the map.
  const editSearchFromSheet = () => {
    listAutoOpenedRef.current = false;
    setShowList(false);
    setBarExpanded(true);
  };
  const listPanel =
    showNearby && amenities !== null ? (
      <div
          className={`split-map-amenity-list split-map-amenity-list--${placement}`}
        >
          <StopResultsHeader
            count={amenities.length}
            summary={lastSummary}
            filter={distanceFilter}
            sort={{
              value: activeSort,
              set: setSortBy,
              route: searchKind === "route",
              etaAvailable: !!etaContext,
            }}
            unitSystem={unitSystem}
            scoutUrl={scoutMapsUrl(
              effectiveMode === "text" ? textQuery : null,
              selectedTypes,
              anchorPoint.lat,
              anchorPoint.lon,
            )}
            onHide={
              externalList
                ? undefined
                : () => {
                    listAutoOpenedRef.current = false;
                    setShowList(false);
                  }
            }
            onClear={() => setShowNearby(false)}
            onEditSearch={placement === "sheet" ? editSearchFromSheet : undefined}
          />
          {amenities.length === 0 ? (
            <div className="split-map-amenity-empty">
              {searchKind === "route"
                ? "No results found along the route. Try a different search term."
                : searchKind === "text"
                  ? `No results found. Try a different search term or adjusting your search radius.`
                  : `No stops found within ${fmtDist(textRadiusM ?? radiusM, unitSystem)}. Try adjusting your search radius or stop types.`}
            </div>
          ) : (
            <>
            {searchKind === "route" && (
              <div className="split-map-amenity-divider" role="note">
                Results are near the route, not within a set distance. Each
                shows how far it is off the route and where along the course.
              </div>
            )}
            {(shownAmenities ?? []).map((a, i, shown) => (
              <Fragment key={a.id}>
              {activeSort !== "eta" &&
                isOutsideRadius(a) &&
                (i === 0 || !isOutsideRadius(shown[i - 1])) && (
                  <div className="split-map-amenity-divider" role="note">
                    <strong>
                      Outside {fmtDist(textRadiusM ?? 0, unitSystem)}.
                    </strong>{" "}
                    Google can include strong matches beyond the search
                    radius.
                  </div>
                )}
              <StopResultRow
                a={a}
                unitSystem={unitSystem}
                outside={isOutsideRadius(a)}
                eta={etaOf(a)}
                targets={stopTargets}
                onPick={picker.pick}
                flashed={picker.flashed}
                onOpen={
                  placement === "sheet"
                    ? () => card.show(a)
                    : () => focus.focus(a)
                }
                openLabel={
                  placement === "sheet" ? undefined : `Show ${a.name} on the map`
                }
                selected={selectedStop?.id === a.id}
              />
              </Fragment>
            ))}
            </>
          )}
          <ShowMoreResults more={more} />
          {amenities.length > 0 && <ResultCredits results={amenities} />}
        </div>
    ) : null;

  return (
    <div
      ref={rootRef}
      className={`split-endpoint-map${expanded ? " map-expanded" : ""}`}
    >
      <div
        className={`split-map-body${placement === "side" && listShown ? " split-map-body--side" : ""}`}
      >
      <div
        className={`split-endpoint-map-canvas${picking ? " split-endpoint-map-canvas--picking" : ""}${onSelectStop && barDocked ? " map-canvas--docked-bar" : ""}`}
        ref={canvasRef}
      >
        {/* Empty-result overlay removed — handled in the list panel below */}

        <MapContainer
          ref={mapRef}
          bounds={bounds}
          boundsOptions={{ padding: [20, 20] }}
          scrollWheelZoom={true}
          attributionControl={false}
          style={{ height: "100%", width: "100%" }}
        >
          <AttributionControl position="bottomleft" />
          <Pane name="search-band" style={{ zIndex: 392 }} />
          <Pane name="route-lines" style={{ zIndex: 393 }} />
          <Pane name="route-labels" style={{ zIndex: 397 }} />
          <MapVisibilityInvalidator />
          <ScrollWheelActivator />
          <FitBounds bounds={bounds} options={fitOptions} />
          {(() => {
            const activeTileUrl = GOOGLE_TILE_LAYER_KEYS.has(mapStyle)
              ? resolvedGoogleUrl
              : MAP_TILE_LAYERS[mapStyle].url;
            return activeTileUrl != null ? (
              <TileLayer
                key={mapStyle}
                url={activeTileUrl}
                attribution={MAP_TILE_LAYERS[mapStyle].attribution}
                {...tileZoomProps(mapStyle)}
              />
            ) : null;
          })()}

          {/* Zoom-adaptive distance labels and direction arrows */}
          {showMarkers && (
            <ZoomableMarkers
              gpxTrack={gpxTrack}
              startKm={startKm}
              endKm={endKm}
              unitSystem={unitSystem}
            />
          )}

          {/* Route coloured by surface or road type (drawn under the plain
              line, which turns transparent but still takes clicks) */}
          {colouredRoute?.map((line, i) => (
            <Polyline
              key={`${routeMode}-${i}`}
              positions={line.positions as LatLngExpression[]}
              pathOptions={{ color: line.color, weight: 4, opacity: 0.95 }}
              pane="route-lines"
              interactive={false}
            />
          ))}

          {/* Route slice polyline */}
          {polyline.length >= 2 && (
            <Polyline
              positions={polyline as LatLngExpression[]}
              pathOptions={{
                color: "#6b8aff",
                weight: colouredRoute ? 6 : 3,
                opacity: colouredRoute ? 0 : 0.85,
                ...(onPolylineClick ? { className: "polyline-clickable" } : {}),
              }}
              pane="route-lines"
              eventHandlers={
                onPolylineClick
                  ? {
                      click: (e) => {
                        if (picking) return;
                        // Leaflet takes clicks a few pixels off the line,
                        // which is far when zoomed out: snap to the route.
                        const { lat, lng: lon } = e.latlng;
                        const place = placeOnTrack(
                          gpxTrack,
                          lat,
                          lon,
                          startKm,
                          endKm,
                        );
                        const onRoute = place
                          ? interpolateLatLon(gpxTrack, place.km)
                          : null;
                        setPendingClick(
                          onRoute
                            ? { lat: onRoute.lat, lon: onRoute.lon }
                            : { lat, lon },
                        );
                      },
                    }
                  : undefined
              }
            />
          )}

          {/* Search area: the radius around the anchor (dotted for text
              search, where it is only a preference), and the radius option
              under the pointer */}
          {onSelectStop &&
            effectiveWhere === "around" &&
            (barExpanded || (showNearby && amenities !== null)) && (
              <Circle
                center={[anchorPoint.lat, anchorPoint.lon]}
                radius={radiusM}
                pathOptions={{
                  color: "#7fb2f5",
                  weight: 1.5,
                  opacity: 0.75,
                  fillOpacity: 0.04,
                  dashArray: effectiveMode === "text" ? "2 6" : undefined,
                  interactive: false,
                }}
              />
            )}
          {courseAhead && (
            <>
              {/* A solid faint band under the dashes, so the gaps don't
                  vanish into road casing on busy tiles (Google). */}
              <Polyline
                positions={courseAhead.line as LatLngExpression[]}
                pane="route-lines"
                pathOptions={{
                  color: "#6b8aff",
                  weight: 7,
                  opacity: 0.3,
                  lineCap: "round",
                  lineJoin: "round",
                  interactive: false,
                }}
              />
              <Polyline
                positions={courseAhead.line as LatLngExpression[]}
                pane="route-lines"
                pathOptions={{
                  color: "#3d5afe",
                  weight: 3.5,
                  opacity: 0.95,
                  dashArray: "8 6",
                  lineCap: "butt",
                  interactive: false,
                }}
              />
              <Marker
                position={[courseAhead.end.lat, courseAhead.end.lon]}
                icon={makeTickIcon(fmtCourseDist(courseAhead.end.km, unitSystem))}
                interactive={false}
                pane="route-labels"
              />
            </>
          )}
          {onSelectStop && effectiveWhere === "around" && previewRadiusM != null && (
            <Circle
              center={[anchorPoint.lat, anchorPoint.lon]}
              radius={previewRadiusM}
              pathOptions={{
                color: "#f5a623",
                weight: 1.5,
                fillOpacity: 0.05,
                dashArray: "2 6",
                interactive: false,
              }}
            />
          )}
          {onSelectStop &&
            effectiveWhere === "along" &&
            (barExpanded || (showNearby && amenities !== null)) && (
              <>
                {alongBand.length >= 2 && (
                  <Polyline
                    positions={alongBand as LatLngExpression[]}
                    pane="search-band"
                    pathOptions={{
                      color: "#7fb2f5",
                      weight: 16,
                      opacity: 0.4,
                      lineCap: "round",
                      lineJoin: "round",
                      interactive: false,
                    }}
                  />
                )}
                {alongStart && (
                  <CircleMarker
                    center={[alongStart.lat, alongStart.lon]}
                    radius={6}
                    pathOptions={{
                      color: "#6b8aff",
                      weight: 3,
                      fillColor: "#ffffff",
                      fillOpacity: 1,
                      interactive: false,
                    }}
                  />
                )}
              </>
            )}
          {onSelectStop && anchor.kind === "point" && effectiveWhere === "around" && (
            <CircleMarker
              center={[anchorPoint.lat, anchorPoint.lon]}
              radius={6}
              pathOptions={{
                color: "#6b8aff",
                weight: 3,
                fillColor: "#ffffff",
                fillOpacity: 1,
                interactive: false,
              }}
            />
          )}

          {picking && <PickPointHandler onPick={pickPoint} />}

          {/* Search anchor popup from polyline click */}
          {pendingClick && onPolylineClick && (
            <Popup
              position={[pendingClick.lat, pendingClick.lon]}
              eventHandlers={{ remove: () => setPendingClick(null) }}
            >
              <div className="split-map-popup">
                <div className="split-map-popup-type-badge">Route Point</div>
                <div className="split-map-popup-meta">
                  <i
                    className="fa-solid fa-location-dot split-map-popup-row-icon"
                    aria-hidden="true"
                  />
                  {pendingClick.lat.toFixed(5)}, {pendingClick.lon.toFixed(5)}
                </div>
                <div className="split-map-popup-links">
                  <a
                    href={googleMapsSearchUrl(
                      "Route point",
                      pendingClick.lat,
                      pendingClick.lon,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Google Maps ↗
                  </a>
                </div>
                <div className="split-map-popup-btn-row split-map-popup-btn-row--stack">
                  <button
                    type="button"
                    className="split-map-popup-btn split-map-popup-btn--grow"
                    onClick={() => {
                      searchFrom(pendingPoint(pendingClick));
                      setPendingClick(null);
                      mapRef.current?.closePopup();
                    }}
                  >
                    <i
                      className="fa-solid fa-magnifying-glass"
                      aria-hidden="true"
                    />{" "}
                    Nearby Stops
                  </button>
                  {canAlong && (
                    <button
                      type="button"
                      className="split-map-popup-btn split-map-popup-btn--grow"
                      title="Search along the split from this point to its end"
                      onClick={() => {
                        alongFrom(pendingPoint(pendingClick));
                        setPendingClick(null);
                        mapRef.current?.closePopup();
                      }}
                    >
                      <i className="fa-solid fa-route" aria-hidden="true" />{" "}
                      Along from here
                    </button>
                  )}
                </div>
              </div>
            </Popup>
          )}

          {/* Direction arrow at endpoint */}
          {!endpointDefined ? (
            <Marker
              position={[endLat, endLon]}
              icon={makeUndefinedEndpointIcon()}
            >
              <Popup>
                <strong>Split endpoint</strong>
                <br />
                Distance not yet defined
              </Popup>
            </Marker>
          ) : arrowIcon ? (
            <Marker position={[endLat, endLon]} icon={arrowIcon}>
              <Popup>
                <div className="split-map-popup">
                  <div className="split-map-popup-type-badge">
                    Split Endpoint
                  </div>
                  <div className="split-map-popup-meta">
                    <i
                      className="fa-solid fa-location-dot split-map-popup-row-icon"
                      aria-hidden="true"
                    />
                    {endLat.toFixed(5)}, {endLon.toFixed(5)}
                  </div>
                  <div className="split-map-popup-links">
                    <a
                      href={googleMapsSearchUrl(
                        "Split endpoint",
                        endLat,
                        endLon,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Google Maps ↗
                    </a>
                  </div>
                  {onSelectStop && (
                    <div className="split-map-popup-btn-row">
                      <button
                        type="button"
                        className="split-map-popup-btn split-map-popup-btn--grow"
                        onClick={() => {
                          searchFrom({ kind: "end" });
                          mapRef.current?.closePopup();
                        }}
                      >
                        <i
                          className="fa-solid fa-magnifying-glass"
                          aria-hidden="true"
                        />{" "}
                        Nearby Stops
                      </button>
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          ) : (
            <CircleMarker
              center={[endLat, endLon]}
              radius={9}
              pathOptions={{
                color: "#1a1a2e",
                weight: 2,
                fillColor: "#f87171",
                fillOpacity: 1,
              }}
            >
              <Popup>
                <div className="split-map-popup">
                  <div className="split-map-popup-type-badge">
                    Split Endpoint
                  </div>
                  <div className="split-map-popup-meta">
                    <i
                      className="fa-solid fa-location-dot split-map-popup-row-icon"
                      aria-hidden="true"
                    />
                    {endLat.toFixed(5)}, {endLon.toFixed(5)}
                  </div>
                  <div className="split-map-popup-links">
                    <a
                      href={googleMapsSearchUrl(
                        "Split endpoint",
                        endLat,
                        endLon,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Google Maps ↗
                    </a>
                  </div>
                  {onSelectStop && (
                    <div className="split-map-popup-btn-row">
                      <button
                        type="button"
                        className="split-map-popup-btn split-map-popup-btn--grow"
                        onClick={() => {
                          searchFrom({ kind: "end" });
                          mapRef.current?.closePopup();
                        }}
                      >
                        <i
                          className="fa-solid fa-magnifying-glass"
                          aria-hidden="true"
                        />{" "}
                        Nearby Stops
                      </button>
                    </div>
                  )}
                </div>
              </Popup>
            </CircleMarker>
          )}

          {/* Rest stop marker — purple, geocoded from address */}
          {restStop?.enabled && restStopCoords && (
            <Marker
              position={[restStopCoords.lat, restStopCoords.lon]}
              icon={restStopIcon}
            >
              <Popup>
                <div className="split-map-popup">
                  <div className="split-map-popup-type-badge">
                    <i
                      className="fa-solid fa-flag-checkered split-map-popup-type-icon"
                      aria-hidden="true"
                    />{" "}
                    Rest Stop
                  </div>
                  {(restStop?.name || restStop?.address) && (
                    <div className="split-map-popup-title">
                      <strong>{restStop?.name || restStop?.address}</strong>
                    </div>
                  )}
                  <div className="split-map-popup-meta">
                    <i
                      className="fa-solid fa-location-dot split-map-popup-row-icon"
                      aria-hidden="true"
                    />
                    {restStopCoords.lat.toFixed(5)},{" "}
                    {restStopCoords.lon.toFixed(5)}
                  </div>
                  <div className="split-map-popup-links">
                    <a
                      href={googleMapsSearchUrl(
                        restStop?.name ||
                          restStop?.address ||
                          `${restStopCoords.lat},${restStopCoords.lon}`,
                        restStopCoords.lat,
                        restStopCoords.lon,
                        restStop?.googlePlaceId,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Google Maps ↗
                    </a>
                  </div>
                  {onSelectStop && (
                    <div className="split-map-popup-btn-row">
                      <button
                        type="button"
                        className="split-map-popup-btn split-map-popup-btn--grow"
                        onClick={() => {
                          searchFrom({ kind: "rest" });
                          mapRef.current?.closePopup();
                        }}
                      >
                        <i
                          className="fa-solid fa-magnifying-glass"
                          aria-hidden="true"
                        />{" "}
                        Nearby Stops
                      </button>
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          )}

          {/* Intermediate rest stop marker — amber, positioned by distance */}
          {intermediateStop?.enabled && intermediateStopCoords && (
            <Marker
              position={[
                intermediateStopCoords.lat,
                intermediateStopCoords.lon,
              ]}
              icon={intermediateStopIcon}
            >
              <Popup>
                <div className="split-map-popup">
                  <div className="split-map-popup-type-badge">
                    <i
                      className="fa-regular fa-flag split-map-popup-type-icon"
                      aria-hidden="true"
                    />{" "}
                    Intermediate Stop
                  </div>
                  {(intermediateStop.name || intermediateStop.address) && (
                    <div className="split-map-popup-title">
                      <strong>
                        {intermediateStop.name || intermediateStop.address}
                      </strong>
                    </div>
                  )}
                  <div className="split-map-popup-meta">
                    <i
                      className="fa-solid fa-location-dot split-map-popup-row-icon"
                      aria-hidden="true"
                    />
                    {intermediateStopCoords.lat.toFixed(5)},{" "}
                    {intermediateStopCoords.lon.toFixed(5)}
                  </div>
                  <div className="split-map-popup-links">
                    <a
                      href={googleMapsSearchUrl(
                        intermediateStop.name ||
                          intermediateStop.address ||
                          `${intermediateStopCoords.lat},${intermediateStopCoords.lon}`,
                        intermediateStopCoords.lat,
                        intermediateStopCoords.lon,
                        intermediateStop.googlePlaceId,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Google Maps ↗
                    </a>
                  </div>
                  {onSelectIntermediateStop && (
                    <div className="split-map-popup-btn-row">
                      <button
                        type="button"
                        className="split-map-popup-btn split-map-popup-btn--grow"
                        onClick={() => {
                          searchFrom({ kind: "intermediate" });
                          mapRef.current?.closePopup();
                        }}
                      >
                        <i
                          className="fa-solid fa-magnifying-glass"
                          aria-hidden="true"
                        />{" "}
                        Nearby Stops
                      </button>
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          )}

          {/* Nearby amenity pins — only shown after user requests them */}
          {showNearby &&
            shownAmenities?.map((a) => (
              <Marker
                key={a.id}
                position={[a.lat, a.lon]}
                icon={amenityPin(a, isOutsideRadius(a))}
                ref={focus.markerRef(a.id)}
                zIndexOffset={selectedStop?.id === a.id ? 1000 : 0}
                eventHandlers={
                  placement === "sheet"
                    ? {
                        click: () => {
                          card.show(a);
                          setShowList(true);
                        },
                      }
                    : focus.markerHandlers(a)
                }
              >
                {placement !== "sheet" && (
                <Popup>
                  <StopResultPopup
                    a={a}
                    unitSystem={unitSystem}
                    targets={stopTargets}
                    onPick={picker.pick}
                    moveEnd={moveEndFor(a)}
                    eta={etaOf(a)}
                  />
                </Popup>
                )}
              </Marker>
            ))}
          {selectedStop && (
            <CircleMarker
              center={[selectedStop.lat, selectedStop.lon]}
              radius={18}
              pathOptions={{
                color: "#4ade80",
                weight: 3,
                fill: false,
                interactive: false,
              }}
            />
          )}
          {/* Wind overlay — one arrow per hourly sample */}
          {showWindOverlay &&
            splitHourlyWeather &&
            splitHourlyWeather.map((pt, i) => {
              // ── Scale constants — adjust these to taste ──────────────────
              /** px at 0 km/h wind */
              const ARROW_MIN = 12;
              /** px at max wind */
              const ARROW_MAX = 32;
              /** wind speed (km/h) that maps to ARROW_MAX */
              const SPEED_AT_MAX = 60;
              // ─────────────────────────────────────────────────────────────
              const sz = Math.round(
                ARROW_MIN +
                  (ARROW_MAX - ARROW_MIN) *
                    Math.min(pt.weather.windSpeed / SPEED_AT_MAX, 1),
              );
              const half = sz / 2;
              const arrowSvg = `<svg viewBox="0 0 10 20" width="${sz}" height="${sz}" xmlns="http://www.w3.org/2000/svg" style="transform:rotate(${
                (pt.weather.windDirection + 180) % 360
              }deg);transform-origin:50% 50%;display:block;overflow:visible"><line x1="5" y1="18" x2="5" y2="9" stroke="rgba(255,255,255,0.9)" stroke-width="2.5" stroke-linecap="round"/><line x1="5" y1="18" x2="5" y2="9" stroke="#111827" stroke-width="1" stroke-linecap="round"/><polygon points="5,1 9,10 5,7 1,10" fill="#111827" stroke="rgba(255,255,255,0.9)" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
              return (
                <Marker
                  key={i}
                  position={[pt.lat, pt.lon]}
                  icon={divIcon({
                    html: arrowSvg,
                    className: "",
                    iconSize: [sz, sz],
                    iconAnchor: [half, half],
                  })}
                >
                  <Popup>
                    <div style={{ fontSize: "0.75rem", lineHeight: 1.5 }}>
                      <strong>
                        {new Date(pt.timeIso).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </strong>
                      <br />
                      Wind:{" "}
                      {unitSystem === "imperial"
                        ? Math.round(pt.weather.windSpeed / 1.60934)
                        : Math.round(pt.weather.windSpeed)}{" "}
                      {unitSystem === "imperial" ? "mph" : "km/h"} from{" "}
                      {
                        [
                          "N",
                          "NNE",
                          "NE",
                          "ENE",
                          "E",
                          "ESE",
                          "SE",
                          "SSE",
                          "S",
                          "SSW",
                          "SW",
                          "WSW",
                          "W",
                          "WNW",
                          "NW",
                          "NNW",
                        ][Math.round(pt.weather.windDirection / 22.5) % 16]
                      }
                      {pt.weather.windGusts > pt.weather.windSpeed
                        ? ` (gusts ${unitSystem === "imperial" ? Math.round(pt.weather.windGusts / 1.60934) : Math.round(pt.weather.windGusts)} ${unitSystem === "imperial" ? "mph" : "km/h"})`
                        : ""}
                      <br />
                      Temp:{" "}
                      {unitSystem === "imperial"
                        ? Math.round((pt.weather.temperature * 9) / 5 + 32)
                        : Math.round(pt.weather.temperature)}
                      {unitSystem === "imperial" ? "°F" : "°C"}
                    </div>
                  </Popup>
                </Marker>
              );
            })}
        </MapContainer>

        {onSelectStop && (
          <NearbySearchBar
            {...barProps}
            unitSystem={unitSystem}
            where={effectiveWhere}
            anchorLabel={anchorPoint.label}
            alongLabel={alongLabel}
            onWhereChange={setWhere}
            canAlong={canAlong}
            loading={searchLoading}
            expanded={barExpanded}
            onExpandedChange={setBarExpanded}
            panel={barPanel}
            onPanelChange={setBarPanel}
            narrow={narrowMap}
            docked={barDocked}
            onSearch={() => runSearch(effectiveWhere)}
            onRecent={runRecent}
            onPreviewRadius={setPreviewRadiusM}
            anchorOptions={anchorOptions}
            anchorKind={anchor.kind}
            onAnchorChange={changeAnchor}
            alongOptions={alongOptions}
            focusTextRequest={focusTextRequest}
            alongKind={alongFromKm > startKm ? anchor.kind : "end"}
            onPickPoint={() => {
              setPicking(true);
              setPendingClick(null);
              if (narrowMap) setBarExpanded(false);
            }}
          />
        )}
        {picking && (
          <div
            className={`split-map-pick-banner${narrowMap ? " split-map-pick-banner--top" : ""}`}
            role="status"
          >
            <i className="fa-solid fa-crosshairs" aria-hidden="true" />
            <span>Click the route to set the search point.</span>
            <button type="button" onClick={() => setPicking(false)}>
              Cancel
            </button>
          </div>
        )}
        <div className="split-map-controls-stack">
          <select
            className="split-map-tile-select"
            value={mapStyle}
            onChange={(e) => setMapStyle(e.target.value as MapTileLayerKey)}
            title="Map style"
            aria-label="Map style"
          >
            {(Object.keys(MAP_TILE_LAYERS) as MapTileLayerKey[])
              .filter(
                (key) => !GOOGLE_TILE_LAYER_KEYS.has(key) || enableGoogleMaps,
              )
              .map((key) => (
                <option key={key} value={key}>
                  {MAP_TILE_LAYERS[key].label}
                </option>
              ))}
          </select>
          <button
              type="button"
              className="split-map-fullscreen-btn"
              onClick={toggleExpanded}
              title={expanded ? "Exit full screen" : "Full screen"}
              aria-label={
                expanded ? "Exit full screen map" : "View map full screen"
              }
            >
              {expanded ? (
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="currentColor"
                >
                  <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="currentColor"
                >
                  <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
                </svg>
              )}
            </button>
          <button
            type="button"
            className="split-map-reset-btn"
            onClick={() =>
              mapRef.current?.fitBounds(bounds, fitOptions())
            }
            title="Reset view"
            aria-label="Reset map view"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
              <path d="M15 3l2.3 2.3-2.89 2.87 1.42 1.42L18.7 6.7 21 9V3h-6zM3 9l2.3-2.3 2.87 2.89 1.42-1.42L6.7 5.3 9 3H3v6zm6 12l-2.3-2.3 2.89-2.87-1.42-1.42L5.3 17.3 3 15v6h6zm12-6l-2.3 2.3-2.87-2.89-1.42 1.42 2.89 2.87L15 21h6v-6z" />
            </svg>
          </button>
          {/* Distance markers toggle */}
          <button
            type="button"
            className="split-map-markers-btn"
            onClick={() => setShowMarkers((v) => !v)}
            title={
              showMarkers ? "Hide distance markers" : "Show distance markers"
            }
            aria-label={
              showMarkers ? "Hide distance markers" : "Show distance markers"
            }
            style={{ opacity: showMarkers ? 1 : 0.5 }}
          >
            <i className="fa-solid fa-map-location-dot" />
          </button>
          {/* Zoom to split endpoint */}
          <button
            type="button"
            className="split-map-reset-btn"
            onClick={() => mapRef.current?.setView([endLat, endLon], 16)}
            title="Zoom to split endpoint"
            aria-label="Zoom to split endpoint"
          >
            <i className="fa-solid fa-flag-checkered" />
          </button>
          {/* Zoom to rest stop */}
          {restStopCoords && (
            <button
              type="button"
              className="split-map-reset-btn"
              onClick={() =>
                mapRef.current?.setView(
                  [restStopCoords.lat, restStopCoords.lon],
                  17,
                )
              }
              title="Zoom to rest stop"
              aria-label="Zoom to rest stop"
              style={{ color: "#a855f7" }}
            >
              <i className="fa-solid fa-magnifying-glass-location" />
            </button>
          )}
          {/* Zoom to intermediate rest stop */}
          {intermediateStopCoords && (
            <button
              type="button"
              className="split-map-reset-btn"
              onClick={() =>
                mapRef.current?.setView(
                  [intermediateStopCoords.lat, intermediateStopCoords.lon],
                  17,
                )
              }
              title="Zoom to intermediate rest stop"
              aria-label="Zoom to intermediate rest stop"
              style={{ color: "#f59e0b" }}
            >
              <i className="fa-solid fa-magnifying-glass-location" />
            </button>
          )}
          {/* Wind overlay toggle button */}
          {splitHourlyWeather && splitHourlyWeather.length > 0 && (
            <button
              type="button"
              className="split-map-wind-btn"
              onClick={() => setShowWindOverlay((v) => !v)}
              title={
                showWindOverlay ? "Hide wind overlay" : "Show wind overlay"
              }
              aria-label={
                showWindOverlay ? "Hide wind overlay" : "Show wind overlay"
              }
              style={{ opacity: showWindOverlay ? 1 : 0.5 }}
            >
              <i className="fa-solid fa-wind" />
            </button>
          )}
          {/* Stop list toggle */}
          {showNearby && amenities !== null && (
            <button
              type="button"
              className={`split-map-list-toggle${listShown ? " split-map-list-toggle--active" : ""}`}
              onClick={() => {
                if (externalList) {
                  onShowList?.();
                  return;
                }
                listAutoOpenedRef.current = false;
                setShowList((v) => !v);
              }}
              title={
                externalList
                  ? "Show stop list"
                  : showList
                    ? "Hide stop list"
                    : "Show stop list"
              }
            >
              <i className="fa-solid fa-list" aria-hidden="true" />
            </button>
          )}
        </div>
        {/* Right-side stack: Searching indicator */}
        <div className="split-map-right-stack">
          {searchLoading && (
            <span className="split-map-searching-indicator">Searching…</span>
          )}
        </div>
      </div>
      {/* end canvas */}
      {placement === "side" && listShown && listPanel}
      {placement === "sheet" && listPanel && (
        <ResultsSheet
          open={showList}
          count={amenities?.length ?? 0}
          summary={lastSummary}
          onOpen={() => {
            listAutoOpenedRef.current = false;
            setShowList(true);
          }}
          onEditSearch={editSearchFromSheet}
          card={
            card.stop && (
              <PlaceCard
                a={card.stop}
                index={card.index}
                total={shownAmenities?.length ?? 0}
                unitSystem={unitSystem}
                targets={stopTargets}
                onPick={cardPick}
                onBack={card.close}
                onStep={card.step}
                moveEnd={moveEndFor(card.stop)}
                eta={etaOf(card.stop)}
              />
            )
          }
        >
          {listPanel}
        </ResultsSheet>
      )}
      </div>

      {surfaceRoad && (
        <SurfaceRoadPanel
          stats={surfaceRoad}
          startKm={startKm}
          endKm={endKm}
          unitSystem={unitSystem}
          mode={routeMode}
          onModeChange={setRouteColour}
          light={light}
        />
      )}

      {/* Search error — shown when a search fails */}
      {searchError && (
        <div className="split-map-search-error">
          {searchError === "NO_TYPES" ? (
            <>
              No stop types selected.{" "}
              <button
                type="button"
                className="split-map-configure-link"
                onClick={() => {
                  setSearchError(null);
                  setBarExpanded(true);
                  setBarPanel("types");
                }}
              >
                Choose stop types.
              </button>
            </>
          ) : (
            searchError
          )}
          <button
            type="button"
            className="split-map-search-error-close"
            onClick={() => setSearchError(null)}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {placement === "below" && listShown && listPanel}
      {externalList && listShown && listHost && createPortal(listPanel, listHost)}
      {picker.question && (
        <StopConfirmDialog
          question={picker.question}
          onUseAnyway={picker.useAnyway}
          onCancel={picker.cancelConfirm}
        />
      )}
      {stopHereConfirm && (
        <StopConfirmDialog
          question={stopHereConfirm}
          onUseAnyway={() => {
            const a = stopHereConfirm.stop;
            setStopHereConfirm(null);
            stopHere(a);
          }}
          onCancel={() => setStopHereConfirm(null)}
        />
      )}
    </div>
  );
}
