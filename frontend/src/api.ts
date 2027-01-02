import axios from "axios";
import type { CoursePayload, CourseDetail, UnitSystem } from "./types";
import type {
  CheckinDto,
  RideDto,
  RideSnapshot,
  RideSummaryDto,
} from "./realtime/types";
import { supabase } from "./supabaseClient";

// For split-origin deploys (e.g. GitHub Pages frontend + Render backend),
// allow overriding the API origin at build time.
const configuredApiBase = (
  import.meta.env.VITE_API_BASE_URL as string | undefined
)
  ?.trim()
  .replace(/\/+$/, "");
if (configuredApiBase) {
  axios.defaults.baseURL = configuredApiBase;
}

// ── Auth helpers ──────────────────────────────────────────────────────────────

/**
 * Returns the current Supabase access token, or null if not signed in.
 * Use this to attach Authorization: Bearer <token> to authenticated requests.
 */
async function getAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Returns Authorization header object, or empty object if not signed in. */
async function authHeader(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ── Auth sync ─────────────────────────────────────────────────────────────────

export interface UserFlagsResponse {
  enable_google_places: boolean;
  enable_google_maps: boolean;
  enable_google_geocoding: boolean;
  enable_realtime_view: boolean;
  enable_ai_assistant: boolean;
}

export interface SyncUserResponse {
  is_new_user: boolean;
  user: {
    id: string;
    email: string;
    name: string | null;
    avatar_url: string | null;
    is_active: boolean;
    created_at: string;
    last_login_at: string;
  };
  flags: UserFlagsResponse;
}

/**
 * Called immediately after a successful sign-in to upsert the user record
 * in our local database.  The access_token is passed directly so this can
 * be called inside onAuthStateChange before the context has updated.
 */
export async function syncUser(accessToken: string): Promise<SyncUserResponse> {
  const response = await axios.post<SyncUserResponse>("/v1/auth/sync", null, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return response.data;
}

// ── User Settings ─────────────────────────────────────────────────────────────

export async function fetchUserSettings(): Promise<Record<string, unknown>> {
  const resp = await axios.get<{ settings: Record<string, unknown> }>(
    "/v1/user_settings",
    { headers: await authHeader() },
  );
  return resp.data.settings ?? {};
}

export async function putUserSettings(
  settings: Record<string, unknown>,
): Promise<void> {
  await axios.put(
    "/v1/user_settings",
    { settings },
    { headers: await authHeader() },
  );
}

// ── Google Maps tile session ──────────────────────────────────────────────────

export interface GoogleTileSessionResponse {
  tile_url_template: string;
  expiry: number;
}

export async function getGoogleTileSession(
  type: "roadmap" | "satellite" | "terrain" | "dark",
): Promise<GoogleTileSessionResponse> {
  const resp = await axios.get<GoogleTileSessionResponse>(
    "/v1/maps/google-tile-session",
    { params: { type }, headers: await authHeader() },
  );
  return resp.data;
}

// ── Calculator ────────────────────────────────────────────────────────────────

export async function calculateCourse(
  payload: CoursePayload,
): Promise<CourseDetail> {
  const response = await axios.post<CourseDetail>(
    "/v1/cycling/calculator",
    payload,
  );
  return response.data;
}

// ── Nearby stops ──────────────────────────────────────────────────────────────

export interface NearbyAmenityResult {
  id: number;
  name: string;
  amenity: string;
  distance_m: number;
  lat: number;
  lon: number;
  address: string;
  street_line: string;
  has_locality: boolean;
  hours?: Array<{ mode: string; opens: string; closes: string }> | null;
  raw_hours?: string | null;
  place_id?: string | null;
  /** "google" or "osm", for attribution. */
  source?: "google" | "osm" | null;
}

/** Response header naming stop types the backend couldn't search. */
const UNAVAILABLE_HEADER = "x-stop-search-unavailable";

export async function getNearbyStops(
  lat: number,
  lon: number,
  radiusM: number,
  amenityFilter?: string[],
  signal?: AbortSignal,
): Promise<{ results: NearbyAmenityResult[]; unavailable: string[] }> {
  const params: Record<string, string | number> = {
    lat,
    lon,
    radius_m: radiusM,
  };
  if (amenityFilter && amenityFilter.length > 0) {
    params.amenity_filter = amenityFilter.join(",");
  }
  const resp = await axios.get<NearbyAmenityResult[]>(
    "/v1/cycling/nearby_stops",
    { params, signal, headers: await authHeader() },
  );
  const header = resp.headers?.[UNAVAILABLE_HEADER];
  const unavailable =
    typeof header === "string" ? header.split(",").filter(Boolean) : [];
  return { results: resp.data, unavailable };
}

/** One page of a Google text search, and the token for the next one. */
export interface PlacesPage {
  results: NearbyAmenityResult[];
  nextPageToken: string | null;
}

/** Response header with the token for a text search's next page. */
const NEXT_PAGE_HEADER = "x-next-page-token";

function placesPage(resp: {
  data: NearbyAmenityResult[];
  headers?: Record<string, unknown>;
}): PlacesPage {
  const token = resp.headers?.[NEXT_PAGE_HEADER];
  return {
    results: resp.data,
    nextPageToken: typeof token === "string" && token ? token : null,
  };
}

/**
 * Google text search around a point. Pass a page's nextPageToken, with the
 * same search, for the next page (20 a page, 60 in all).
 */
export async function searchPlacesText(
  query: string,
  lat: number,
  lon: number,
  radiusM: number,
  signal?: AbortSignal,
  pageToken?: string,
): Promise<PlacesPage> {
  const resp = await axios.get<NearbyAmenityResult[]>(
    "/v1/cycling/places_text_search",
    {
      params: {
        query,
        lat,
        lon,
        radius_m: radiusM,
        ...(pageToken ? { page_token: pageToken } : {}),
      },
      signal,
      headers: await authHeader(),
    },
  );
  return placesPage(resp);
}

/** Google's current details for a saved stop (see stopPlaceDiff). */
export interface PlaceDetailsResult {
  /** "not_found" when Google no longer knows the place ID. */
  status: "found" | "not_found";
  /** Google can give a place a new ID; this is the one to keep. */
  place_id: string | null;
  name: string | null;
  address: string | null;
  lat: number | null;
  lon: number | null;
  hours: Array<{ mode: string; opens: string; closes: string }> | null;
  raw_hours: string | null;
  /** OPERATIONAL, CLOSED_TEMPORARILY or CLOSED_PERMANENTLY. */
  business_status: string | null;
}

export async function fetchPlaceDetails(
  placeId: string,
  signal?: AbortSignal,
): Promise<PlaceDetailsResult> {
  const resp = await axios.get<PlaceDetailsResult>(
    "/v1/cycling/place_details",
    { params: { place_id: placeId }, signal, headers: await authHeader() },
  );
  return resp.data;
}

export async function searchAlongRoute(
  query: string,
  encodedPolyline: string,
  signal?: AbortSignal,
  originLat?: number,
  originLon?: number,
  pageToken?: string,
): Promise<PlacesPage> {
  const body: Record<string, unknown> = {
    query,
    encoded_polyline: encodedPolyline,
    ...(originLat !== undefined && originLon !== undefined
      ? { origin_lat: originLat, origin_lon: originLon }
      : {}),
    ...(pageToken ? { page_token: pageToken } : {}),
  };
  const resp = await axios.post<NearbyAmenityResult[]>(
    "/v1/cycling/places_search_along_route",
    body,
    { signal, headers: await authHeader() },
  );
  return placesPage(resp);
}

// ── Geocoding (backend, authenticated) ───────────────────────────────────────

interface ReverseGeocodeApiResponse {
  label: string | null;
}

interface SearchGeocodeApiResponse {
  result: {
    lat: number;
    lon: number;
    type?: string;
    place_class?: string;
    name?: string;
  } | null;
}

export async function geocodeReverse(
  lat: number,
  lon: number,
  kind: "city" | "address" = "city",
  signal?: AbortSignal,
): Promise<string | null> {
  const resp = await axios.get<ReverseGeocodeApiResponse>(
    "/v1/cycling/geocode/reverse",
    {
      params: { lat, lon, kind },
      signal,
      headers: await authHeader(),
    },
  );
  return resp.data.label ?? null;
}

export async function geocodeSearch(
  query: string,
  signal?: AbortSignal,
): Promise<{
  lat: number;
  lon: number;
  type?: string;
  placeClass?: string;
  name?: string;
} | null> {
  const resp = await axios.get<SearchGeocodeApiResponse>(
    "/v1/cycling/geocode/search",
    {
      params: { query },
      signal,
      headers: await authHeader(),
    },
  );
  const row = resp.data.result;
  if (!row) return null;
  return {
    lat: row.lat,
    lon: row.lon,
    type: row.type,
    placeClass: row.place_class,
    name: row.name,
  };
}

// ── Weather (direct Open-Meteo) ──────────────────────────────────────────────

export async function getForecast(
  lats: string,
  lons: string,
  mode: "forecast" | "archive",
  options?: {
    forecastDays?: number;
    startDate?: string;
    endDate?: string;
  },
): Promise<unknown> {
  const baseUrl =
    mode === "archive"
      ? "https://historical-forecast-api.open-meteo.com/v1/forecast"
      : "https://api.open-meteo.com/v1/forecast";

  const params: Record<string, string | number> = {
    latitude: lats,
    longitude: lons,
    minutely_15:
      "temperature_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    hourly: "precipitation_probability,cloud_cover,is_day,relative_humidity_2m",
    models: "best_match",
    timeformat: "iso8601",
  };

  if (mode === "forecast" && options?.forecastDays) {
    params.forecast_days = options.forecastDays;
  }

  if (options?.startDate && options?.endDate) {
    params.start_date = options.startDate;
    params.end_date = options.endDate;
  }

  const resp = await axios.get<unknown>(baseUrl, { params });
  return resp.data;
}

// ── Race plans ────────────────────────────────────────────────────────────────

/** What saving a plan does to its ride; see RideChange in race_plan/router.py. */
export type RideChange =
  | { id: string; action: "update"; snapshot: RideSnapshot }
  | { id: string; action: "erase" | "keep" };

/** What the list shows of a plan's course, worked out by the server. */
export interface PlanCourseSummary {
  /** Local to `timezone`, "2027-04-17T06:00". */
  start_time: string | null;
  timezone: string | null;
  unit_system: UnitSystem;
  /** In the plan's own units. */
  distance: number;
  split_count: number;
  gpx_file_name: string | null;
  rwgps_route_id: number | null;
}

export interface RacePlanSummary {
  id: string;
  user_id: string;
  name: string;
  description?: string | null;
  is_public: boolean;
  /** Left out when the plan is opened, as others can open it too. */
  is_pinned?: boolean;
  created_at: string;
  updated_at: string;
  summary?: PlanCourseSummary | null;
  /** Its ride, in the list of plans only. */
  ride?: RideSummaryDto | null;
}

export interface RacePlanFull extends RacePlanSummary {
  payload: unknown;
}

export interface RacePlanPage {
  items: RacePlanSummary[];
  total: number;
  page: number;
  per_page: number;
}

export async function listRacePlans(params?: {
  q?: string;
  page?: number;
  per_page?: number;
}): Promise<RacePlanPage> {
  const resp = await axios.get<RacePlanPage>("/v1/cycling/race_plan", {
    headers: await authHeader(),
    params,
  });
  return resp.data;
}

/** Every plan of the user's. Without their courses they are small. */
export async function listAllRacePlans(): Promise<RacePlanSummary[]> {
  const plans = new Map<string, RacePlanSummary>();
  for (let page = 1; ; page++) {
    const { items, total } = await listRacePlans({ page, per_page: 100 });
    // By id, as a save in between can move a plan to the next page.
    for (const plan of items) plans.set(plan.id, plan);
    if (items.length === 0 || page * 100 >= total) return [...plans.values()];
  }
}

export async function getRacePlan(id: string): Promise<RacePlanFull> {
  const resp = await axios.get<RacePlanFull>(`/v1/cycling/race_plan/${id}`, {
    headers: await authHeader(),
  });
  return resp.data;
}

export async function createRacePlan(
  name: string,
  isPublic: boolean,
  description: string | null | undefined,
  payload: unknown,
): Promise<RacePlanSummary> {
  const resp = await axios.post<RacePlanSummary>(
    "/v1/cycling/race_plan",
    { name, is_public: isPublic, description: description ?? null, payload },
    { headers: await authHeader() },
  );
  return resp.data;
}

export async function updateRacePlan(
  id: string,
  patch: Partial<{
    name: string;
    description: string | null;
    is_public: boolean;
    is_pinned: boolean;
    payload: unknown;
    /** Needed with a payload when the plan has a ride. */
    ride: RideChange;
  }>,
): Promise<{ plan: RacePlanSummary; ride: RideDto | null }> {
  const resp = await axios.put<
    Omit<RacePlanSummary, "ride"> & { ride?: RideDto | null }
  >(
    `/v1/cycling/race_plan/${id}`,
    patch,
    { headers: await authHeader() },
  );
  const { ride = null, ...plan } = resp.data;
  return { plan, ride };
}

export async function deleteRacePlan(id: string): Promise<void> {
  await axios.delete(`/v1/cycling/race_plan/${id}`, {
    headers: await authHeader(),
  });
}

// ── Realtime rides ────────────────────────────────────────────────────────────

const RIDES_URL = "/v1/cycling/realtime_rides";
const RIDE_TIMEOUT_MS = 20_000;
/** Give a sleeping server time to wake. */
const CREATE_RIDE_TIMEOUT_MS = 60_000;
/** Offline with an expired token, Supabase retries for about 30 s before it answers. */
const RIDE_TOKEN_TIMEOUT_MS = 10_000;

/** No usable session, so the ride request was not sent. */
export class RideAuthError extends Error {
  constructor() {
    super("No session for this ride request.");
    this.name = "RideAuthError";
  }
}

export interface RideRequestOptions {
  /** Only send if this user is still the one signed in. */
  userId?: string;
}

async function rideConfig(
  options: RideRequestOptions | undefined,
  timeout = RIDE_TIMEOUT_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), RIDE_TOKEN_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([supabase.auth.getSession(), gaveUp]);
    const session = result?.data.session;
    if (
      !session?.access_token ||
      (options?.userId && session.user.id !== options.userId)
    ) {
      throw new RideAuthError();
    }
    return {
      timeout,
      headers: { Authorization: `Bearer ${session.access_token}` },
    };
  } finally {
    clearTimeout(timer);
  }
}

