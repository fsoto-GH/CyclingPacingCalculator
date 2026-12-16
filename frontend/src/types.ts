import type { NutritionPlanDocument } from "fuel-hydration-scheduler";

// ── Unit system (display-only toggle) ──
export type UnitSystem = "imperial" | "metric";

// ── GPX / elevation profile types ──

export interface GpxTrackPoint {
  lat: number;
  lon: number;
  ele: number; // metres
  cumDist: number; // km from track start
  /** RideWithGPS surface code (`S`); absent on GPX files. See surfaceRoad.ts. */
  surface?: number;
  /** RideWithGPS road-type code (`R`); absent on GPX files. */
  road?: number;
}

/** % of total split distance in each absolute-grade bucket (2 % resolution). */
export interface GradeBuckets {
  b2: number; // (0,  2%]  ascent
  b4: number; // (2,  4%]
  b6: number; // (4,  6%]
  b8: number; // (6,  8%]
  b10: number; // (8,  10%]
  b12: number; // (10, 12%]
  b14: number; // (12, 14%]
  b16: number; // (14, 16%]
  b18: number; // (16, 18%]
  b18plus: number; // > 18%
  bn2: number; // (-2,  0]  descent / flat
  bn4: number; // (-4, -2%]
  bn6: number; // (-6, -4%]
  bn8: number; // (-8, -6%]
  bn10: number; // (-10, -8%]
  bn12: number; // (-12, -10%]
  bn14: number; // (-14, -12%]
  bn16: number; // (-16, -14%]
  bn18: number; // (-18, -16%]
  bn18plus: number; // ≤ -18%
}

export interface SplitGpxProfile {
  elevGainM: number;
  elevLossM: number;
  avgGradePct: number;
  steepPct: number; // % of distance with grade > 5%
  gradeBuckets: GradeBuckets;
  minGradePct: number; // most negative (steepest descent)
  maxGradePct: number; // most positive (steepest ascent)
  surface: string; // e.g. "paved" | "gravel" | "unknown"
  /** Surface and road breakdown from RideWithGPS codes; null without them. */
  surfaceRoad?: import("./calculator/surfaceRoad").SurfaceRoadStats | null;
  startLat: number;
  startLon: number;
  endLat: number;
  endLon: number;
  endTimezone: string; // IANA tz at endpoint
  startKm: number;
  endKm: number;
}

export interface GpxWaypoint {
  name: string;
  lat: number;
  lon: number;
  description?: string;
  symbol: "food";
  /** RwGPS POI type string (e.g. "water", "camping"). Present on rwgpsPois only. */
  poiType?: string;
  /**
   * Index into the route's track_points array (RwGPS course_point `i` field).
   * Use gpxTrack[cueTrackIndex].cumDist to get the cumulative km from route start.
   * Present on rwgpsCoursePoints only.
   */
  cueTrackIndex?: number;
}

/**
 * Weather data sampled at a specific wall-clock hour along the course.
 * The lat/lon is interpolated along the GPX track based on the fraction of
 * elapsed time within the enclosing split.
 */
export interface HourlyWeatherPoint {
  /** UTC ISO string for this wall-clock hour (e.g. "2025-07-15T14:00:00.000Z"). */
  timeIso: string;
  lat: number;
  lon: number;
  weather: import("./calculator/weather").SplitWeather;
  /** Segment index this point belongs to. */
  segIdx: number;
  /** Split index (within segment) this point belongs to. */
  splitIdx: number;
}

// ── API request types ──
export type Mode = "distance" | "target_distance";
export type SubSplitMode = "even" | "fixed" | "custom" | "hour";

export interface RestStopPayload {
  name: string;
  open_hours: Record<string, string>;
  address: string;
  alt?: string | null;
}

