import {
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
  Popup,
  Circle,
  useMap,
  AttributionControl,
} from "react-leaflet";
import { divIcon, latLng } from "leaflet";
import type {
  FitBoundsOptions,
  LatLngBoundsExpression,
  LatLngExpression,
} from "leaflet";
import type { Map as LeafletMap } from "leaflet";
import type { GpxTrackPoint, RestStopForm, UnitSystem } from "../types";
import { interpolateLatLon, sliceTrackPoints } from "../calculator/gpxParser";
import {
  decimateTrack,
  fmtDist,
  MapVisibilityInvalidator,
  makeRestStopIcon,
  safeInvalidateMap,
  ScrollWheelActivator,
  useRestStopGeocode,
} from "../calculator/mapUtils";
import {
  MAP_TILE_LAYERS,
  MapTileLayerKey,
  GOOGLE_TILE_LAYER_KEYS,
} from "../calculator/mapTileLayers";
import { getGoogleTileUrlTemplate } from "../calculator/googleTileSession";
import {
  AMENITY_FA_ICONS,
  AMENITY_LABELS,
  AMENITY_COLORS,
  queryNearbyAmenities,
  fromApiResult,
  sortByHoursThenDistance,
  stopTypeHasHours,
  unavailableNotice,
} from "../calculator/nearbyStops";
import { reverseGeocode } from "../calculator/geocode";
import type { NearbyAmenity, WeekHours } from "../calculator/nearbyStops";
import NearbySearchBar from "./NearbySearchBar";
import {
  asStored,
  type SearchWhat,
  useSearchBarLayout,
  useStopSearchCriteria,
} from "./useStopSearchBar";
import { searchKey, type RecentStopSearch } from "../calculator/recentStopSearches";
import {
  describeSearch,
  fmtCourseDist,
  type StopSearchAnchorKind,
  type StopSearchAnchorOption,
} from "../calculator/stopSearchSummary";
import { ResultCredits } from "./ResultCredits";
import { useAppSettings } from "../AppSettingsContext";
import { searchPlacesText } from "../api";

// ── Helpers ──────────────────────────────────────────────────────────────────

const DAY_ABBR = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function fmtTimeCompact(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  const suffix = h < 12 ? "a" : "p";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return m === 0
    ? `${h12}${suffix}`
    : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

function googleMapsSearchUrl(
  name: string,
  lat: number,
  lon: number,
  placeId?: string | null,
): string {
  if (placeId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${placeId}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lon}`)}`;
}

function dayEntryKey(e: WeekHours[0]): string {
  return `${e.mode}|${e.opens}|${e.closes}`;
}

/** Returns a compact human-readable hours summary, e.g. "24/7", "Mon-Fri: 8a-9p · Sat-Sun: 9a-6p" */
function formatHoursCompact(hours: WeekHours | null): string {
  if (!hours) return "";
  if (hours.every((h) => h.mode === "24h")) return "24/7";
  if (hours.every((h) => h.mode === "closed")) return "Closed all week";

  const groups: { label: string; entry: WeekHours[0] }[] = [];
  let start = 0;
  for (let i = 1; i <= 7; i++) {
    if (i === 7 || dayEntryKey(hours[i]) !== dayEntryKey(hours[start])) {
      const entry = hours[start];
      const label =
        start === i - 1
          ? DAY_ABBR[start]
          : `${DAY_ABBR[start]}-${DAY_ABBR[i - 1]}`;
      groups.push({ label, entry });
      start = i;
    }
  }
  return groups
    .map((g) => {
      if (g.entry.mode === "24h") return `${g.label}: 24h`;
      if (g.entry.mode === "closed") return `${g.label}: Closed`;
      return `${g.label}: ${fmtTimeCompact(g.entry.opens)}-${fmtTimeCompact(g.entry.closes)}`;
    })
    .join(" · ");
}

function makeAmenityIcon(amenity: string, hasHours: boolean, is24h = false) {
  const faIcon = AMENITY_FA_ICONS[amenity] ?? "fa-location-dot";
  const color = AMENITY_COLORS[amenity] ?? "#94a3b8";
  const cls = is24h
    ? "split-amenity-pin split-amenity-pin--24h"
    : `split-amenity-pin${hasHours ? "" : " split-amenity-pin--no-hours"}`;
  const style = is24h
    ? `background:linear-gradient(135deg,${color} 50%,#4ade80 50%);color:#fff;border-color:rgba(255,255,255,0.3)`
    : `color:${color}`;
  return divIcon({
    html: `<div class="${cls}" style="${style}"><i class="fa-solid ${faIcon}"></i></div>`,
    className: "",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -13],
  });
}