function rideUrl(id: string): string {
  return `${RIDES_URL}/${encodeURIComponent(id)}`;
}

export async function listRides(
  options?: RideRequestOptions,
): Promise<RideSummaryDto[]> {
  const resp = await axios.get<{ items: RideSummaryDto[] }>(
    RIDES_URL,
    await rideConfig(options),
  );
  return resp.data.items;
}

export async function createRide(
  ride: { plan_id: string; snapshot: RideSnapshot },
  options?: RideRequestOptions,
): Promise<RideDto> {
  const resp = await axios.post<RideDto>(
    RIDES_URL,
    ride,
    await rideConfig(options, CREATE_RIDE_TIMEOUT_MS),
  );
  return resp.data;
}

export async function getRide(
  id: string,
  options?: RideRequestOptions,
): Promise<RideDto> {
  const resp = await axios.get<RideDto>(rideUrl(id), await rideConfig(options));
  return resp.data;
}

export async function patchRide(
  id: string,
  patch: { finished: boolean },
  options?: RideRequestOptions,
): Promise<RideSummaryDto> {
  const resp = await axios.patch<RideSummaryDto>(
    rideUrl(id),
    patch,
    await rideConfig(options),
  );
  return resp.data;
}

export async function deleteRide(
  id: string,
  options?: RideRequestOptions,
): Promise<void> {
  const resp = await axios.delete(rideUrl(id), await rideConfig(options));
  // A sign-in page or proxy can answer 200 without deleting anything.
  if (resp.status !== 204) throw new Error("Unexpected answer to a delete.");
}

export interface CheckinEdit {
  /** When the rider made the edit; the server keeps the latest per field. */
  at: string;
  /** The ride's revision that the checkpoint's number is from. */
  revision: number;
  /** Where the checkpoint is, in case that number is another place by now. */
  place: { kind: string; km: number };
  /** Null clears the time; leaving it out keeps it. */
  arrived_at?: string | null;
  departed_at?: string | null;
}

/** Returns the checkpoint as it now stands, which may hold a later edit. */
export async function putCheckin(
  id: string,
  idx: number,
  edit: CheckinEdit,
  options?: RideRequestOptions,
): Promise<CheckinDto> {
  const resp = await axios.put<CheckinDto>(
    `${rideUrl(id)}/checkins/${idx}`,
    edit,
    await rideConfig(options),
  );
  return resp.data;
}
