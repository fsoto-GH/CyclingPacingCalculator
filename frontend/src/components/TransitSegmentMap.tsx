import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useExpandedMap, usePhoneScreen } from "./useExpandedMap";
import { usePlaceCard } from "./usePlaceCard";
import { useResultFocus } from "./useResultFocus";
import { useDistanceFilter } from "./useDistanceFilter";
import { useMoreResults } from "./useMoreResults";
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
import { latLng } from "leaflet";
import type {
  FitBoundsOptions,
  LatLngBoundsExpression,
  LatLngExpression,
} from "leaflet";
import type { Map as LeafletMap } from "leaflet";
import type { GpxTrackPoint, RestStopForm, UnitSystem } from "../types";
import { interpolateLatLon, sliceTrackPoints } from "../calculator/gpxParser";
import RouteDistanceMarkers from "./RouteDistanceMarkers";
import {
  decimateTrack,
  fmtDist,
  MapVisibilityInvalidator,
  makeRestStopIcon,
  ScrollWheelActivator,
} from "../calculator/mapUtils";
import {
  MAP_TILE_LAYERS,
  MapTileLayerKey,
  GOOGLE_TILE_LAYER_KEYS,
  tileZoomProps,
} from "../calculator/mapTileLayers";
import { useMapStyle } from "./useMapStyle";
import { getGoogleTileUrlTemplate } from "../calculator/googleTileSession";
import {
  resultEta,
  type ResultEta,
  type ResultEtaContext,
} from "../calculator/resultEta";
import { sortResults, type ResultSort } from "../calculator/resultSort";
import {
  queryNearbyAmenities,
  fromApiResult,
  sortByHoursThenDistance,
  unavailableNotice,
} from "../calculator/nearbyStops";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import NearbySearchBar from "./NearbySearchBar";
import {
  asStored,
  type SearchWhat,
  useSearchBarLayout,
  useStopSearchCriteria,
} from "./useStopSearchBar";
import {
  searchKey,
  type RecentStopSearch,
} from "../calculator/recentStopSearches";
import {
  describeSearch,
  fmtCourseDist,
  type StopSearchAnchorKind,
  type StopSearchAnchorOption,
} from "../calculator/stopSearchSummary";
import { ResultCredits } from "./ResultCredits";
import {
  amenityPin,
  googleMapsSearchUrl,
  scoutMapsUrl,
} from "../calculator/stopResultFormat";
import { useStopPicker, type StopTarget } from "./useStopPicker";
import {
  StopConfirmDialog,
  StopResultPopup,
  StopResultRow,
  ShowMoreResults,
  StopResultsHeader,
  ResultsSheet,
  PlaceCard,
} from "./StopResultViews";
import { useAppSettings } from "../AppSettingsContext";
import { searchPlacesText } from "../api";

// ── Helpers ──────────────────────────────────────────────────────────────────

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
  /** "below" draws the stop list under the map; "external" portals it into
   *  listHost (the form's Results tab) while a host is given. */
  listPlacement?: "below" | "external";
  listHost?: HTMLElement | null;
  /** Result count after each search, or null once results are cleared. */
  onResultsChange?: (count: number | null) => void;
  /** Asks the parent to show its Results tab (external placement). */
  onShowList?: () => void;
  /** The transit's times, to show each result's ETA and open status. */
  etaTimes?: TransitEtaTimes | null;
}

