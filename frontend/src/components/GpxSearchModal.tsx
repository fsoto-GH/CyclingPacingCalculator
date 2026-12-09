import { useEffect, useMemo, useRef, useState } from "react";
import type { GpxTrackPoint, GpxWaypoint, UnitSystem } from "../types";
import {
  getRwgpsToken,
  clearRwgpsAuth,
  startRwgpsOAuth,
  RwgpsError,
  rwgpsRouteUrl,
} from "../rwgpsAuth";
import { TitleWithHelp } from "./HelpLink";

const RWGPS_BASE = "https://ridewithgps.com";
const PAGE_SIZE = 20;

type SearchMode = "route-id" | "collections";

interface RwgpsRouteSummary {
  id: number;
  name: string;
  distance: number; // metres
  elevation_gain?: number | null;
  elevation_loss?: number | null;
  description: string | null;
  locality: string | null;
  administrative_area: string | null;
  track_type?: string | null;
  terrain?: string | null;
}

interface RwgpsCollection {
  id: number;
  name: string | null;
  description: string | null;
  url: string;
  routes_url?: string | null;
  routes?: RwgpsRouteSummary[];
  isPinned?: boolean;
}

interface RwgpsTrackPoint {
  x: number; // lon
  y: number; // lat
  e: number; // elevation m
  d: number; // cumulative dist m
}

interface RwgpsCoursePointRaw {
  x: number;
  y: number;
  n?: string; // instruction text
  t?: string; // type label ("Left", "Food", etc.)
}

interface RwgpsPOIRaw {
  lat: number;
  lng: number;
  name?: string;
  description?: string;
}

interface GpxSearchModalProps {
  open: boolean;
  onClose: () => void;
  unitSystem: UnitSystem;
  initialMode?: SearchMode;
  initialRouteId?: number | null;
  /** Called with track points + route metadata when user selects a route. */
  onSelect: (
    trackPoints: GpxTrackPoint[],
    routeName: string,
    routeId: number,
    pois: GpxWaypoint[],
    coursePoints: GpxWaypoint[],
  ) => void;
}

function fmtDist(m: number, unitSystem: UnitSystem): string {
  if (unitSystem === "imperial") {
    return `${(m / 1609.34).toFixed(1)} mi`;
  }
  return `${(m / 1000).toFixed(1)} km`;
}

function fmtElevPair(
  gainM: number | null | undefined,
  lossM: number | null | undefined,
  unitSystem: UnitSystem,
): string {
  const gain = gainM ?? 0;
  const loss = lossM ?? 0;
  if (unitSystem === "imperial") {
    const gainFt = Math.round(gain * 3.28084);
    const lossFt = Math.round(loss * 3.28084);
    return `+${gainFt.toLocaleString()} ft / -${lossFt.toLocaleString()} ft`;
  }
  return `+${Math.round(gain).toLocaleString()} m / -${Math.round(loss).toLocaleString()} m`;
}

function toAbsoluteUrl(url: string): string {
  try {
    return new URL(url, RWGPS_BASE).toString();
  } catch {
    return url;
  }
}