/**
 * A stop type's Font Awesome icon, as on the split maps; places of no known
 * stop type (common in text search) get a map pin.
 */
function AmenityFaIcon({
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

/** Compact hours grid for the map popup */
function PopupHoursGrid({ hours }: { hours: WeekHours }) {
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
        {hours.map((entry, idx) => (
          <tr
            key={idx}
            className={`popup-hours-row popup-hours-row--${entry.mode}`}
          >
            <td className="popup-hours-day">{DAY_ABBR[idx]}</td>
            <td className="popup-hours-time">
              {entry.mode === "24h"
                ? "24h"
                : entry.mode === "closed"
                  ? "Closed"
                  : `${fmtTimeCompact(entry.opens)}-${fmtTimeCompact(entry.closes)}`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function formatDistFromKm(km: number, unitSystem: UnitSystem): string {
  if (unitSystem === "imperial") {
    return `${(km / 1.60934).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} mi`;
  }
  return `${km.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
}

function isFiniteCoord(v: number): boolean {
  return Number.isFinite(v);
}

function isValidLatLon(lat: number, lon: number): boolean {
  return (
    isFiniteCoord(lat) &&
    isFiniteCoord(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function sanitizePoint(
  point: { lat: number; lon: number } | null,
): { lat: number; lon: number } | null {
  if (!point) return null;
  if (!isValidLatLon(point.lat, point.lon)) return null;
  return point;
}

function FitBoundsOnMount({
  bounds,
  options,
}: {
  bounds: LatLngBoundsExpression;
  /** Padding that keeps the route clear of the search bar. */
  options: () => FitBoundsOptions;
}) {
  const map = useMap();
  const hasFitRef = useRef(false);
  useEffect(() => {
    if (hasFitRef.current) return;
    let cancelled = false;
    let rafId: number | null = null;

    const tryFit = () => {
      if (cancelled || hasFitRef.current) return;
      const container = map.getContainer();
      const rect = container.getBoundingClientRect();
      if (
        container.offsetParent === null ||
        rect.width <= 1 ||
        rect.height <= 1
      ) {
        rafId = requestAnimationFrame(tryFit);
        return;
      }
      try {
        map.fitBounds(bounds, options());
        hasFitRef.current = true;
      } catch {
        // Hidden or not-ready maps can transiently throw; retry next frame.
        rafId = requestAnimationFrame(tryFit);
      }
    };

    tryFit();
    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [map, bounds]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Where the transit map searches: the transit end unless the rider picks. */
type TransitAnchor = "end" | "start" | "rest";

// ── Props ─────────────────────────────────────────────────────────────────────

interface TransitSegmentMapProps {
  gpxTrack: GpxTrackPoint[];
  startKm: number;
  endKm: number;
  unitSystem: UnitSystem;
  segmentColor: string;
  restStop?: RestStopForm | null;
  onSelectStop?: (patch: Partial<RestStopForm>) => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function TransitSegmentMap({
  gpxTrack,
  startKm,
  endKm,
  unitSystem,
  segmentColor,
  restStop,
  onSelectStop,
}: TransitSegmentMapProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);

  const invalidateVisibleMap = useCallback(() => {
    safeInvalidateMap(mapRef.current);
  }, []);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [resolvedGoogleUrl, setResolvedGoogleUrl] = useState<string | null>(
    null,
  );

  // ── Nearby search state ────────────────────────────────────────────────────
  const {
    enableServerFunctions,
    enableGoogleMaps,
    enableGooglePlaces,
    user,
    userSettings,
  } = useAppSettings();
  const [mapStyle, setMapStyle] = useState<MapTileLayerKey>(() => {
    const def = userSettings.defaultMapStyle ?? "osm";
    return GOOGLE_TILE_LAYER_KEYS.has(def) && !enableGoogleMaps ? "osm" : def;
  });
  const [amenities, setAmenities] = useState<NearbyAmenity[] | null>(null);
  const [showNearby, setShowNearby] = useState(false);
  const [showList, setShowList] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  // The search criteria are shared with the split maps; where this map
  // searches is its own.
  const {
    radiusM,
    selectedTypes,
    textQuery,
    mode: searchMode,
    currentWhat,
    remember: rememberSearch,
    applySearch,
    barProps,
  } = useStopSearchCriteria({ onSyncError: setSearchError });
  const {
    barExpanded,
    setBarExpanded,
    barPanel,
    setBarPanel,
    previewRadiusM,
    setPreviewRadiusM,
    narrowMap,
    fitOptions,
    circleFitPadding,
  } = useSearchBarLayout(canvasRef);
  const [anchor, setAnchor] = useState<TransitAnchor>("end");
  // Describes the search behind the listed results.
  const [lastSummary, setLastSummary] = useState("");
  // What the last search looked for, where; running it again while its
  // results are on screen (or loading) only shows them again. Cleared when
  // a search fails, so a retry always asks again.
  const lastRunRef = useRef<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const [confirmStop, setConfirmStop] = useState<NearbyAmenity | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const [usedStopId, setUsedStopId] = useState<number | null>(null);
  const usedStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Abort in-flight requests on unmount
  useEffect(
    () => () => {
      searchAbortRef.current?.abort();
      if (usedStopTimerRef.current !== null)
        clearTimeout(usedStopTimerRef.current);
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

  // ── Route geometry ─────────────────────────────────────────────────────────
  const safeStartKm = isFiniteCoord(startKm) ? startKm : null;
  const safeEndKm = isFiniteCoord(endKm) ? endKm : null;
  const minKm =
    safeStartKm != null && safeEndKm != null
      ? Math.min(safeStartKm, safeEndKm)
      : null;
  const maxKm =
    safeStartKm != null && safeEndKm != null
      ? Math.max(safeStartKm, safeEndKm)
      : null;

  const polyline = useMemo(() => {
    if (minKm == null || maxKm == null) return [] as [number, number][];
    const slice = sliceTrackPoints(gpxTrack, minKm, maxKm);
    return decimateTrack(slice).filter((p) => isValidLatLon(p[0], p[1]));
  }, [gpxTrack, minKm, maxKm]);

  const startPoint = useMemo(() => {
    const fromTrack =
      safeStartKm != null ? interpolateLatLon(gpxTrack, safeStartKm) : null;
    const fallback =
      polyline.length > 0 ? { lat: polyline[0][0], lon: polyline[0][1] } : null;
    return sanitizePoint(fromTrack ?? fallback);
  }, [gpxTrack, safeStartKm, polyline]);
  const endPoint = useMemo(() => {
    const fromTrack =
      safeEndKm != null ? interpolateLatLon(gpxTrack, safeEndKm) : null;
    const fallback =
      polyline.length > 0
        ? {
            lat: polyline[polyline.length - 1][0],
            lon: polyline[polyline.length - 1][1],
          }
        : null;
    return sanitizePoint(fromTrack ?? fallback);
  }, [gpxTrack, safeEndKm, polyline]);

  const endLat = endPoint?.lat ?? 0;
  const endLon = endPoint?.lon ?? 0;

  // Clear cached search results when the endpoint moves
  const isFirstEndpointRender = useRef(true);
  useEffect(() => {
    if (isFirstEndpointRender.current) {
      isFirstEndpointRender.current = false;
      return;
    }
    setAmenities(null);
    setShowNearby(false);
    setSearchError(null);
    searchAbortRef.current?.abort();
    lastRunRef.current = null;
  }, [endKm]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Rest stop ──────────────────────────────────────────────────────────────
  const restStopIcon = useMemo(() => makeRestStopIcon(), []);

  const restStopCoords = useMemo(() => {
    if (
      restStop?.enabled &&
      restStop?.lat != null &&
      restStop?.lon != null &&
      isValidLatLon(restStop.lat, restStop.lon)
    ) {
      return { lat: restStop.lat, lon: restStop.lon };
    }
    return null;
  }, [restStop?.enabled, restStop?.lat, restStop?.lon]);

  // Forward-geocode the rest stop address when coords are not yet set
  useRestStopGeocode(restStop, onSelectStop);

  // ── Map bounds ─────────────────────────────────────────────────────────────
  const bounds = useMemo<LatLngBoundsExpression | null>(() => {
    if (!startPoint || !endPoint) return null;

    const lats = [startPoint.lat, endPoint.lat, ...polyline.map((p) => p[0])];
    const lons = [startPoint.lon, endPoint.lon, ...polyline.map((p) => p[1])];

    if (restStopCoords) {
      lats.push(restStopCoords.lat);
      lons.push(restStopCoords.lon);
    }

    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);

    if (
      !isFiniteCoord(minLat) ||
      !isFiniteCoord(maxLat) ||
      !isFiniteCoord(minLon) ||
      !isFiniteCoord(maxLon)
    ) {
      return null;
    }

    const latPad = Math.max((maxLat - minLat) * 0.08, 0.0015);
    const lonPad = Math.max((maxLon - minLon) * 0.08, 0.0015);

    return [
      [minLat - latPad, minLon - lonPad],
      [maxLat + latPad, maxLon + lonPad],
    ];
  }, [startPoint, endPoint, polyline, restStopCoords]);

  const safeAmenities = useMemo(
    () => amenities?.filter((a) => isValidLatLon(a.lat, a.lon)) ?? null,
    [amenities],
  );

  // ── Fullscreen ─────────────────────────────────────────────────────────────
  async function toggleFullscreen() {
    const host = canvasRef.current;
    if (!host || !document.fullscreenEnabled) return;
    if (!document.fullscreenElement) {
      await host.requestFullscreen();
      setIsFullscreen(true);
      setTimeout(invalidateVisibleMap, 0);
    } else {
      await document.exitFullscreen();
      setIsFullscreen(false);
      setTimeout(invalidateVisibleMap, 0);
    }
  }

  useEffect(() => {
    const onFsChange = () => {
      const host = canvasRef.current;
      const active = !!host && document.fullscreenElement === host;
      setIsFullscreen(active);
      setTimeout(invalidateVisibleMap, 0);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [invalidateVisibleMap]);

  // ── Nearby search handlers ─────────────────────────────────────────────────
  const anchorPoint =
    anchor === "start" && startPoint
      ? { ...startPoint, label: "transit start" }
      : anchor === "rest" && restStopCoords
        ? { ...restStopCoords, label: "rest stop" }
        : { lat: endLat, lon: endLon, label: "transit end" };
  const anchorOptions: StopSearchAnchorOption[] = [
    {
      kind: "end",
      label: "Transit end",
      detail: fmtCourseDist(safeEndKm ?? 0, unitSystem),
      available: true,
    },
    {
      kind: "start",
      label: "Transit start",
      detail: fmtCourseDist(safeStartKm ?? 0, unitSystem),
      available: true,
    },
    {
      kind: "rest",
      label: "Rest stop",
      detail: restStopCoords ? restStop?.name || "set" : "not set",
      available: !!restStopCoords,
    },
  ];
  const changeAnchor = (kind: StopSearchAnchorKind) => {
    if (kind === "end" || kind === "start" || kind === "rest") setAnchor(kind);
  };

  /** Runs one search: by text through Google, or by stop types. */
  const fetchStops = useCallback(
    async (lat: number, lon: number, radius: number, what: SearchWhat) => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearchLoading(true);
      setSearchError(null);
      try {
        let results: NearbyAmenity[];
        if (what.mode === "text") {
          const raw = await searchPlacesText(
            what.text.trim(),
            lat,
            lon,
            radius,
            ctrl.signal,
          );
          if (ctrl.signal.aborted) return;
          results = raw
            .map(fromApiResult)
            .sort((a, b) => a.distanceM - b.distanceM);
        } else {
          const found = await queryNearbyAmenities(
            lat,
            lon,
            radius,
            enableServerFunctions,
            enableGooglePlaces,
            user,
            ctrl.signal,
            [...what.types],
          );
          if (ctrl.signal.aborted) return;
          results = sortByHoursThenDistance(found.results);
          setSearchError(unavailableNotice(found.unavailable));
        }
        setAmenities(results);
        setShowNearby(true);
        setShowList(true);
      } catch (err: unknown) {
        if ((err as { name?: string }).name === "AbortError") return;
        lastRunRef.current = null;
        const msg = (err as { message?: string }).message ?? "";
        if (what.mode === "text") {
          setSearchError(
            "Text search failed. Check your connection and try again.",
          );
        } else if (msg.startsWith("OVERPASS_OOM:")) {
          setSearchError(
            "Search exceeded available memory — try a smaller radius or fewer stop types.",
          );
        } else {
          setSearchError("Search failed. Check your connection and try again.");
        }
      } finally {
        if (!ctrl.signal.aborted) setSearchLoading(false);
      }
    },
    [enableServerFunctions, enableGooglePlaces, user],
  );

  /** Runs a search from the bar around the search point. */
  const runSearch = (what: SearchWhat = currentWhat()) => {
    setBarPanel(null);
    setPreviewRadiusM(null);
    if (what.mode === "text" && !what.text.trim()) {
      setBarExpanded(true);
      return;
    }
    if (what.mode === "types" && what.types.size === 0) {
      setBarExpanded(true);
      setBarPanel("types");
      return;
    }
    const point = anchorPoint;
    // Fit the search circle in view, clear of the search bar.
    mapRef.current?.fitBounds(
      latLng(point.lat, point.lon).toBounds(radiusM * 2),
      { animate: false, ...circleFitPadding() },
    );
    if (narrowMap) setBarExpanded(false);
    const key = `${point.lat.toFixed(6)},${point.lon.toFixed(6)}:${radiusM}:${searchKey(asStored(what))}`;
    if (key === lastRunRef.current) {
      if (searchLoading) return;
      if (amenities !== null) {
        setShowNearby(true);
        setShowList(true);
        return;
      }
    }
    lastRunRef.current = key;
    setLastSummary(
      describeSearch(
        { ...what, radiusM, where: "around", anchorLabel: point.label },
        unitSystem,
      ),
    );
    rememberSearch(what);
    fetchStops(point.lat, point.lon, radiusM, what);
  };

  /** A recent or saved search chip: make it the bar's criteria and run it. */
  const runRecent = (r: RecentStopSearch) => runSearch(applySearch(r));

  function handleSelect(a: NearbyAmenity) {
    if (a.hours == null && stopTypeHasHours(a.amenity)) {
      setConfirmStop(a);
      setTimeout(() => confirmDialogRef.current?.showModal(), 0);
      return;
    }
    doSelect(a);
  }

  function doSelect(a: NearbyAmenity) {
    if (!isValidLatLon(a.lat, a.lon)) return;
    mapRef.current?.flyTo([a.lat, a.lon], 14, { animate: false });
    const patch: Partial<RestStopForm> = {
      enabled: true,
      name: a.name,
      lat: a.lat,
      lon: a.lon,
      googlePlaceId: a.placeId ?? undefined,
      ...(a.placeId
        ? {
            alt: `https://www.google.com/maps/search/?api=1&query=bp&query_place_id=${a.placeId}`,
          }
        : {}),
    };
    if (a.hours) {
      patch.sameHoursEveryDay = false;
      patch.perDay = a.hours;
    } else {
      // No hours data: water, toilets and lodging are taken as open all
      // day; anything else defaults to "same daily hours" and "closed".
      patch.sameHoursEveryDay = true;
      patch.allDays = stopTypeHasHours(a.amenity)
        ? { mode: "closed", opens: "06:00", closes: "22:00" }
        : { mode: "24h", opens: "00:00", closes: "00:00" };
    }
    if (a.streetLine && (a.hasLocality || a.placeId)) {
      onSelectStop?.({ ...patch, address: a.address });
      return;
    }
    if (a.streetLine) {
      reverseGeocode(a.lat, a.lon).then((cityState) => {
        const address = cityState
          ? `${a.streetLine}, ${cityState}`
          : a.streetLine;
        onSelectStop?.({ ...patch, address });
      });
      return;
    }
    onSelectStop?.({
      ...patch,
      address: a.address || `${a.lat.toFixed(6)}, ${a.lon.toFixed(6)}`,
    });
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  if (!startPoint || !endPoint || !bounds) {
    return <div className="map-loading">Transit map unavailable</div>;
  }

  const interactive = !!onSelectStop;

  const activeTileUrl = GOOGLE_TILE_LAYER_KEYS.has(mapStyle)
    ? resolvedGoogleUrl
    : MAP_TILE_LAYERS[mapStyle].url;

  return (
    <div className="transit-segment-map">
      <div className="transit-segment-map-canvas" ref={canvasRef}>
        <MapContainer
          ref={mapRef}
          bounds={bounds}
          boundsOptions={{ padding: [24, 24] }}
          attributionControl={false}
          style={{ height: "100%", width: "100%" }}
        >
          <AttributionControl position="bottomleft" />
          <FitBoundsOnMount bounds={bounds} options={fitOptions} />
          <MapVisibilityInvalidator />
          <ScrollWheelActivator />
          {activeTileUrl != null && (
            <TileLayer
              key={mapStyle}
              url={activeTileUrl}
              attribution={MAP_TILE_LAYERS[mapStyle].attribution}
              maxZoom={MAP_TILE_LAYERS[mapStyle].maxZoom}
            />
          )}

          {/* Dashed transit route */}
          {polyline.length >= 2 && (
            <Polyline
              positions={polyline as LatLngExpression[]}
              pathOptions={{
                color: segmentColor,
                weight: 4,
                opacity: 0.9,
                dashArray: "12 12",
              }}
            />
          )}

          {/* Transit start marker */}
          <CircleMarker
            center={[startPoint.lat, startPoint.lon]}
            radius={8}
            pathOptions={{
              color: segmentColor,
              weight: 2,
              fillColor: "#ffffff",
              fillOpacity: 1,
            }}
          >
            <Popup>
              <strong>Transit start</strong>
              <br />
              {formatDistFromKm(safeStartKm ?? 0, unitSystem)}
              <br />
              <div className="split-map-popup-links">
                <a
                  href={googleMapsSearchUrl(
                    "Transit start",
                    startPoint.lat,
                    startPoint.lon,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google Maps ↗
                </a>
              </div>
            </Popup>
          </CircleMarker>

          {/* Transit end marker */}
          <CircleMarker
            center={[endPoint.lat, endPoint.lon]}
            radius={8}
            pathOptions={{
              color: "#ffffff",
              weight: 2,
              fillColor: segmentColor,
              fillOpacity: 1,
            }}
          >
            <Popup>
              <strong>Transit end</strong>
              <br />
              {formatDistFromKm(safeEndKm ?? 0, unitSystem)}
              <br />
              <div className="split-map-popup-links">
                <a
                  href={googleMapsSearchUrl("Transit end", endLat, endLon)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google Maps ↗
                </a>
              </div>
            </Popup>
          </CircleMarker>

          {/* Rest stop marker */}
          {restStop?.enabled && restStopCoords && (
            <Marker
              position={[restStopCoords.lat, restStopCoords.lon]}
              icon={restStopIcon}
            >
              <Popup>
                <strong>Rest Stop</strong>
                <br />
                {restStop?.name || restStop?.address}
                <br />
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
              </Popup>
            </Marker>
          )}

          {/* Search area: the radius around the search point (dotted for
              text search, where it is only a preference), and the radius
              option under the pointer */}
          {interactive && (barExpanded || (showNearby && amenities !== null)) && (
            <Circle
              center={[anchorPoint.lat, anchorPoint.lon]}
              radius={radiusM}
              pathOptions={{
                color: "#7fb2f5",
                weight: 1.5,
                opacity: 0.75,
                fillOpacity: 0.04,
                dashArray: searchMode === "text" ? "2 6" : undefined,
                interactive: false,
              }}
            />
          )}
          {interactive && previewRadiusM != null && (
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

          {/* Nearby amenity pins */}
          {showNearby &&
            safeAmenities?.map((a) => (
              <Marker
                key={a.id}
                position={[a.lat, a.lon]}
                icon={makeAmenityIcon(
                  a.amenity,
                  a.hours != null || !stopTypeHasHours(a.amenity),
                  a.hours?.every((d) => d.mode === "24h") ?? false,
                )}
              >
                <Popup>
                  <div className="split-map-popup">
                    <div className="split-map-popup-title">
                      <AmenityFaIcon
                        amenity={a.amenity}
                        className="split-map-popup-type-icon"
                      />
                      {a.placeId ? (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=bp&query_place_id=${a.placeId}`}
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
                    <div className="split-map-popup-type-badge">
                      {AMENITY_LABELS[a.amenity] ?? (a.amenity || "Place")}
                    </div>
                    <div className="split-map-popup-meta">
                      <i
                        className="fa-solid fa-location-dot split-map-popup-row-icon"
                        aria-hidden="true"
                      />
                      {fmtDist(a.distanceM, unitSystem)} away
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
                    {interactive && (
                      <button
                        type="button"
                        className="split-map-popup-btn"
                        onClick={() => handleSelect(a)}
                      >
                        <i
                          className="fa-solid fa-bookmark"
                          aria-hidden="true"
                        />{" "}
                        Use as rest stop
                      </button>
                    )}
                  </div>
                </Popup>
              </Marker>
            ))}
        </MapContainer>

        {interactive && (
          <NearbySearchBar
            {...barProps}
            unitSystem={unitSystem}
            where="around"
            anchorLabel={anchorPoint.label}
            onWhereChange={() => {}}
            canAlong={false}
            loading={searchLoading}
            expanded={barExpanded}
            onExpandedChange={setBarExpanded}
            panel={barPanel}
            onPanelChange={setBarPanel}
            narrow={narrowMap}
            onSearch={() => runSearch()}
            onRecent={runRecent}
            onPreviewRadius={setPreviewRadiusM}
            anchorOptions={anchorOptions}
            anchorKind={anchor}
            onAnchorChange={changeAnchor}
          />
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
          {/* Fullscreen button */}
          {document.fullscreenEnabled && (
            <button
              type="button"
              className="split-map-fullscreen-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              aria-label={
                isFullscreen ? "Exit fullscreen" : "View map fullscreen"
              }
            >
              {isFullscreen ? (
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
          )}
          {/* Reset view button */}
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
          {/* List toggle — shown only once results are loaded */}
          {showNearby && amenities !== null && (
            <button
              type="button"
              className={`split-map-list-toggle${showList ? " split-map-list-toggle--active" : ""}`}
              onClick={() => setShowList((v) => !v)}
              title={showList ? "Hide stop list" : "Show stop list"}
            >
              <i className="fa-solid fa-list" aria-hidden="true" />
            </button>
          )}
        </div>

      </div>
      {/* end canvas */}

      {/* Search error */}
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

      {/* Amenity list */}
      {showNearby && amenities !== null && showList && (
        <div className="split-map-amenity-list">
          <div className="split-map-amenity-header">
            <div className="split-map-amenity-heading">
              <span className="split-map-amenity-count">
                {safeAmenities?.length ?? 0} stop
                {(safeAmenities?.length ?? 0) !== 1 ? "s" : ""} found
              </span>
              {lastSummary && (
                <span
                  className="split-map-amenity-context"
                  title={lastSummary}
                >
                  {lastSummary}
                </span>
              )}
            </div>
            <div className="split-map-amenity-header-actions">
              <a
                href={(() => {
                  const all = [...Array.from(selectedTypes)];
                  const query =
                    searchMode === "text" && textQuery.trim()
                      ? encodeURIComponent(textQuery.trim())
                      : all.length > 0
                        ? all.map((t) => t.replace(/_/g, "+")).join("+")
                        : "restaurants+gas+stations+supermarkets";
                  return `https://www.google.com/maps/search/${query}/@${anchorPoint.lat},${anchorPoint.lon},14z`;
                })()}
                target="_blank"
                rel="noopener noreferrer"
                className="split-map-amenity-action-btn split-map-amenity-scout-link"
                title="Scout stops in Google Maps"
              >
                <i className="fa-solid fa-map" aria-hidden="true" /> Scout
              </a>
              <button
                type="button"
                className="split-map-amenity-action-btn split-map-amenity-action-btn--close"
                onClick={() => setShowNearby(false)}
                title="Hide results"
              >
                ✕
              </button>
            </div>
          </div>
          {(safeAmenities?.length ?? 0) === 0 ? (
            <div className="split-map-amenity-empty">
              No stops found within {fmtDist(radiusM, unitSystem)}. Try
              adjusting your search radius or stop types.
            </div>
          ) : (
            safeAmenities?.map((a) => (
              <div key={a.id} className="split-map-amenity-row">
                <span className="split-map-amenity-icon">
                  <AmenityFaIcon amenity={a.amenity} />
                </span>
                <div className="split-map-amenity-info">
                  <span className="split-map-amenity-name">{a.name}</span>
                  <span className="split-map-amenity-meta">
                    {AMENITY_LABELS[a.amenity] ?? (a.amenity || "Place")} ·{" "}
                    {fmtDist(a.distanceM, unitSystem)}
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
                      <i
                        className="fa-solid fa-clock-rotate-left"
                        aria-hidden="true"
                      />{" "}
                      Hours unknown
                    </span>
                  )}
                  {a.address && (
                    <span className="split-map-amenity-addr" title={a.address}>
                      {a.address}
                    </span>
                  )}
                </div>
                {interactive && (
                  <button
                    type="button"
                    className={`split-map-amenity-use-btn${usedStopId === a.id ? " split-map-amenity-use-btn--used" : ""}`}
                    onClick={() => {
                      handleSelect(a);
                      if (usedStopTimerRef.current !== null)
                        clearTimeout(usedStopTimerRef.current);
                      setUsedStopId(a.id);
                      usedStopTimerRef.current = setTimeout(
                        () => setUsedStopId(null),
                        1500,
                      );
                    }}
                  >
                    {usedStopId === a.id ? "✓" : "Use"}
                  </button>
                )}
              </div>
            ))
          )}
          {safeAmenities && safeAmenities.length > 0 && (
            <ResultCredits results={safeAmenities} />
          )}
        </div>
      )}

      {/* Confirm no-hours stop */}
      {confirmStop && (
        <dialog
          ref={confirmDialogRef}
          className="legend-modal no-hours-confirm"
          onClose={() => setConfirmStop(null)}
        >
          <div className="legend-header">
            <h2>Hours Unknown</h2>
            <button
              className="legend-close"
              onClick={() => {
                confirmDialogRef.current?.close();
                setConfirmStop(null);
              }}
              aria-label="Close"
            >
              ✕
            </button>
          </div>
          <div className="legend-body no-hours-confirm__body">
            <p>
              <strong>{confirmStop.name}</strong> has no listed hours in
              OpenStreetMap. Visit its Google Maps page to look up hours, then
              enter them manually after adding the stop.
            </p>
            <a
              href={googleMapsSearchUrl(
                confirmStop.name,
                confirmStop.lat,
                confirmStop.lon,
                confirmStop.placeId,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="no-hours-confirm__maps-link"
            >
              <i className="fa-solid fa-map" aria-hidden="true" /> Open Google
              Maps to look up hours
            </a>
          </div>
          <div className="legend-footer">
            <button
              type="button"
              className="action-btn action-btn-export"
              onClick={() => {
                const stop = confirmStop;
                confirmDialogRef.current?.close();
                setConfirmStop(null);
                doSelect(stop);
              }}
            >
              Use Anyway
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