export interface SplitPayload {
  name?: string | null;
  distance: number;
  sub_split_mode: SubSplitMode;
  sub_split_count?: number | null;
  sub_split_distance?: number | null;
  last_sub_split_threshold?: number | null;
  sub_split_distances?: number[] | null;
  rest_stop?: RestStopPayload | null;
  down_time?: number | null; // seconds
  moving_speed?: number | null;
  adjustment_time?: number; // seconds
  end_timezone?: string | null; // IANA tz at split endpoint
}

export interface SegmentPayload {
  name?: string | null;
  splits: SplitPayload[];
  down_time_ratio?: number | null;
  split_delta?: number | null;
  moving_speed?: number | null;
  min_moving_speed?: number | null;
  sleep_time?: number; // seconds
  no_end_down_time: boolean;
  nullified?: boolean;
  fixed_elapsed_time_seconds?: number; // seconds
}

export interface CoursePayload {
  segments: SegmentPayload[];
  mode: Mode;
  init_moving_speed: number;
  min_moving_speed: number;
  down_time_ratio: number;
  split_delta: number;
  start_time: string; // ISO 8601
  course_timezone?: string | null; // IANA tz for the course start
}

// ── Form state types (mirrors form inputs, not API) ──

export type DayHoursMode = "hours" | "24h" | "closed";

export interface DayHoursEntry {
  mode: DayHoursMode;
  opens: string; // HH:MM (24h format for <input type="time">)
  closes: string;
}

export function makeDefaultDayHours(): DayHoursEntry {
  return { mode: "closed", opens: "0:00", closes: "24:00" };
}

export interface RestStopForm {
  enabled: boolean;
  name: string;
  address: string;
  alt: string;
  lat?: number;
  lon?: number;
  googlePlaceId?: string | null;
  /** When the hours were last confirmed (ISO time): picked from a search,
   *  checked against Google, or edited by hand. */
  hoursCheckedAt?: string;
  sameHoursEveryDay: boolean;
  allDays: DayHoursEntry; // used when sameHoursEveryDay
  perDay: [
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
  ];
}

export interface IntermediateRestStopForm {
  enabled: boolean;
  distance: string; // user-unit distance string positioning the stop along the split
  name: string;
  address: string;
  alt: string;
  lat?: number;
  lon?: number;
  googlePlaceId?: string | null;
  /** When the hours were last confirmed (ISO time): picked from a search,
   *  checked against Google, or edited by hand. */
  hoursCheckedAt?: string;
  sameHoursEveryDay: boolean;
  allDays: DayHoursEntry;
  perDay: [
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
    DayHoursEntry,
  ];
}

export interface SplitForm {
  name?: string;
  distance: string;
  sub_split_mode: SubSplitMode;
  sub_split_override?: boolean; // when false/undefined, split inherits course-level mode
  sub_split_count: string;
  sub_split_distance: string;
  last_sub_split_threshold: string;
  sub_split_distances: string; // comma-separated
  rest_stop: RestStopForm;
  intermediate_stop: IntermediateRestStopForm;
  down_time: string; // minutes
  moving_speed: string;
  adjustment_time: string; // minutes
  differentTimezone: boolean;
  timezone: string; // IANA timezone override
  tzManuallySet?: boolean; // true when the user explicitly chose the tz (auto-detection will not override)
  notes?: string; // freeform rider notes, displayed in results
  /** Optimized fueling plan for this split (Fueling tab). Its hourly rates and
   *  inventory stay valid when the split's time changes; its schedule does not. */
  nutrition?: NutritionPlanDocument;
  /** The name Auto-Name gave this split. Unset if it was never auto-named or
   *  the rider chose to keep their own; a name that differs was typed by hand. */
  autoName?: string;
}

export interface SegmentForm {
  name?: string;
  sleep_time: string; // minutes
  include_end_down_time: boolean; // inverts to no_end_down_time
  down_time_ratio: string;
  split_delta: string;
  moving_speed: string;
  min_moving_speed: string;
  splitCount: string;
  splits: SplitForm[];
  nullified?: boolean;
  fixed_elapsed_time: string; // minutes
  /** The name Auto-Name gave this segment (see SplitForm.autoName). */
  autoName?: string;
}