/** When the transit leaves and arrives, from the calculated plan. */
export interface TransitEtaTimes {
  startIso: string;
  endIso: string;
  startTz: string;
  endTz: string;
  marginOpen: number;
  marginClose: number;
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
  listPlacement = "below",
  listHost = null,
  onResultsChange,
  onShowList,
  etaTimes = null,
}: TransitSegmentMapProps) {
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
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);

  const [resolvedGoogleUrl, setResolvedGoogleUrl] = useState<string | null>(
    null,
  );

  // ── Nearby search state ────────────────────────────────────────────────────
  const { enableServerFunctions, enableGoogleMaps, enableGooglePlaces, user } =
    useAppSettings();
  const [mapStyle, setMapStyle] = useMapStyle();
  const [amenities, setAmenities] = useState<NearbyAmenity[] | null>(null);
  // "Show more" for text searches (Google pages of 20).
  const more = useMoreResults(setAmenities);
  const { start: startPages, stop: stopPages } = more;
  const [showNearby, setShowNearby] = useState(false);
  const [showList, setShowList] = useState(false);
  const [showMarkers, setShowMarkers] = useState(true);
  // Expanding brings the list along (it was in the parent's tab, or hidden).
  useEffect(() => {
    if (expanded) setShowList(true);
  }, [expanded]);
  // With an external list, opening it means asking the parent for its tab.
  const listModeRef = useRef({ externalList, onShowList });
  listModeRef.current = { externalList, onShowList };
  const openList = useCallback(() => {
    if (listModeRef.current.externalList) {
      listModeRef.current.onShowList?.();
      return;
    }
    setShowList(true);
  }, []);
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
    barDocked,
    fitOptions,
    circleFitPadding,
  } = useSearchBarLayout(canvasRef);
  const [anchor, setAnchor] = useState<TransitAnchor>("end");
  // Where the shown results were searched: places by the transit start are
  // reached when it leaves; by the end or rest stop, when it arrives.
  const [resultsAnchor, setResultsAnchor] = useState<TransitAnchor>("end");
  // Describes the search behind the listed results.
  const [lastSummary, setLastSummary] = useState("");
  // What the last search looked for, where; running it again while its
  // results are on screen (or loading) only shows them again. Cleared when
  // a search fails, so a retry always asks again.
  const lastRunRef = useRef<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  // Abort in-flight requests on unmount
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
  }, [mapStyle, setMapStyle]);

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

  // Pins on the map, so distance labels can keep clear of them.
  const markerAvoid = useMemo(() => {
    const pins: Array<{ lat: number; lon: number; shape?: "dot" }> = [];
    for (const p of [startPoint, endPoint])
      if (p) pins.push({ ...p, shape: "dot" });
    if (restStopCoords) pins.push(restStopCoords);
    return pins;
  }, [startPoint, endPoint, restStopCoords]);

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

  const validAmenities = useMemo(
    () => amenities?.filter((a) => isValidLatLon(a.lat, a.lon)) ?? null,
    [amenities],
  );
  // The list's "within" limit; the pins and list show what it keeps.
  const distanceFilter = useDistanceFilter(validAmenities, false, unitSystem);
  const etaContext: ResultEtaContext | null = etaTimes
    ? (() => {
        const atStart = resultsAnchor === "start";
        const iso = atStart ? etaTimes.startIso : etaTimes.endIso;
        // One moment, not a stretch of course: the same time for every result.
        return {
          startIso: iso,
          endIso: iso,
          startKm: 0,
          endKm: 0,
          tz: atStart ? etaTimes.startTz : etaTimes.endTz,
          marginOpen: etaTimes.marginOpen,
          marginClose: etaTimes.marginClose,
        };
      })()
    : null;
  const etaOf = (a: NearbyAmenity): ResultEta | null =>
    etaContext ? resultEta(a, etaContext) : null;
  const [sortBy, setSortBy] = useState<ResultSort>("default");
  const activeSort: ResultSort =
    sortBy === "eta" && !etaContext ? "default" : sortBy;
  const safeAmenities = distanceFilter.shown
    ? sortResults(distanceFilter.shown, activeSort, etaOf)
    : distanceFilter.shown;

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
      stopPages();
      try {
        let results: NearbyAmenity[];
        if (what.mode === "text") {
          const query = what.text.trim();
          const page = await searchPlacesText(
            query,
            lat,
            lon,
            radius,
            ctrl.signal,
          );
          if (ctrl.signal.aborted) return;
          results = page.results
            .map(fromApiResult)
            .sort((a, b) => a.distanceM - b.distanceM);
          startPages(
            (token, signal) =>
              searchPlacesText(query, lat, lon, radius, signal, token).then(
                (p) => ({
                  results: p.results.map(fromApiResult),
                  next: p.nextPageToken,
                }),
              ),
            page.nextPageToken,
          );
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
        openList();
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
    [
      enableServerFunctions,
      enableGooglePlaces,
      user,
      openList,
      startPages,
      stopPages,
    ],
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
        openList();
        return;
      }
    }
    lastRunRef.current = key;
    setResultsAnchor(anchor);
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

  // The transit segment has one stop a result can be used as: its rest stop.
  const stopTargets: StopTarget[] = onSelectStop
    ? [
        {
          key: "main",
          label: "Rest",
          popupLabel: "Rest Stop",
          icon: "fa-bookmark",
          select: onSelectStop,
          current: restStop,
          noun: "rest stop",
        },
      ]
    : [];
  const picker = useStopPicker(stopTargets, mapRef);
  // Phone sheet: a tapped pin or row opens its place card in the sheet.
  const card = usePlaceCard(safeAmenities, mapRef, placement === "sheet");
  // Elsewhere a row click opens its pin's popup and the open pin's row is lit.
  const focus = useResultFocus(safeAmenities, mapRef);
  const selectedStop = placement === "sheet" ? card.stop : focus.focused;
  const cardPick = (a: NearbyAmenity, key: StopTarget["key"]) => {
    picker.pick(a, key);
    card.close();
    setShowList(false);
  };

  const resultCount =
    showNearby && amenities !== null ? amenities.length : null;
  const onResultsChangeRef = useRef(onResultsChange);
  onResultsChangeRef.current = onResultsChange;
  // Tell the parent when results land or go away (a new search reports even
  // when the count is unchanged, since amenities is a new array).
  useEffect(() => {
    onResultsChangeRef.current?.(resultCount);
  }, [resultCount, amenities]);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (!startPoint || !endPoint || !bounds) {
    return <div className="map-loading">Transit map unavailable</div>;
  }

  const interactive = !!onSelectStop;
  const listShown =
    showNearby && amenities !== null && (externalList ? !!listHost : showList);

  const activeTileUrl = GOOGLE_TILE_LAYER_KEYS.has(mapStyle)
    ? resolvedGoogleUrl
    : MAP_TILE_LAYERS[mapStyle].url;

  // The sheet takes the search pill's place; its search button lowers the
  // sheet to its strip and opens the bar at the top of the map.
  const editSearchFromSheet = () => {
    setShowList(false);
    setBarExpanded(true);
  };
  const listPanel =
    showNearby && amenities !== null ? (
      <div
        className={`split-map-amenity-list split-map-amenity-list--${placement}`}
      >
        <StopResultsHeader
          count={validAmenities?.length ?? 0}
          filter={distanceFilter}
          sort={{
            value: activeSort,
            set: setSortBy,
            route: false,
            etaAvailable: !!etaContext,
          }}
          unitSystem={unitSystem}
          summary={lastSummary}
          scoutUrl={scoutMapsUrl(
            searchMode === "text" ? textQuery : null,
            selectedTypes,
            anchorPoint.lat,
            anchorPoint.lon,
          )}
          onHide={externalList ? undefined : () => setShowList(false)}
          onClear={() => setShowNearby(false)}
          onEditSearch={placement === "sheet" ? editSearchFromSheet : undefined}
        />
        {(safeAmenities?.length ?? 0) === 0 ? (
          <div className="split-map-amenity-empty">
            No stops found within {fmtDist(radiusM, unitSystem)}. Try adjusting
            your search radius or stop types.
          </div>
        ) : (
          safeAmenities?.map((a) => (
            <StopResultRow
              key={a.id}
              a={a}
              unitSystem={unitSystem}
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
          ))
        )}
        <ShowMoreResults more={more} />
        {safeAmenities && safeAmenities.length > 0 && (
          <ResultCredits results={safeAmenities} />
        )}
      </div>
    ) : null;

  return (
    <div
      ref={rootRef}
      className={`transit-segment-map${expanded ? " map-expanded" : ""}`}
    >
      <div
        className={`split-map-body${placement === "side" && listShown ? " split-map-body--side" : ""}`}
      >
        <div
          className={`transit-segment-map-canvas${interactive && barDocked ? " map-canvas--docked-bar" : ""}`}
          ref={canvasRef}
        >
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
                {...tileZoomProps(mapStyle)}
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

            {/* Distance labels and direction arrows, spaced for the view */}
            {showMarkers && minKm != null && maxKm != null && (
              <RouteDistanceMarkers
                gpxTrack={gpxTrack}
                startKm={minKm}
                endKm={maxKm}
                unitSystem={unitSystem}
                avoid={markerAvoid}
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
            {interactive &&
              (barExpanded || (showNearby && amenities !== null)) && (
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
                  icon={amenityPin(a)}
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
              docked={barDocked}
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
            {/* Reset view button */}
            <button
              type="button"
              className="split-map-reset-btn"
              onClick={() => mapRef.current?.fitBounds(bounds, fitOptions())}
              title="Reset view"
              aria-label="Reset map view"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="currentColor"
              >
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
            {/* List toggle — shown only once results are loaded */}
            {showNearby && amenities !== null && (
              <button
                type="button"
                className={`split-map-list-toggle${listShown ? " split-map-list-toggle--active" : ""}`}
                onClick={() =>
                  externalList ? onShowList?.() : setShowList((v) => !v)
                }
                title={
                  externalList || !showList
                    ? "Show stop list"
                    : "Hide stop list"
                }
              >
                <i className="fa-solid fa-list" aria-hidden="true" />
              </button>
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
            onOpen={() => setShowList(true)}
            onEditSearch={editSearchFromSheet}
            card={
              card.stop && (
                <PlaceCard
                  a={card.stop}
                  index={card.index}
                  total={safeAmenities?.length ?? 0}
                  unitSystem={unitSystem}
                  targets={stopTargets}
                  onPick={cardPick}
                  onBack={card.close}
                  onStep={card.step}
                  eta={etaOf(card.stop)}
                />
              )
            }
          >
            {listPanel}
          </ResultsSheet>
        )}
      </div>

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

      {placement === "below" && listShown && listPanel}
      {externalList &&
        listShown &&
        listHost &&
        createPortal(listPanel, listHost)}

      {picker.question && (
        <StopConfirmDialog
          question={picker.question}
          onUseAnyway={picker.useAnyway}
          onCancel={picker.cancelConfirm}
        />
      )}
    </div>
  );
}