async function fetchJson(
  token: string,
  url: string,
  routeId?: number,
): Promise<unknown> {
  const resp = await fetch(toAbsoluteUrl(url), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new RwgpsError(resp.status, routeId);
  return await resp.json();
}

async function fetchCollections(token: string): Promise<RwgpsCollection[]> {
  const all: RwgpsCollection[] = [];
  let page = 1;

  while (page <= 25) {
    const data = (await fetchJson(
      token,
      `${RWGPS_BASE}/api/v1/collections.json?page=${page}&page_size=200`,
    )) as {
      collections?: RwgpsCollection[];
      meta?: { pagination?: { next_page_url?: string | null } };
    };

    const batch = data.collections ?? [];
    all.push(...batch);

    const nextPage = data.meta?.pagination?.next_page_url;
    if (!nextPage || batch.length === 0) break;
    page += 1;
  }

  try {
    const pinnedData = (await fetchJson(
      token,
      `${RWGPS_BASE}/api/v1/collections/pinned.json`,
    )) as { collection?: RwgpsCollection };

    if (pinnedData.collection) {
      const pinned = { ...pinnedData.collection, isPinned: true };
      const deduped = all.filter((c) => c.id !== pinned.id);
      return [pinned, ...deduped];
    }
  } catch {
    // Some users may not have a pinned collection. Ignore and proceed.
  }

  return all;
}

async function fetchCollectionRoutes(
  token: string,
  collection: RwgpsCollection,
): Promise<RwgpsRouteSummary[]> {
  if (Array.isArray(collection.routes) && collection.routes.length > 0) {
    return collection.routes;
  }

  const candidateUrls = [collection.routes_url, collection.url].filter(
    (v): v is string => Boolean(v),
  );

  for (const url of candidateUrls) {
    const data = (await fetchJson(token, url)) as {
      collection?: { routes?: RwgpsRouteSummary[] };
      routes?: RwgpsRouteSummary[];
    };
    const routes = data.collection?.routes ?? data.routes ?? [];
    if (routes.length > 0) return routes;
  }

  return [];
}

interface RwgpsRouteDetail extends RwgpsRouteSummary {
  track_points: RwgpsTrackPoint[];
  course_points?: RwgpsCoursePointRaw[];
  points_of_interest?: RwgpsPOIRaw[];
}

async function fetchRouteDetail(
  token: string,
  id: number,
): Promise<RwgpsRouteDetail> {
  const data = (await fetchJson(
    token,
    `${RWGPS_BASE}/api/v1/routes/${id}.json`,
    id,
  )) as { route: RwgpsRouteDetail };
  return data.route;
}

function mapRwgpsWaypoints(detail: RwgpsRouteDetail): {
  pois: GpxWaypoint[];
  coursePoints: GpxWaypoint[];
} {
  const pois: GpxWaypoint[] = (detail.points_of_interest ?? [])
    .filter((p) => p.lat != null && p.lng != null)
    .map((p) => ({
      lat: p.lat,
      lon: p.lng,
      name: p.name?.trim() || "Point of Interest",
      description: p.description?.trim() || undefined,
      symbol: "food" as const,
    }));
  const coursePoints: GpxWaypoint[] = (detail.course_points ?? [])
    .filter((p) => p.x != null && p.y != null)
    .map((p) => ({
      lat: p.y,
      lon: p.x,
      name: (p.n?.trim() || p.t?.trim()) ?? "Course Point",
      description: p.t?.trim() || undefined,
      symbol: "food" as const,
    }));
  return { pois, coursePoints };
}

function routeLoadError(e: unknown, id: number): string | RwgpsError {
  if (e instanceof RwgpsError) return e;
  return e instanceof Error && e.message
    ? e.message
    : `Failed to load route ${id}.`;
}

function RwgpsErrorMessage({ error }: { error: string | RwgpsError }) {
  if (typeof error === "string") {
    return <p className="field-error-msg">{error}</p>;
  }
  const showLink =
    error.routeId != null && (error.status === 403 || error.status === 404);
  return (
    <p className="field-error-msg">
      {error.message}
      {showLink && (
        <>
          {" "}
          Open{" "}
          <a
            href={rwgpsRouteUrl(error.routeId!)}
            target="_blank"
            rel="noopener noreferrer"
          >
            ridewithgps.com/routes/{error.routeId}
          </a>{" "}
          to see what that number points to.
        </>
      )}
    </p>
  );
}

export default function GpxSearchModal({
  open,
  onClose,
  unitSystem,
  initialMode = "collections",
  initialRouteId = null,
  onSelect,
}: GpxSearchModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [mode, setMode] = useState<SearchMode>("collections");
  const [routeIdInput, setRouteIdInput] = useState("");
  const [routeIdPreview, setRouteIdPreview] = useState<RwgpsRouteDetail | null>(
    null,
  );

  const [collections, setCollections] = useState<RwgpsCollection[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<
    number | null
  >(null);
  const [collectionRoutes, setCollectionRoutes] = useState<RwgpsRouteSummary[]>(
    [],
  );
  const [nameFilter, setNameFilter] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  // A string, or an RwgpsError so the message can link to the route.
  const [error, setError] = useState<string | RwgpsError | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [rwgpsToken, setRwgpsToken] = useState<string | null>(() =>
    getRwgpsToken(),
  );
  const [connecting, setConnecting] = useState(false);

  const filteredRoutes = useMemo(() => {
    const q = nameFilter.trim().toLowerCase();
    if (!q) return collectionRoutes;
    return collectionRoutes.filter((r) => r.name.toLowerCase().includes(q));
  }, [collectionRoutes, nameFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredRoutes.length / PAGE_SIZE));
  const pagedRoutes = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredRoutes.slice(start, start + PAGE_SIZE);
  }, [filteredRoutes, page]);

  const selectedCollection = useMemo(
    () => collections.find((c) => c.id === selectedCollectionId) ?? null,
    [collections, selectedCollectionId],
  );

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  // Reset UI state when the modal opens or the caller changes the target route.
  // Does NOT re-fetch — existing collection data is reused.
  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setRouteIdInput(initialRouteId != null ? String(initialRouteId) : "");
    setRouteIdPreview(null);
    setNameFilter("");
    setPage(1);
    setError(null);
  }, [open, initialMode, initialRouteId]);

  // Fetch collections only when the token changes (new connection) or the user
  // explicitly refreshes. Not triggered by opening/closing the modal.
  useEffect(() => {
    if (!rwgpsToken) return;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const c = await fetchCollections(rwgpsToken);
        setCollections(c);
        setSelectedCollectionId((prev) => {
          // Keep existing selection if still valid; otherwise default to first.
          if (prev != null && c.some((col) => col.id === prev)) return prev;
          return c[0]?.id ?? null;
        });
        setCollectionRoutes([]);
      } catch (e: unknown) {
        setError((e as Error).message ?? "Failed to load collections.");
        setCollections([]);
        setSelectedCollectionId(null);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [rwgpsToken, refreshKey]);

  useEffect(() => {
    if (!rwgpsToken || mode !== "route-id" || initialRouteId == null) {
      return;
    }
    if (routeIdInput !== String(initialRouteId)) return;
    if (routeIdPreview?.id === initialRouteId) return;

    setLoadingId(initialRouteId);
    setError(null);
    fetchRouteDetail(rwgpsToken, initialRouteId)
      .then((detail) => {
        setRouteIdPreview(detail);
      })
      .catch((e: unknown) => {
        setRouteIdPreview(null);
        setError(routeLoadError(e, initialRouteId));
      })
      .finally(() => {
        setLoadingId(null);
      });
  }, [rwgpsToken, mode, initialRouteId, routeIdInput, routeIdPreview]);

  useEffect(() => {
    if (!rwgpsToken || !selectedCollection) return;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await fetchCollectionRoutes(rwgpsToken, selectedCollection);
        setCollectionRoutes(r);
      } catch (e: unknown) {
        setError((e as Error).message ?? "Failed to load collection routes.");
        setCollectionRoutes([]);
      } finally {
        setLoading(false);
      }
    };

    setPage(1);
    setNameFilter("");
    load();
  }, [rwgpsToken, selectedCollection, refreshKey]);

  useEffect(() => {
    if (page > pageCount) {
      setPage(pageCount);
    }
  }, [page, pageCount]);

  async function handleConnect() {
    setConnecting(true);
    setError(null);
    try {
      const { token } = await startRwgpsOAuth();
      setRwgpsToken(token);
    } catch (e: unknown) {
      setError((e as Error).message ?? "Authorization failed.");
    } finally {
      setConnecting(false);
    }
  }

  function handleDisconnect() {
    clearRwgpsAuth();
    setRwgpsToken(null);
    setCollections([]);
    setSelectedCollectionId(null);
    setCollectionRoutes([]);
    setRouteIdPreview(null);
    setError(null);
  }

  function handleFilterChange(val: string) {
    setNameFilter(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
    }, 400);
  }

  async function handleSelectRouteId(id: number) {
    if (!rwgpsToken) return;
    setLoadingId(id);
    setError(null);
    try {
      const detail =
        routeIdPreview && routeIdPreview.id === id
          ? routeIdPreview
          : await fetchRouteDetail(rwgpsToken, id);
      const track: GpxTrackPoint[] = detail.track_points.map((p) => ({
        lat: p.y,
        lon: p.x,
        ele: p.e,
        cumDist: p.d / 1000,
      }));
      const { pois, coursePoints } = mapRwgpsWaypoints(detail);
      onSelect(track, detail.name, detail.id, pois, coursePoints);
      onClose();
    } catch (e: unknown) {
      setError(routeLoadError(e, id));
    } finally {
      setLoadingId(null);
    }
  }

  async function handleOpenRouteId() {
    const trimmed = routeIdInput.trim();
    if (!/^\d+$/.test(trimmed)) {
      setError("Route ID must be digits only.");
      return;
    }

    if (!rwgpsToken) return;
    const id = Number(trimmed);
    setLoadingId(id);
    setError(null);
    try {
      const detail = await fetchRouteDetail(rwgpsToken, id);
      setRouteIdPreview(detail);
    } catch (e: unknown) {
      setRouteIdPreview(null);
      setError(routeLoadError(e, id));
    } finally {
      setLoadingId(null);
    }
  }

  function routeMetaLineOne(r: RwgpsRouteSummary): string {
    return `${fmtDist(r.distance, unitSystem)} · ${fmtElevPair(
      r.elevation_gain,
      r.elevation_loss,
      unitSystem,
    )}`;
  }

  function routeMetaLineTwo(r: RwgpsRouteSummary): string {
    return [
      [r.locality, r.administrative_area].filter(Boolean).join(", "),
      r.track_type,
      r.terrain,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  return (
    <dialog ref={dialogRef} className="legend-modal" onClose={onClose}>
      <div className="legend-header">
        <div>
          <TitleWithHelp help="ridewithgps"><h2>Find a route</h2></TitleWithHelp>
          <p className="gpx-subtitle">Ride with GPS</p>
        </div>
        <button className="legend-close" onClick={onClose} aria-label="Close">
          <i className="fas fa-times" />
        </button>
      </div>
      <div className="legend-body">
        <div className="gpx-auth-row">
          {rwgpsToken ? (
            <span className="gpx-auth-status">
              <i className="fas fa-check-circle" /> Connected to RideWithGPS
              &nbsp;&mdash;&nbsp;
              <button
                type="button"
                className="link-btn"
                onClick={handleDisconnect}
              >
                Disconnect
              </button>
              <button
                type="button"
                className="gpx-refresh-btn"
                onClick={() => setRefreshKey((k) => k + 1)}
                disabled={loading}
                title="Refresh collections"
                aria-label="Refresh collections"
              >
                <i className={`fas fa-rotate${loading ? " fa-spin" : ""}`} />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="action-btn action-btn-export"
              onClick={handleConnect}
              disabled={connecting}
            >
              {connecting ? (
                <span className="btn-spinner btn-spinner-sm" />
              ) : (
                <>
                  <i className="fas fa-link" /> Connect RideWithGPS
                </>
              )}
            </button>
          )}
        </div>

        {rwgpsToken && (
          <>
            <div
              className="gpx-mode-tabs"
              role="tablist"
              aria-label="Route picker mode"
            >
              <button
                type="button"
                className={`gpx-mode-tab${mode === "route-id" ? " is-active" : ""}`}
                onClick={() => {
                  setMode("route-id");
                  setError(null);
                }}
              >
                Route ID
              </button>
              <button
                type="button"
                className={`gpx-mode-tab${mode === "collections" ? " is-active" : ""}`}
                onClick={() => {
                  setMode("collections");
                  setError(null);
                }}
              >
                Browse collections
              </button>
            </div>

            {error && <RwgpsErrorMessage error={error} />}

            {mode === "route-id" ? (
              <div className="gpx-route-id-panel">
                <label className="gpx-field-label" htmlFor="gpx-route-id">
                  Route ID
                </label>
                <div className="gpx-route-id-row">
                  <input
                    id="gpx-route-id"
                    type="text"
                    inputMode="numeric"
                    className="gpx-search-input"
                    placeholder="e.g. 12345678"
                    value={routeIdInput}
                    onChange={(e) => {
                      const next = e.target.value.replace(/\D+/g, "");
                      setRouteIdInput(next);
                      if (
                        routeIdPreview &&
                        routeIdPreview.id !== Number(next)
                      ) {
                        setRouteIdPreview(null);
                      }
                    }}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="action-btn action-btn-export"
                    disabled={
                      loadingId !== null || routeIdInput.trim().length === 0
                    }
                    onClick={handleOpenRouteId}
                  >
                    {loadingId !== null ? (
                      <span className="btn-spinner btn-spinner-sm" />
                    ) : (
                      <>
                        Search <i className="fas fa-arrow-right" />
                      </>
                    )}
                  </button>
                </div>
                <p className="gpx-help">
                  Enter the numeric route ID from the RWGPS URL.
                </p>

                {routeIdPreview && (
                  <div
                    className="gpx-route-list"
                    role="listbox"
                    aria-label="Route search result"
                  >
                    <div
                      className="gpx-route-item gpx-route-item--preview"
                      role="option"
                      aria-selected
                    >
                      <strong
                        className="gpx-route-name"
                        title={routeIdPreview.name}
                      >
                        {routeIdPreview.name}
                      </strong>
                      <span className="gpx-route-extra">
                        {routeMetaLineOne(routeIdPreview)}
                      </span>
                      {routeMetaLineTwo(routeIdPreview) && (
                        <span className="gpx-route-extra">
                          {routeMetaLineTwo(routeIdPreview)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <label
                  className="gpx-field-label"
                  htmlFor="gpx-collection-select"
                >
                  Collection
                </label>
                <select
                  id="gpx-collection-select"
                  className="gpx-collection-select"
                  value={selectedCollectionId ?? ""}
                  onChange={(e) =>
                    setSelectedCollectionId(Number(e.target.value))
                  }
                  disabled={loading || collections.length === 0}
                >
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.isPinned
                        ? "Pinned collection"
                        : c.name || `Collection ${c.id}`}
                    </option>
                  ))}
                </select>

                <label className="gpx-field-label" htmlFor="gpx-route-filter">
                  Filter by name
                </label>
                <div className="gpx-search-bar">
                  <input
                    id="gpx-route-filter"
                    type="search"
                    className="gpx-search-input"
                    placeholder="Search route name..."
                    value={nameFilter}
                    onChange={(e) => handleFilterChange(e.target.value)}
                  />
                  {loading && <span className="btn-spinner btn-spinner-sm" />}
                </div>

                {!loading && filteredRoutes.length === 0 && (
                  <p className="gpx-search-empty">
                    {nameFilter
                      ? `No routes matching "${nameFilter}".`
                      : "No routes found."}
                  </p>
                )}

                <div
                  className="gpx-route-list"
                  role="listbox"
                  aria-label="Collection routes"
                >
                  {pagedRoutes.map((r) => {
                    const isSelected = routeIdInput === String(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        className={`gpx-route-item${isSelected ? " is-selected" : ""}`}
                        onClick={() => setRouteIdInput(String(r.id))}
                        role="option"
                        aria-selected={isSelected}
                      >
                        <strong className="gpx-route-name" title={r.name}>
                          {r.name}
                        </strong>
                        <span className="gpx-route-extra">
                          {routeMetaLineOne(r)}
                        </span>
                        {routeMetaLineTwo(r) && (
                          <span className="gpx-route-extra">
                            {routeMetaLineTwo(r)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {pageCount > 1 && (
                  <div className="gpx-pagination">
                    <button
                      type="button"
                      className="action-btn action-btn-export"
                      disabled={page <= 1 || loading}
                      onClick={() => setPage(page - 1)}
                    >
                      <i className="fas fa-chevron-left" />
                    </button>
                    <span className="gpx-page-label">
                      Page {page} of {pageCount}
                      <span className="gpx-page-total">
                        {" "}
                        ({filteredRoutes.length} routes)
                      </span>
                    </span>
                    <button
                      type="button"
                      className="action-btn action-btn-export"
                      disabled={page >= pageCount || loading}
                      onClick={() => setPage(page + 1)}
                    >
                      <i className="fas fa-chevron-right" />
                    </button>
                  </div>
                )}
              </>
            )}

            <div className="gpx-footer-actions">
              <button
                type="button"
                className="action-btn action-btn-reset"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="action-btn action-btn-export"
                disabled={
                  loadingId !== null ||
                  (mode === "route-id"
                    ? routeIdPreview == null
                    : routeIdInput.trim().length === 0 ||
                      !/^\d+$/.test(routeIdInput))
                }
                onClick={() => {
                  if (mode === "route-id") {
                    if (routeIdPreview) handleSelectRouteId(routeIdPreview.id);
                    return;
                  }
                  handleSelectRouteId(Number(routeIdInput));
                }}
              >
                {loadingId !== null ? (
                  <span className="btn-spinner btn-spinner-sm" />
                ) : (
                  "Select route"
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