export interface CourseForm {
  name?: string;
  description?: string;
  gpxFileName?: string; // filename (no .gpx) of the associated GPX, for IDB restore on import
  rwgpsRouteId?: number | null; // RWGPS route ID used to re-fetch route tracks on reload/import
  unitSystem: UnitSystem;
  mode: Mode;
  timezone: string; // IANA timezone
  sub_split_mode: SubSplitMode; // course-level default, splits may override
  sub_split_count?: string;
  sub_split_distance?: string;
  last_sub_split_threshold?: string;
  sub_split_distances?: string; // comma-separated
  init_moving_speed: string;
  min_moving_speed: string;
  down_time_ratio: string;
  split_delta: string;
  start_time: string;
  segmentCount: string;
  segments: SegmentForm[];
  /** Auto-Name's templates, options and place-name corrections. */
  autoName?: AutoNameSettings;
}

export interface AutoNameOptions {
  /** Number riding legs on their own; transit segments count as T1, T2… */
  separateTransit: boolean;
  /** "Doyle Township" → "Doyle". */
  dropTownship: boolean;
  /** "Saint Ignace → Saint Ignace" → "Around Saint Ignace". */
  mergeSamePlace: boolean;
  /** Leave a split unnamed when it is its segment's only split. */
  skipSoleSplit: boolean;
  /** "Chicago, IL → Milwaukee, WI" when a split crosses a state line. */
  statesOnCrossing: boolean;
}

export interface AutoNameSettings {
  segmentTemplate: string;
  splitTemplate: string;
  transitTemplate: string;
  options: AutoNameOptions;
  /** Looked-up place label ("Doyle Township, MI") → the town name to use. */
  placeOverrides: Record<string, string>;
}

// ── API response types ──

export interface SubSplitDetail {
  distance: number;
  start_time: string;
  end_time: string;
  moving_speed: number;
  moving_time: string;
  down_time: string;
  split_time: string;
  active_time: string;
  pace: number;
  start_distance: number;
  span: [number, number];
  moving_time_hours: number;
  down_time_hours: number;
  active_time_hours: number;
}

export interface SplitDetail extends SubSplitDetail {
  name?: string | null;
  start_timezone?: string | null;
  end_timezone?: string | null;
  sub_splits: SubSplitDetail[];
  adjustment_start: string;
  adjustment_time: string;
  adjustment_time_hours: number | null;
  rest_stop?: {
    name: string;
    address: string;
    alt?: string | null;
  } | null;
}

export interface SegmentDetail {
  split_details: SplitDetail[];
  start_time: string;
  end_time: string;
  end_moving_speed: number;
  distance: number;
  start_distance: number;
  moving_time: string;
  down_time: string;
  sleep_time: string;
  adjustment_time: string | null;
  elapsed_time: string;
  active_time: string;
  span: [number, number];
  pace: number;
  moving_time_hours: number;
  down_time_hours: number;
  adjustment_time_hours: number | null;
  elapsed_time_hours: number;
  active_time_hours: number;
  sleep_time_hours: number;
  moving_speed: null;
  adjustment_start: null;
  name: string | null;
  nullified?: boolean;
}

export interface RealtimeSplitOverride {
  actualStart?: string;
  actualEnd?: string;
  manualSpeed?: string;
}

export interface RealtimePayload {
  schemaVersion: 1;
  overrides: Record<string, RealtimeSplitOverride>;
}

export interface CourseDetail {
  segment_details: SegmentDetail[];
  start_time: string;
  end_time: string;
  elapsed_time: string;
  moving_time: string;
  down_time: string;
  sleep_time: string;
  adjustment_time: string;
  start_distance: number;
  distance: number;
  adjustment_time_hours: number;
  elapsed_time_hours: number;
  down_time_hours: number;
  moving_time_hours: number;
  sleep_time_hours: number;
  transit_time_hours: number;
}
