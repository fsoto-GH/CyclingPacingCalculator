import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useLayoutEffect,
  useTransition,
  useDeferredValue,
  lazy,
  Suspense,
} from "react";
import { flushSync } from "react-dom";
import type {
  CourseForm as CourseFormState,
  SegmentForm as SegmentFormState,
  CourseDetail,
  GpxTrackPoint,
  GpxWaypoint,
  SplitGpxProfile,
  SubSplitMode,
  UnitSystem,
} from "../types";
import { makeDefaultDayHours } from "../types";
import type { RestStopForm as RestStopFormType } from "../types";
import {
  nowLocalDatetime,
  speedLabel,
  distanceLabel,
  formatHours,
  formatStartTimeHint,
  planShareUrl,
} from "../utils";
import {
  formatIsoInTzShort,
  formatRawDualRatio,
  formatRawRatio,
  formatRatioPercent,
} from "../timeMath";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { serializeCourse } from "../serialization";
import { computeFieldErrors } from "../calculator/fieldErrors";
import {
  stopsToLookUp,
  withFoundCoords,
  withLookedUpCoords,
} from "../calculator/lookedUpCoords";
import { buildPlanCheck, type PlanCheck } from "../ai/planChecks";
import { buildPlanContext, type AssistantSettings } from "../ai/planContext";
import { REVIEW_LIMIT_DEFAULTS } from "../ai/reviewLimits";
import { createRacePlan, updateRacePlan, getRacePlan } from "../api";
import {
  clearHiddenStops,
  dropTransitIntermediateStops,
  findHiddenStops,
  type HiddenStop,
} from "../calculator/hiddenStops";
import { HiddenStopsNotice } from "./HiddenStopsNotice";
import type { RacePlanSummary } from "../api";
import { processCourse, CalcError } from "../calculator/courseProcessor";
import { moveSplitEnd } from "../calculator/moveSplitEnd";
import {
  parseGpx,
  parseGpxWaypoints,
  computeAllProfiles,
  computeElevGainLoss,
  extractSurfaceFromXml,
  interpolateLatLon,
} from "../calculator/gpxParser";
import {
  rwgpsTrackToGpx,
  type RwgpsTrackPointRaw,
} from "../calculator/surfaceRoad";
import {
  computeHourlyCoursePoints,
  fetchHourlyCourseWeather,
  deriveWeatherPairsFromHourly,
  type SplitWeatherPair,
  type SunriseSunsetEntry,
} from "../calculator/weather";
import { courseSunEvents } from "../calculator/sun";
import type { HourlyWeatherPoint } from "../types";
import { useAppSettings } from "../AppSettingsContext";
import type { AuthUser } from "../AppSettingsContext";
import { AmenityContext } from "../amenityContext";
import { SERVER_FUNCTIONS_ENABLED } from "../config";
import tzlookup from "tz-lookup";
import {
  getCachedGeocode,
  reverseGeocode,
  forwardGeocode,
  parseHighPrecisionCoordinateAddress,
} from "../calculator/geocode";
import { saveGpx, loadGpx, clearGpx } from "../gpxStore";
import SegmentFormComponent from "./SegmentForm";
import type { SplitPanelTab } from "./SplitForm";
import InsertZone from "./InsertZone";
import { GradeDistributionBar } from "./GradeTooltip";
import SplitMetricsChart from "./SplitMetricsChart";
import type { ZoomTarget } from "./CourseMap";
const CourseMap = lazy(() => import("./CourseMap"));

/** Thin wrapper that defers the two props that change on every keystroke so
 *  the map renders at low priority and input fields stay responsive. */
function CourseMapDeferred(props: React.ComponentProps<typeof CourseMap>) {
  const deferredSplitBoundariesKm = useDeferredValue(props.splitBoundariesKm);
  const deferredFormSegments = useDeferredValue(props.formSegments);
  return (
    <CourseMap
      {...props}
      splitBoundariesKm={deferredSplitBoundariesKm}
      formSegments={deferredFormSegments}
    />
  );
}

const LegendModal = lazy(() => import("./LegendModal"));
const ExampleModal = lazy(() => import("./ExampleModal"));
const FindNearbyModal = lazy(() => import("./FindNearbyModal"));
const ProjectionsView = lazy(() => import("./ProjectionsView"));
const AssistantPanel = lazy(() => import("./AssistantPanel"));
const FuelingView = lazy(() => import("./FuelingView"));
const FuelingPlannerModal = lazy(() => import("./FuelingPlannerModal"));
// Not lazy: needed on the road, where a chunk may not load any more.
import ConfirmModal from "./ConfirmModal";
import LazyRealtimeTab from "./realtime/LazyRealtimeTab";
import UpdateNotice from "./UpdateNotice";
import { loadRealtimeTab } from "./realtime/loadRealtimeTab";
import RideConflictDialog from "./realtime/RideConflictDialog";
import { rideNoteText } from "./realtime/rideFormat";
import StartRideDialog from "./realtime/StartRideDialog";
import { useActiveTabInView } from "./useActiveTabInView";
import type { FuelingPlannerTarget } from "./FuelingPlannerModal";
import type { NutritionPlanDocument } from "fuel-hydration-scheduler";
import { resolveFluidUnits } from "../nutritionSettings";
const GpxSearchModal = lazy(() => import("./GpxSearchModal"));
const GpxExportModal = lazy(() => import("./GpxExportModal"));
const ExportModal = lazy(() => import("./ExportModal"));
const UserSettingsModal = lazy(() => import("./UserSettingsModal"));
import type { SettingsTab } from "./UserSettingsModal";
import { DEFAULT_EFFORT, DEFAULT_MODEL } from "../ai/models";
const RacePlanModal = lazy(() => import("./RacePlanModal"));
import { EXAMPLES } from "../examples";
import TimezoneSelect, { browserTimezone } from "./TimezoneSelect";
import { FieldErrorContext, FieldError, AllErrorsContext } from "./FieldError";
import NumberInput from "./NumberInput";
import { useAuth } from "../auth/useAuth";
import { buildRideSnapshot } from "../calculator/realtimeRide";
import {
  RideConflictError,
  RouteLoadingError,
  updatePlanWithRide,
} from "../realtime/planUpdate";
import { forgetRides, refusalCode, unsentCount } from "../realtime/rideStore";
import { usePlanRideState } from "../realtime/usePlanRide";
import { getRwgpsToken, RwgpsError } from "../rwgpsAuth";
import { useGuideRoute } from "../guide/guideRoute";
import {
  forgetAssistantData,
  useAssistantChats,
} from "../hooks/useAssistantChats";
import { FieldLabel, HelpLink } from "./HelpLink";
import { AutoNameDialog } from "./AutoNameDialog";
import { QuickSetupDialog, type QuickSetupResult } from "./QuickSetupDialog";
import {
  buildQuickSetupSegments,
  collectRoutePoints,
  planContents,
  planEnd,
} from "../calculator/quickSetup";
import { routeDistances } from "../calculator/routeDistance";
import { AutoNameOutdatedBadge, AutoNameUndoToast } from "./AutoNameNotice";
import DraftTextarea from "./DraftTextarea";
import { usePhoneScreen } from "./useExpandedMap";
import { HeaderOverflowMenu, type OverflowItem } from "./HeaderOverflowMenu";
import { flushAllDrafts } from "../hooks/pendingDrafts";
import {
  applyAutoNames,
  findOutdatedAutoNames,
  keepCurrentNames,
  outdatedSignature,
  restoreNames,
  sanitizeLoadedAutoName,
  snapshotFits,
  snapshotNames,
  type AutoNameItem,
  type AutoNameSnapshot,
} from "../calculator/autoName";
import type { AutoNameSettings } from "../types";

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function splitDifficultyBreakdown(
  profile: SplitGpxProfile | null | undefined,
): {
  climb: number;
  technicalDescent: number;
  variability: number;
  total: number;
} {
  if (!profile) {
    return { climb: 0, technicalDescent: 0, variability: 0, total: 0 };
  }

  const climbRaw =
    profile.steepPct * 0.5 +
    Math.max(0, profile.avgGradePct) * 5 +
    Math.max(0, profile.maxGradePct - 3) * 2.5;
  const climb = Math.round(clamp(climbRaw, 0, 60));

  const buckets = profile.gradeBuckets;
  const minDescentSeverity = clamp((-profile.minGradePct - 4) / 10, 0, 1);
  const steepDescentPct =
    buckets.bn8 +
    buckets.bn10 +
    buckets.bn12 +
    buckets.bn14 +
    buckets.bn16 +
    buckets.bn18 +
    buckets.bn18plus;
  const descentDistribution = clamp(steepDescentPct / 35, 0, 1);
  const descentRaw =
    25 * (0.4 * minDescentSeverity + 0.6 * descentDistribution);
  const technicalDescent = Math.round(clamp(descentRaw, 0, 25));

  const extremePct =
    buckets.b10 +
    buckets.b12 +
    buckets.b14 +
    buckets.b16 +
    buckets.b18 +
    buckets.b18plus +
    buckets.bn10 +
    buckets.bn12 +
    buckets.bn14 +
    buckets.bn16 +
    buckets.bn18 +
    buckets.bn18plus;
  const mixedPct =
    buckets.b4 +
    buckets.b6 +
    buckets.b8 +
    buckets.bn4 +
    buckets.bn6 +
    buckets.bn8;
  const spreadComponent = clamp(
    Math.abs(profile.maxGradePct - profile.minGradePct) / 2,
    0,
    8,
  );
  const distributionComponent = clamp(
    extremePct * 0.08 + mixedPct * 0.03,
    0,
    7,
  );
  const variability = Math.round(
    clamp(spreadComponent + distributionComponent, 0, 15),
  );

  const total = Math.round(
    clamp(climb + technicalDescent + variability, 0, 100),
  );
  return { climb, technicalDescent, variability, total };
}

function UserAvatar({ user, size = 30 }: { user: AuthUser; size?: number }) {
  if (user.avatar_url) {
    return (
      <div className="nav-avatar" style={{ width: size, height: size }}>
        <img
          src={user.avatar_url}
          alt={user.name}
          referrerPolicy="no-referrer"
        />
      </div>
    );
  }
  return (
    <div
      className="nav-avatar"
      aria-label={user.name}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {getInitials(user.name)}
    </div>
  );
}

const STORAGE_KEY = "ultra-cycling-planner-form";
const ACTIVE_PLAN_KEY = "ultra-cycling-planner-active-plan";
const PLAN_CLEAN_KEY = "ultra-cycling-planner-plan-clean";

/** Stable JSON serialization (sorted keys) for dirty-state comparison. */
function stableStringify(val: unknown): string {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val))
    return "[" + (val as unknown[]).map(stableStringify).join(",") + "]";
  const keys = Object.keys(val as Record<string, unknown>).sort();
  return (
    "{" +
    keys
      .map(
        (k) =>
          JSON.stringify(k) +
          ":" +
          stableStringify((val as Record<string, unknown>)[k]),
      )
      .join(",") +
    "}"
  );
}

/** The server's message when a plan was refused for size, else null. */
function planSaveTooLargeMessage(error: unknown): string | null {
  const resp = (
    error as { response?: { status?: number; data?: { detail?: unknown } } }
  )?.response;
  if (resp?.status !== 413) return null;
  const detail = resp.data?.detail;
  return typeof detail === "string"
    ? detail
    : "This plan is too large to save.";
}

function savePlanCleanState(planId: string, form: CourseFormState) {
  try {
    localStorage.setItem(
      PLAN_CLEAN_KEY + planId,
      stableStringify(stripIntermediateStopDistance(form)),
    );
  } catch {
    /* ignore quota errors */
  }
}

/** The saved plan got another name; the rest of its clean state stands. */
function renamePlanCleanState(planId: string, name: string) {
  const clean = loadPlanCleanState(planId);
  if (!clean) return;
  try {
    savePlanCleanState(planId, {
      ...(JSON.parse(clean) as CourseFormState),
      name,
    });
  } catch {
    /* ignore corrupt data */
  }
}

function loadPlanCleanState(planId: string): string | null {
  try {
    return localStorage.getItem(PLAN_CLEAN_KEY + planId);
  } catch {
    return null;
  }
}

const INITIAL_FORM: CourseFormState = {
  name: "Course",
  unitSystem: "imperial",
  mode: "distance",
  timezone: browserTimezone,
  sub_split_mode: "hour",
  sub_split_count: "1",
  sub_split_distance: "",
  last_sub_split_threshold: "20",
  sub_split_distances: "",
  init_moving_speed: "",
  min_moving_speed: "",
  down_time_ratio: "0",
  split_delta: "0",
  start_time: nowLocalDatetime(),
  segmentCount: "1",
  segments: [makeDefaultSegment()],
};

/** Migrate a rest stop from the old text-based format to the new DayHoursEntry format. */
function migrateRestStop(rs: any): RestStopFormType {
  // Already new format
  if (rs.allDays && rs.perDay) {
    // Drop legacy backup field if present
    const { backup: _backup, ...rest } = rs;
    void _backup;
    return rest as RestStopFormType;
  }

  const defaults = makeDefaultDayHours();
  const allDays =
    rs.fixedHours === "24h"
      ? { mode: "24h" as const, opens: "06:00", closes: "22:00" }
      : defaults;
  const perDay = Array.from({ length: 7 }, () => ({
    ...defaults,
  })) as RestStopFormType["perDay"];

  return {
    enabled: rs.enabled ?? false,
    name: rs.name ?? "",
    address: rs.address ?? "",
    alt: rs.alt ?? "",
    sameHoursEveryDay: rs.sameHoursEveryDay ?? true,
    allDays,
    perDay,
  };
}

function stripIntermediateStopDistance(form: CourseFormState): CourseFormState {
  return {
    ...form,
    segments: form.segments.map((seg) => ({
      ...seg,
      splits: seg.splits.map((split) => ({
        ...split,
        intermediate_stop: split.intermediate_stop
          ? { ...split.intermediate_stop, distance: "" }
          : split.intermediate_stop,
      })),
    })),
  };
}

function canonicalizePlanForDirtyCheck(form: CourseFormState): string {
  return stableStringify(
    stripIntermediateStopDistance({
      // loadSavedForm adds these to an older plan, which isn't an edit.
      sub_split_count: "1",
      sub_split_distance: "",
      last_sub_split_threshold: "20",
      sub_split_distances: "",
      ...form,
    }),
  );
}

/** The saved plan to compare `form` with; a finished address lookup isn't an edit. */
function normalizePlanCleanState(clean: string, form: CourseFormState): string {
  try {
    return canonicalizePlanForDirtyCheck(
      withLookedUpCoords(JSON.parse(clean) as CourseFormState, form),
    );
  } catch {
    return clean;
  }
}

function loadSavedForm(): CourseFormState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_FORM;
    const parsed = JSON.parse(raw);

    // Ensure timezone exists (old forms lack it)
    if (!parsed.timezone) parsed.timezone = browserTimezone;

    // Migrate split_decay → split_delta (field rename)
    if (parsed.split_decay !== undefined && parsed.split_delta === undefined) {
      parsed.split_delta = parsed.split_decay;
      delete parsed.split_decay;
    }
    for (const seg of parsed.segments ?? []) {
      if (seg.split_decay !== undefined && seg.split_delta === undefined) {
        seg.split_delta = seg.split_decay;
        delete seg.split_decay;
      }
    }

    // Migrate empty down_time_ratio / split_delta to "0" (was previously required to be non-empty)
    if (!parsed.down_time_ratio?.trim()) parsed.down_time_ratio = "0";
    if (!parsed.split_delta?.trim()) parsed.split_delta = "0";

    // Migrate: add course-level sub_split_mode if missing (old forms had it per-split only)
    if (!parsed.sub_split_mode) parsed.sub_split_mode = "hour";
    if (!parsed.sub_split_count) parsed.sub_split_count = "1";
    if (parsed.sub_split_distance === undefined) parsed.sub_split_distance = "";
    if (parsed.last_sub_split_threshold === undefined)
      parsed.last_sub_split_threshold = "20";
    if (parsed.sub_split_distances === undefined)
      parsed.sub_split_distances = "";

    // Migrate rest stops and splits
    for (const seg of parsed.segments ?? []) {
      for (const split of seg.splits ?? []) {
        if (split.rest_stop) {
          // Migrate TZ from rest_stop to split level
          if (
            split.differentTimezone === undefined &&
            split.rest_stop.differentTimezone !== undefined
          ) {
            split.differentTimezone = split.rest_stop.differentTimezone;
            split.timezone = split.rest_stop.timezone ?? browserTimezone;
          }
          delete split.rest_stop.differentTimezone;
          delete split.rest_stop.timezone;
          split.rest_stop = migrateRestStop(split.rest_stop);
        }
        // Ensure intermediate_stop exists (added in a later version)
        if (!split.intermediate_stop) {
          split.intermediate_stop = {
            enabled: false,
            distance: "",
            name: "",
            address: "",
            alt: "",
            sameHoursEveryDay: true,
            allDays: makeDefaultDayHours(),
            perDay: Array.from({ length: 7 }, () => makeDefaultDayHours()),
          };
        } else {
          split.intermediate_stop.distance = "";
        }
        // Ensure split-level TZ fields exist
        if (split.differentTimezone === undefined)
          split.differentTimezone = false;
        if (!split.timezone) split.timezone = browserTimezone;
      }
    }

    if (parsed.rwgpsRouteId !== undefined && parsed.rwgpsRouteId !== null) {
      const routeId = Number(parsed.rwgpsRouteId);
      parsed.rwgpsRouteId =
        Number.isFinite(routeId) && routeId > 0 ? routeId : null;
    }

    return sanitizeLoadedAutoName(parsed as CourseFormState);
  } catch {
    /* ignore corrupt data */
  }
  return INITIAL_FORM;
}

function loadActivePlan(): RacePlanSummary | null {
  try {
    const raw = localStorage.getItem(ACTIVE_PLAN_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as RacePlanSummary;
  } catch {
    return null;
  }
}

const KM_PER_MI = 1.60934;
const RWGPS_BASE = "https://ridewithgps.com";

type RwgpsTrackPoint = RwgpsTrackPointRaw;

interface RwgpsCoursePointRaw {
  x: number;
  y: number;
  n?: string; // instruction text
  t?: string; // type label ("Left", "Food", etc.)
  i?: number; // index into track_points[] for this cue's position
}

interface RwgpsPOIRaw {
  lat: number;
  lng: number;
  name?: string;
  description?: string;
  type?: string;
  type_id?: number;
}

async function fetchRwgpsRouteById(
  token: string,
  routeId: number,
): Promise<{
  id: number;
  name: string;
  track: GpxTrackPoint[];
  pois: GpxWaypoint[];
  coursePoints: GpxWaypoint[];
}> {
  const resp = await fetch(`${RWGPS_BASE}/api/v1/routes/${routeId}.json`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new RwgpsError(resp.status, routeId);
  }
  const data = (await resp.json()) as {
    route: {
      id: number;
      name: string;
      track_points: RwgpsTrackPoint[];
      course_points?: RwgpsCoursePointRaw[];
      points_of_interest?: RwgpsPOIRaw[];
    };
  };
  return {
    id: data.route.id,
    name: data.route.name,
    track: rwgpsTrackToGpx(data.route.track_points),
    pois: (data.route.points_of_interest ?? [])
      .filter((p) => p.lat != null && p.lng != null)
      .map((p) => ({
        lat: p.lat,
        lon: p.lng,
        name: p.name?.trim() || "Point of Interest",
        description: p.description?.trim() || undefined,
        symbol: "food" as const,
        poiType: p.type?.trim() || undefined,
      })),
    coursePoints: (data.route.course_points ?? [])
      .filter((p) => p.x != null && p.y != null)
      .map((p) => ({
        lat: p.y,
        lon: p.x,
        name: (p.n?.trim() || p.t?.trim()) ?? "Course Point",
        description: p.t?.trim() || undefined,
        symbol: "food" as const,
        cueTrackIndex: p.i,
      })),
  };
}

function unitConversionFactor(from: UnitSystem, to: UnitSystem): number {
  if (from === to) return 1;
  return from === "imperial" ? KM_PER_MI : 1 / KM_PER_MI;
}

function formatConvertedNumber(value: number): string {
  const normalized = Number(value.toFixed(4));
  if (Object.is(normalized, -0)) return "0";
  return String(normalized);
}

function hasAnyPositiveSplitDistance(form: CourseFormState): boolean {
  return form.segments.some((seg) =>
    seg.splits.some((split) => {
      const d = Number(split.distance);
      return Number.isFinite(d) && d > 0;
    }),
  );
}

function hydrateDistancesFromTrackIfEmpty(
  form: CourseFormState,
  totalDistUserUnits: number,
): CourseFormState {
  if (!(Number.isFinite(totalDistUserUnits) && totalDistUserUnits > 0)) {
    return form;
  }
  if (hasAnyPositiveSplitDistance(form)) return form;

  const splitCount = form.segments.reduce(
    (sum, seg) => sum + seg.splits.length,
    0,
  );
  if (splitCount <= 0) return form;

  const perSplit = totalDistUserUnits / splitCount;
  let marker = 0;

  return {
    ...form,
    segments: form.segments.map((seg) => ({
      ...seg,
      splits: seg.splits.map((split) => {
        if (form.mode === "target_distance") {
          marker += perSplit;
          return { ...split, distance: formatConvertedNumber(marker) };
        }
        return { ...split, distance: formatConvertedNumber(perSplit) };
      }),
    })),
  };
}

function convertNumericString(raw: string, factor: number): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  const parsed = Number(trimmed);
  if (Number.isNaN(parsed)) return raw;
  return formatConvertedNumber(parsed * factor);
}

function convertCommaSeparatedNumbers(raw: string, factor: number): string {
  if (!raw.trim()) return raw;
  return raw
    .split(",")
    .map((token) => {
      const trimmed = token.trim();
      if (!trimmed) return token;
      const parsed = Number(trimmed);
      if (Number.isNaN(parsed)) return token;
      return formatConvertedNumber(parsed * factor);
    })
    .join(", ");
}

function convertCourseUnitValues(
  form: CourseFormState,
  toUnitSystem: UnitSystem,
): CourseFormState {
  const factor = unitConversionFactor(form.unitSystem, toUnitSystem);
  if (factor === 1) return { ...form, unitSystem: toUnitSystem };

  return {
    ...form,
    unitSystem: toUnitSystem,
    sub_split_distance: convertNumericString(
      form.sub_split_distance ?? "",
      factor,
    ),
    last_sub_split_threshold: convertNumericString(
      form.last_sub_split_threshold ?? "",
      factor,
    ),
    sub_split_distances: convertCommaSeparatedNumbers(
      form.sub_split_distances ?? "",
      factor,
    ),
    init_moving_speed: convertNumericString(form.init_moving_speed, factor),
    min_moving_speed: convertNumericString(form.min_moving_speed, factor),
    split_delta: convertNumericString(form.split_delta, factor),
    segments: form.segments.map((seg) => ({
      ...seg,
      split_delta: convertNumericString(seg.split_delta, factor),
      moving_speed: convertNumericString(seg.moving_speed, factor),
      min_moving_speed: convertNumericString(seg.min_moving_speed, factor),
      splits: seg.splits.map((split) => ({
        ...split,
        distance: convertNumericString(split.distance, factor),
        sub_split_distance: convertNumericString(
          split.sub_split_distance,
          factor,
        ),
        last_sub_split_threshold: convertNumericString(
          split.last_sub_split_threshold,
          factor,
        ),
        sub_split_distances: convertCommaSeparatedNumbers(
          split.sub_split_distances,
          factor,
        ),
        moving_speed: convertNumericString(split.moving_speed, factor),
        intermediate_stop: {
          ...split.intermediate_stop,
          distance: convertNumericString(
            split.intermediate_stop.distance,
            factor,
          ),
        },
      })),
    })),
  };
}

type AppTab = "course" | "fueling" | "race_sheet" | "realtime";

/**
 * Resolve a `?tab=` value to a tab id. Legacy names are kept as aliases so
 * old shared links keep working: `planning` → `course`, `projections` →
 * `race_sheet`. Unknown or missing values fall back to `course`.
 */
const TAB_PARAM_ALIASES = new Map<string, AppTab>([
  ["course", "course"],
  ["planning", "course"],
  ["fueling", "fueling"],
  ["race_sheet", "race_sheet"],
  ["projections", "race_sheet"],
  ["realtime", "realtime"],
]);

function parseTabParam(raw: string | null): AppTab {
  return (raw && TAB_PARAM_ALIASES.get(raw.toLowerCase())) || "course";
}

export default function CourseForm() {
  const [form, setForm] = useState<CourseFormState>(loadSavedForm);
  const [result, setResult] = useState<CourseDetail | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    parseTabParam(new URLSearchParams(window.location.search).get("tab")),
  );
  const [, startTabTransition] = useTransition();
  const [apiError, setApiError] = useState<string | null>(null);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  // The Guide is open while the URL hash is #guide or #guide/<section>.
  const guide = useGuideRoute();
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [gpxSearchOpen, setGpxSearchOpen] = useState(false);
  const [showGpxExportModal, setShowGpxExportModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [racePlanOpen, setRacePlanOpen] = useState(false);
  const [racePlanSavedVersion, setRacePlanSavedVersion] = useState(0);
  const [activePlan, setActivePlan] = useState<RacePlanSummary | null>(() =>
    loadActivePlan(),
  );
  const pendingLoadedPlanCleanSnapshotRef = useRef<string | null>(null);
  const [updatePlanError, setUpdatePlanError] = useState<string | null>(null);
  const [savePlanOpen, setSavePlanOpen] = useState(false);
  const [savePlanPublic, setSavePlanPublic] = useState(false);
  const [savePlanSaving, setSavePlanSaving] = useState(false);
  const [savePlanError, setSavePlanError] = useState<string | null>(null);
  const savePlanDialogRef = useRef<HTMLDialogElement>(null);
  // Update asks first when hidden stops still hold details, as Save does.
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);
  const updateConfirmDialogRef = useRef<HTMLDialogElement>(null);
  // Hidden stops the rider already chose to keep in this plan: Update asks
  // again only when that set changes.
  const [keptHiddenStops, setKeptHiddenStops] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const shareDialogRef = useRef<HTMLDialogElement>(null);
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (activeTab === "course") url.searchParams.delete("tab");
    else url.searchParams.set("tab", activeTab);
    window.history.replaceState({}, "", url.toString());
  }, [activeTab]);
  useEffect(() => {
    function handleResize() {
      if (window.innerWidth > 1080) setNavOpen(false);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);
  useEffect(() => {
    if (!navOpen) return;
    function handleClick(e: MouseEvent) {
      const menu = document.getElementById("mobile-nav-menu");
      const nav = document.querySelector(".site-nav");
      if (
        menu &&
        !menu.contains(e.target as Node) &&
        nav &&
        !nav.contains(e.target as Node)
      ) {
        setNavOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [navOpen]);
  const [confirmExampleOpen, setConfirmExampleOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [validationDialogOpen, setValidationDialogOpen] = useState(false);
  const validationDialogRef = useRef<HTMLDialogElement>(null);
  const [confirmReduceSegmentsOpen, setConfirmReduceSegmentsOpen] =
    useState(false);
  const [pendingSegmentCountRaw, setPendingSegmentCountRaw] = useState<
    string | null
  >(null);
  const [
    pendingDeletedSplitDistanceCount,
    setPendingDeletedSplitDistanceCount,
  ] = useState(0);
  const [pendingExampleLoad, setPendingExampleLoad] = useState<{
    form: CourseFormState;
    gpxUrl?: string;
    urlName?: string;
  } | null>(null);
  const [criteriaModalOpen, setCriteriaModalOpen] = useState(false);
  const [showCourseResultsGrid, setShowCourseResultsGrid] = useState(false);
  const [pendingUnitSystem, setPendingUnitSystem] = useState<UnitSystem | null>(
    null,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Set when the assistant opens Settings on its own tab.
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>();
  const [startRideOpen, setStartRideOpen] = useState(false);
  // Saving a new plan goes on to start its ride.
  const [startAfterSave, setStartAfterSave] = useState(false);
  // Saving a copy because the original's ride wouldn't fit the changes.
  const [savingCopy, setSavingCopy] = useState(false);
  // Saving the plan would leave its ride with times that don't fit.
  const [rideConflict, setRideConflict] = useState<RideConflictError | null>(
    null,
  );
  // What the last Update did to the plan's ride, if the rider should know.
  const [rideNotes, setRideNotes] = useState<string[]>([]);
  const rideNoteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone, Update may be at the very bottom of the screen.
    rideNoteRef.current?.scrollIntoView({ block: "nearest" });
  }, [rideNotes]);
  const [fuelingTarget, setFuelingTarget] =
    useState<FuelingPlannerTarget | null>(null);

  /** Store (or with `undefined`, remove) one split's fueling plan. */
  const setSplitNutrition = useCallback(
    (
      segIdx: number,
      splitIdx: number,
      nutrition: NutritionPlanDocument | undefined,
    ) => {
      setForm((prev) => ({
        ...prev,
        segments: prev.segments.map((seg, i) =>
          i !== segIdx
            ? seg
            : {
                ...seg,
                splits: seg.splits.map((split, j) => {
                  if (j !== splitIdx) return split;
                  const next = { ...split, nutrition };
                  if (!nutrition) delete next.nutrition;
                  return next;
                }),
              },
        ),
      }));
    },
    [],
  );
  const [autoNameOpen, setAutoNameOpen] = useState(false);
  // Names as they were before the last rename, for a short Undo.
  const [autoNameUndo, setAutoNameUndo] = useState<{
    snapshot: AutoNameSnapshot;
    count: number;
  } | null>(null);
  // Auto-names whose places or numbering changed since they were given.
  const [outdatedAutoNames, setOutdatedAutoNames] = useState<AutoNameItem[]>(
    [],
  );
  // The outdated set the rider hid; shown again once it changes.
  const [autoNameDismissed, setAutoNameDismissed] = useState<string | null>(
    null,
  );

  const [quickSetupOpen, setQuickSetupOpen] = useState(false);
  // A Quick Setup that would replace a plan with content, waiting for a yes.
  const [quickSetupPending, setQuickSetupPending] =
    useState<QuickSetupResult | null>(null);

  const [gpxMissingWarning, setGpxMissingWarning] = useState<string | null>(
    null,
  );

  // GPX state — session only, not persisted to localStorage
  const [gpxTrack, setGpxTrack] = useState<GpxTrackPoint[] | null>(null);
  const [gpxWaypoints, setGpxWaypoints] = useState<GpxWaypoint[]>([]);
  const [rwgpsPois, setRwgpsPois] = useState<GpxWaypoint[]>([]);
  const [rwgpsCoursePoints, setRwgpsCoursePoints] = useState<GpxWaypoint[]>([]);
  const [gpxSurface, setGpxSurface] = useState<string | null>(null);
  const [gpxFileName, setGpxFileName] = useState<string | null>(null);
  const [gpxLoading, setGpxLoading] = useState(false);
  const [rwgpsRestorePending, setRwgpsRestorePending] = useState<number | null>(
    null,
  );
  const rwgpsRestoreInFlightRef = useRef<number | null>(null);
  const gpxFileRef = useRef<HTMLInputElement>(null);

  // City of the GPX track's very first point (start of the whole course).
  const [gpxStartCity, setGpxStartCity] = useState<string | null>(null);

  // City label state — resolved city name per [segIdx][splitIdx].
  // null = not yet fetched or fetch failed; undefined cell = no GPX.
  const [cityLabels, setCityLabels] = useState<(string | null)[][]>([]);
  // true while that cell is the actively in-flight request.
  const [cityFetching, setCityFetching] = useState<boolean[][]>([]);
  // Queue of pending geocode requests (not state — mutations don't need re-render).
  type CityQueueItem = { segIdx: number; splitIdx: number; endKm: number };
  const cityQueueRef = useRef<CityQueueItem[]>([]);
  // Monotonically increasing generation — increment to cancel in-progress loop.
  const cityGenRef = useRef(0);
  // The endKm whose label each [segIdx][splitIdx] holds, so a distance edit
  // under 5 mi keeps it. Set only once a label is found: null means the cell
  // has no label yet (a lookup failed or was cut short), and is looked up
  // again on the next run.
  const lastFetchedKmRef = useRef<(number | null)[][]>([]);
  // Bumped to look up again the places that weren't found.
  const [cityRetryNonce, setCityRetryNonce] = useState(0);
  // Timestamp (ms) of the last real Nominatim network request, shared across
  // all concurrent processCityQueue invocations so the 1 req/s limit is
  // respected even when a new processor starts before the old one exits.
  const lastNetworkRequestMsRef = useRef<number>(0);
  // Stable ref to gpxTrack for use inside async queue processor.
  const gpxTrackRef = useRef<GpxTrackPoint[] | null>(null);
  gpxTrackRef.current = gpxTrack;

  // Map popup navigation — incrementing the counter for a given seg/split
  // triggers that SegmentForm/SplitForm to expand and scroll into view.
  // Last map-popup navigation target — rev increments on every click so the
  // useEffect in SegmentForm/SplitForm always sees a changed value even when
  // the same split or a sibling split in the same segment is clicked twice.
  const [mapNavTarget, setMapNavTarget] = useState<{
    segIdx: number;
    splitIdx: number;
    rev: number;
    /** The split's side-panel tab to open, if not the one it shows. */
    tab?: SplitPanelTab;
  } | null>(null);
  // Ref so that handleMapMarkerClick always sees the current page size without
  // needing to be recreated when the user changes it.
  const segPageSizeRef = useRef(5);
  const handleMapMarkerClick = useCallback(
    (segIdx: number, splitIdx: number, tab?: SplitPanelTab) => {
      setMapNavTarget((prev) => ({
        segIdx,
        splitIdx,
        rev: (prev?.rev ?? 0) + 1,
        tab,
      }));
      // Fueling has no split forms to go to; the Course tab does.
      setActiveTab((t) => (t === "fueling" ? "course" : t));
      // Jump to the page that contains the target segment.
      setSegPage(Math.floor(segIdx / segPageSizeRef.current));
    },
    [],
  );

  // Clear mapNavTarget after children have consumed the signal so stale
  // values don't re-fire when components remount (collapse → expand).
  useEffect(() => {
    if (mapNavTarget) setMapNavTarget(null);
  }, [mapNavTarget]);

  // ── Hidden stops that still hold details ──────────────────────────────────
  // Listed in the save, share and validation dialogs, each a link to its
  // split, with one button to clear them all (and a short-lived Undo).
  const hiddenStops = useMemo(() => findHiddenStops(form), [form]);
  const [hiddenStopsUndo, setHiddenStopsUndo] =
    useState<CourseFormState | null>(null);
  // Undo restores the whole plan, so it only lasts while the dialog is open.
  useEffect(() => {
    if (
      !savePlanOpen &&
      !shareModalOpen &&
      !validationDialogOpen &&
      !updateConfirmOpen
    )
      setHiddenStopsUndo(null);
  }, [savePlanOpen, shareModalOpen, validationDialogOpen, updateConfirmOpen]);
  const hiddenStopsKey = (planId: string) =>
    `${planId}|${hiddenStops
      .map((h) => `${h.segIdx}.${h.splitIdx}.${h.kind}.${h.stopName}`)
      .join("|")}`;
  const goToHiddenStop = (h: HiddenStop) => {
    setSavePlanOpen(false);
    setShareModalOpen(false);
    setValidationDialogOpen(false);
    setUpdateConfirmOpen(false);
    setActiveTab("course");
    handleMapMarkerClick(h.segIdx, h.splitIdx, "stops");
  };
  const hiddenStopsNotice = (
    <HiddenStopsNotice
      stops={hiddenStops}
      canUndo={hiddenStopsUndo !== null}
      onGoTo={goToHiddenStop}
      onRemoveAll={() => {
        setHiddenStopsUndo(form);
        setForm(clearHiddenStops(form));
      }}
      onUndo={() => {
        if (hiddenStopsUndo) setForm(hiddenStopsUndo);
        setHiddenStopsUndo(null);
      }}
    />
  );

  // ── Auto-geocode stop addresses that are missing coordinates ───────────────
  // Build a stable key from the subset of stops that need geocoding.  When
  // the key changes we fire a sequential forward-geocode loop (respects the
  // built-in 1100 ms rate limiter in forwardGeocode).  This is the only place
  // that does it: a stop that already has coordinates is never moved.
  const geocodeQueueKey = useMemo(
    () =>
      stopsToLookUp(form)
        .map(({ si, sj, kind, address }) => `${si}:${sj}:${kind}:${address}`)
        .join("|"),
    [form.segments], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (!geocodeQueueKey) return;
    let cancelled = false;
    (async () => {
      for (const stop of stopsToLookUp(form)) {
        if (cancelled) break;
        const result =
          parseHighPrecisionCoordinateAddress(stop.address) ??
          (await forwardGeocode(stop.address));
        if (cancelled || !result) continue;
        setForm((prev) => withFoundCoords(prev, stop, result));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [geocodeQueueKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Zoom-to-segment/split from form buttons — drives CourseMap's zoomTarget prop.
  // The map clears it once used (see CourseMap), so it can't zoom there again
  // when it's reopened or another route is loaded.
  const [mapZoomTarget, setMapZoomTarget] = useState<ZoomTarget | null>(null);
  const handleZoomTargetUsed = useCallback(() => setMapZoomTarget(null), []);
  const courseMapContainerRef = useRef<HTMLDivElement | null>(null);
  const zoomMapTo = useCallback((target: ZoomTarget) => {
    setMapCollapsed(false);
    setMapZoomTarget(target);
    requestAnimationFrame(() => {
      courseMapContainerRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  }, []);
  const handleZoomToSegment = useCallback(
    (segIdx: number) => zoomMapTo({ segIdx }),
    [zoomMapTo],
  );
  const handleZoomToSplit = useCallback(
    (segIdx: number, splitIdx: number) => zoomMapTo({ segIdx, splitIdx }),
    [zoomMapTo],
  );

  // Collapse/expand all segments and splits
  const [collapseAllSignal, setCollapseAllSignal] = useState(0);
  const [expandAllSignal, setExpandAllSignal] = useState(0);

  // Segment pagination — show a page of segments at a time on large courses.
  const [segPage, setSegPage] = useState(0);
  const [segPageSize, setSegPageSize] = useState(5);
  segPageSizeRef.current = segPageSize; // keep ref in sync
  // Ensure page stays in bounds when segments are added / removed.
  const totalSegPages = Math.ceil(form.segments.length / segPageSize);
  const clampedSegPage = Math.min(segPage, Math.max(0, totalSegPages - 1));
  if (clampedSegPage !== segPage) setSegPage(clampedSegPage);
  const pagedSegmentIndexes = useMemo(
    () =>
      form.segments
        .slice(clampedSegPage * segPageSize, (clampedSegPage + 1) * segPageSize)
        .map((_, localIdx) => clampedSegPage * segPageSize + localIdx),
    [clampedSegPage, form.segments, segPageSize],
  );

  // Course settings card — inline name editing
  const [mapCollapsed, setMapCollapsed] = useState(false);
  const [isEditingCourseName, setIsEditingCourseName] = useState(false);
  const courseNameInputRef = useRef<HTMLInputElement | null>(null);

  // Validation dialog
  useEffect(() => {
    const el = validationDialogRef.current;
    if (!el) return;
    if (validationDialogOpen && !el.open) el.showModal();
    else if (!validationDialogOpen && el.open) el.close();
  }, [validationDialogOpen]);

  // Update-plan confirmation
  useEffect(() => {
    const el = updateConfirmDialogRef.current;
    if (!el) return;
    if (updateConfirmOpen && !el.open) el.showModal();
    else if (!updateConfirmOpen && el.open) el.close();
  }, [updateConfirmOpen]);

  // Save-plan dialog
  useEffect(() => {
    const el = savePlanDialogRef.current;
    if (!el) return;
    if (savePlanOpen && !el.open) el.showModal();
    else if (!savePlanOpen && el.open) el.close();
  }, [savePlanOpen]);

  // Share-plan dialog
  useEffect(() => {
    const el = shareDialogRef.current;
    if (!el) return;
    if (shareModalOpen && !el.open) el.showModal();
    else if (!shareModalOpen && el.open) el.close();
  }, [shareModalOpen]);

  /**
   * The plan as it will be saved: transit segments can't have an
   * intermediate stop, so any left over (older plans) is dropped, in the
   * form too so the saved plan and the form agree.
   */
  function formForSaving(): CourseFormState {
    const cleaned = dropTransitIntermediateStops(form);
    if (cleaned !== form) setForm(cleaned);
    return cleaned;
  }

  /** A copy made to keep a ride gets its own name, to tell the two apart. */
  function newPlanName(): string {
    const name = form.name?.trim() || "Untitled";
    return savingCopy && name === activePlan?.name ? `${name} (copy)` : name;
  }

  async function handleSavePlan() {
    const planName = newPlanName();
    setSavePlanSaving(true);
    setSavePlanError(null);
    const cleaned = formForSaving();
    const toSave = savingCopy ? { ...cleaned, name: planName } : cleaned;
    try {
      const created = await createRacePlan(
        planName,
        savePlanPublic,
        form.description?.trim() || null,
        toSave,
      );
      setActivePlan(created);
      if (savingCopy) setForm((f) => ({ ...f, name: planName }));
      // The assistant chat goes with the plan; a reply in progress carries on.
      planSaved(created.id);
      savePlanCleanState(created.id, toSave);
      setRacePlanSavedVersion((v) => v + 1);
      setSavePlanPublic(false);
      setSavePlanOpen(false);
      setRideNotes([]);
      if (startAfterSave) setStartRideOpen(true);
    } catch (error) {
      setSavePlanError(
        planSaveTooLargeMessage(error) ?? "Failed to save plan.",
      );
    } finally {
      setSavePlanSaving(false);
    }
  }

  /** Update, after asking once about hidden stops that still hold details. */
  function requestUpdatePlan() {
    if (!activePlan) return;
    if (
      hiddenStops.length > 0 &&
      keptHiddenStops !== hiddenStopsKey(activePlan.id)
    ) {
      setUpdateConfirmOpen(true);
      return;
    }
    void handleUpdatePlan();
  }

  /** Saves the open plan, and its Realtime ride with it. Rejects if it can't. */
  async function saveActivePlan(plan: RacePlanSummary, eraseRideId?: string) {
    const toSave = formForSaving();
    const userId = enableRealtimeView ? (user?.id ?? null) : null;
    const saved = await updatePlanWithRide({
      planId: plan.id,
      patch: {
        name: form.name?.trim() || "Untitled",
        description: form.description?.trim() || null,
        payload: toSave,
      },
      userId,
      eraseRideId,
      ...(userId
        ? checkpointsToSave(plan.id, toSave)
        : { snapshot: null, sameCheckpoints: true, routeLoading: false }),
    });
    setActivePlan(saved.plan);
    savePlanCleanState(saved.plan.id, toSave);
    setRacePlanSavedVersion((v) => v + 1);
    setRideNotes(saved.notes.map((note) => rideNoteText(note, Date.now())));
  }

  function updateErrorText(error: unknown): string {
    if (error instanceof RouteLoadingError) return error.message;
    if (
      (error as { response?: { status?: number } })?.response?.status === 403
    ) {
      return "You don't have permission to update this plan. Are you signed in as the right account?";
    }
    if (refusalCode(error)) {
      return "The plan's ride changed on another device while saving. Try again.";
    }
    return (
      planSaveTooLargeMessage(error) ?? "Failed to update plan — try again."
    );
  }

  async function handleUpdatePlan(eraseRideId?: string) {
    if (!activePlan) return;
    setSavePlanSaving(true);
    setUpdatePlanError(null);
    setRideNotes([]);
    try {
      await saveActivePlan(activePlan, eraseRideId);
      setRideConflict(null);
    } catch (error) {
      setRideConflict(error instanceof RideConflictError ? error : null);
      if (error instanceof RideConflictError) return;
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      if (status === 404) {
        // Plan was deleted externally — clear it and let the user save as new
        const { is_public } = activePlan;
        setActivePlan(null);
        // The form is now an unsaved plan: its assistant chat moves with it.
        planGone();
        setSavePlanPublic(is_public);
        setSavePlanError("This plan no longer exists — save it as a new plan.");
        setSavePlanOpen(true);
      } else {
        setUpdatePlanError(updateErrorText(error));
      }
    } finally {
      setSavePlanSaving(false);
    }
  }

  function buildShareUrl() {
    return planShareUrl(activePlan!.id);
  }

  function copyShareUrl() {
    navigator.clipboard.writeText(buildShareUrl()).catch(() => {});
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2000);
  }

  function handleShare() {
    if (!activePlan) return;
    if (activePlan.is_public && form.rwgpsRouteId) {
      copyShareUrl();
    } else {
      setShareModalOpen(true);
    }
  }

  async function handleShareMakePublic() {
    if (!activePlan) return;
    try {
      const { plan } = await updateRacePlan(activePlan.id, { is_public: true });
      setActivePlan(plan);
    } catch {
      // Ignore update error — still copy the URL.
    }
    copyShareUrl();
    setShareModalOpen(false);
  }

  // Restore GPX from IndexedDB on mount (large files don't fit in localStorage).
  // Skip when ?example is present — the example loader will supply the track,
  // and letting IDB restore race against it would overwrite the correct GPX.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("example")) return;
    if (form.rwgpsRouteId) return;
    loadGpx()
      .then((record) => {
        if (!record) return;
        setGpxFileName(record.fileName);
        setGpxLoading(true);
        setTimeout(() => {
          try {
            setGpxTrack(parseGpx(record.xml));
            setGpxWaypoints(parseGpxWaypoints(record.xml));
            setGpxSurface(extractSurfaceFromXml(record.xml));
          } catch {
            // Stored file is corrupt — silently drop it.
            clearGpx().catch(() => {});
            setGpxFileName(null);
          } finally {
            setGpxLoading(false);
          }
        }, 0);
      })
      .catch(() => {
        /* IDB unavailable — no-op */
      });
    // Run once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const {
    user,
    authLoading,
    flagsLoading,
    userSettings,
    updateUserSettings,
    enableRealtimeView,
    realtimeUserId,
    enableAiAssistant,
    enableGooglePlaces,
  } = useAppSettings();
  const { login, logout } = useAuth();
  const isPhone = usePhoneScreen();
  const [descExpanded, setDescExpanded] = useState(false);
  /** Race Sheet totals: on a phone, drop the seconds once there are minutes. */
  const fmtDur = (h: number, mode?: "full") =>
    mode === "full"
      ? formatHours(h, mode)
      : isPhone && Math.abs(h) >= 1 / 60
        ? formatHours(h).replace(/ \d+s$/, "")
        : formatHours(h);
  const { setSelectedTypes, setRadiusM } = React.useContext(AmenityContext);

  // Not before the flag is known, or a reload on the Realtime tab would leave it.
  useEffect(() => {
    if (!flagsLoading && !enableRealtimeView && activeTab === "realtime") {
      setActiveTab("course");
    }
  }, [flagsLoading, enableRealtimeView, activeTab]);
  // Fetch the tab's code once the page has settled: a ride may be opened for
  // the first time with no signal.
  useEffect(() => {
    if (!enableRealtimeView) return;
    const load = () => void loadRealtimeTab().catch(() => {});
    const timer = setTimeout(load, 1000);
    window.addEventListener("online", load);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", load);
    };
  }, [enableRealtimeView]);
  const tabBarRef = useRef<HTMLDivElement>(null);
  useActiveTabInView(tabBarRef, activeTab, enableRealtimeView);
  // The Realtime tab hides everything above the tab bar. Start it at the top,
  // and keep the bar in place when leaving, or it would jump down the page.
  const rideBarTopRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const barTop = () => tabBarRef.current?.getBoundingClientRect().top ?? 0;
    if (activeTab === "realtime") {
      window.scrollTo(0, 0);
      rideBarTopRef.current = barTop();
    } else if (rideBarTopRef.current !== null) {
      window.scrollBy(0, barTop() - rideBarTopRef.current);
      rideBarTopRef.current = null;
    }
  }, [activeTab]);

  // ── AI planning assistant (per-account flag) ──────────────────────────────
  const [assistantOpen, setAssistantOpen] = useState(false);
  // The panel (and the SDK chunk) loads on first open, then stays mounted so
  // the chat survives minimizing or closing it.
  const [assistantLoaded, setAssistantLoaded] = useState(false);
  // A reply arrived while the panel was hidden: a dot on the chat button.
  const [assistantUnread, setAssistantUnread] = useState(false);
  const assistantLauncherRef = useRef<HTMLButtonElement>(null);
  // Undo lasts only while the plan is still exactly what the edit produced.
  const [aiUndo, setAiUndo] = useState<{
    before: CourseFormState;
    after: CourseFormState;
  } | null>(null);
  useEffect(() => {
    if (!enableAiAssistant) {
      setAssistantOpen(false);
      setAssistantUnread(false);
      setAiUndo(null);
    }
  }, [enableAiAssistant]);
  /** What new assistant chats start with. */
  const assistantDefaults = useMemo(
    () => ({
      model: userSettings.aiModel ?? DEFAULT_MODEL,
      effort: userSettings.aiEffort ?? DEFAULT_EFFORT,
    }),
    [userSettings.aiModel, userSettings.aiEffort],
  );
  const openAssistant = () => {
    setAssistantLoaded(true);
    setAssistantOpen(true);
    setAssistantUnread(false);
  };
  /** Minimize and Close both hide the panel; focus goes back to the chat button. */
  const hideAssistant = useCallback(() => {
    setAssistantOpen(false);
    requestAnimationFrame(() => assistantLauncherRef.current?.focus());
  }, []);
  // One saved assistant chat per plan, and the privacy clean-up around it.
  const {
    chatKey,
    chatEpoch,
    newUnsavedPlan,
    openSavedPlan,
    planSaved,
    planGone,
  } = useAssistantChats(user?.id ?? null, activePlan?.id ?? null, !authLoading);
  // Signing out deletes saved chats and the API key: now, and again once
  // the panel has gone (useAssistantChats), in case a reply saved meanwhile.
  // It also deletes this device's rides, so times not sent yet are asked about
  // first.
  const rideOwner = user?.id ?? realtimeUserId;
  const [unsentOnSignOut, setUnsentOnSignOut] = useState(0);
  const finishSignOut = useCallback(() => {
    setUnsentOnSignOut(0);
    if (rideOwner) forgetRides(rideOwner);
    forgetAssistantData();
    logout();
  }, [logout, rideOwner]);
  const signOut = useCallback(() => {
    const unsent = rideOwner ? unsentCount(rideOwner) : 0;
    if (unsent > 0) setUnsentOnSignOut(unsent);
    else finishSignOut();
  }, [finishSignOut, rideOwner]);

  // Keep AmenityContext in sync when settings load/update from DB.
  useEffect(() => {
    if (userSettings.stopTypes?.length)
      setSelectedTypes(new Set(userSettings.stopTypes));
    if (userSettings.stopRadiusM != null) setRadiusM(userSettings.stopRadiusM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    // Join to a stable string so array identity doesn't cause infinite loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    userSettings.stopTypes?.join(","),
    userSettings.stopRadiusM,
  ]);

  // Persist form to localStorage, debounced so fast typing (notes, description)
  // doesn't serialize and write the entire form on every keystroke.
  const formPersistRef = useRef(form);
  formPersistRef.current = form;
  useEffect(() => {
    const timer = setTimeout(() => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(stripIntermediateStopDistance(formPersistRef.current)),
      );
    }, 500);
    return () => clearTimeout(timer);
  }, [form]);

  // Save at once when the page is hidden or closed: phones often kill a
  // background tab without warning, and neither the 500 ms write above nor a
  // DraftTextarea's pause would have run yet. flushSync applies pending text
  // to the form (and so to formPersistRef) before the write.
  useEffect(() => {
    const saveNow = () => {
      flushSync(() => flushAllDrafts());
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(stripIntermediateStopDistance(formPersistRef.current)),
      );
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveNow();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", saveNow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", saveNow);
    };
  }, []);

  // Persist active plan reference to localStorage so "Update" works across reloads
  useEffect(() => {
    if (activePlan) {
      localStorage.setItem(ACTIVE_PLAN_KEY, JSON.stringify(activePlan));
    } else {
      localStorage.removeItem(ACTIVE_PLAN_KEY);
    }
  }, [activePlan]);

  const update = (patch: Partial<CourseFormState>) =>
    setForm((prev) => ({ ...prev, ...patch }));

  const requestUnitSystemChange = useCallback(
    (next: UnitSystem) => {
      if (next === form.unitSystem) return;
      setPendingUnitSystem(next);
    },
    [form.unitSystem],
  );

  const handleConvertUnitSystem = useCallback(() => {
    if (!pendingUnitSystem) return;
    setForm((prev) => convertCourseUnitValues(prev, pendingUnitSystem));
    setPendingUnitSystem(null);
  }, [pendingUnitSystem]);

  const handleKeepUnitSystemValues = useCallback(() => {
    if (!pendingUnitSystem) return;
    setForm((prev) => ({ ...prev, unitSystem: pendingUnitSystem }));
    setPendingUnitSystem(null);
  }, [pendingUnitSystem]);

  const handleReset = useCallback(() => {
    newUnsavedPlan();
    setForm(INITIAL_FORM);
    setResult(null);
    setApiError(null);
    setTouched(new Set());
    setActivePlan(null);
    setMapNavTarget(null);
    setMapZoomTarget(null);
    setGpxTrack(null);
    setGpxWaypoints([]);
    setRwgpsPois([]);
    setRwgpsCoursePoints([]);
    setGpxSurface(null);
    setGpxFileName(null);
    setGpxLoading(false);
    setRwgpsRestorePending(null);
    setGpxMissingWarning(null);
    setGpxProfiles(null);
    setHourlyWeather(null);
    setCityLabels([]);
    setCityFetching([]);
    setGpxStartCity(null);
    if (gpxFileRef.current) gpxFileRef.current.value = "";
    clearGpx().catch(() => {
      /* IDB unavailable */
    });
  }, [newUnsavedPlan]);

  const handleConfirmReset = useCallback(() => {
    handleReset();
    setConfirmResetOpen(false);
  }, [handleReset]);

  const handleCancelReset = useCallback(() => {
    setConfirmResetOpen(false);
  }, []);

  // Every place label the course uses now: its start, then each split end.
  const autoNameLabelsInUse = useCallback(
    (): (string | null)[] => [
      gpxStartCity,
      ...form.segments.flatMap((seg, si) =>
        seg.splits.map((_, sj) => cityLabels[si]?.[sj] ?? null),
      ),
    ],
    [form.segments, cityLabels, gpxStartCity],
  );

  const commitAutoNames = useCallback(
    (
      items: AutoNameItem[],
      selectedIds: Set<string>,
      settings: AutoNameSettings,
    ) => {
      setAutoNameUndo({
        snapshot: snapshotNames(form),
        count: selectedIds.size,
      });
      setForm(
        applyAutoNames(
          form,
          items,
          selectedIds,
          settings,
          autoNameLabelsInUse(),
        ),
      );
      setOutdatedAutoNames([]);
      setAutoNameOpen(false);
    },
    [form, autoNameLabelsInUse],
  );

  const handleAutoName = useCallback(() => setAutoNameOpen(true), []);

  // ── Quick Setup ──
  const quickSetupCurrentEnd = useMemo(() => planEnd(form), [form]);
  // Snapping waypoints to the track is only worth doing while the dialog is open.
  const quickSetupRoutePoints = useMemo(
    () =>
      quickSetupOpen
        ? collectRoutePoints(
            gpxTrack,
            {
              coursePoints: rwgpsCoursePoints,
              waypoints: gpxWaypoints,
              pois: rwgpsPois,
            },
            form.unitSystem,
          )
        : [],
    [
      quickSetupOpen,
      gpxTrack,
      rwgpsCoursePoints,
      gpxWaypoints,
      rwgpsPois,
      form.unitSystem,
    ],
  );

  const applyQuickSetup = useCallback(
    (result: QuickSetupResult) => {
      setForm((prev) => {
        const built = buildQuickSetupSegments(result.segments, {
          mode: prev.mode,
          startAt: result.startAt,
          sleep: result.sleep,
          skipLastSleep: result.skipLastSleep,
          transitMinutes: result.transitMinutes,
        });
        const segments =
          result.action === "append" ? [...prev.segments, ...built] : built;
        return { ...prev, segmentCount: String(segments.length), segments };
      });
      setQuickSetupOpen(false);
      updateUserSettings({ quickSetup: result.prefs }).catch((error) =>
        console.warn("[user_settings] Quick Setup choices not synced:", error),
      );
      if (result.openAutoName) setAutoNameOpen(true);
    },
    [updateUserSettings],
  );

  const handleQuickSetupBuild = useCallback(
    (result: QuickSetupResult) => {
      if (result.action === "replace" && planContents(form).hasDistances)
        setQuickSetupPending(result);
      else applyQuickSetup(result);
    },
    [form, applyQuickSetup],
  );

  const quickSetupReplaceMessage = useMemo(() => {
    if (!quickSetupPending) return "";
    const c = planContents(form);
    const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
    const lost = [
      c.names > 0 ? n(c.names, "name") : null,
      c.stops > 0 ? n(c.stops, "stop") : null,
    ].filter(Boolean);
    return (
      `This replaces ${n(c.segments, "segment")} and ${n(c.splits, "split")}` +
      (lost.length ? `, with their ${lost.join(" and ")}` : "") +
      ", and any pace or time you set on them. To keep them, go back and choose “Add after current plan”."
    );
  }, [quickSetupPending, form]);

  const handleLoadExample = useCallback(
    (example: CourseFormState, gpxUrl?: string) => {
      // Plans and files come from outside: make their Auto-Name fields safe.
      setForm(stripIntermediateStopDistance(sanitizeLoadedAutoName(example)));
      // A new plan in the form: a new chat (handleLoadRacePlan then picks the
      // saved plan's chat).
      newUnsavedPlan();
      setAutoNameUndo(null);
      setAutoNameDismissed(null);
      setOutdatedAutoNames([]);
      setResult(null);
      setApiError(null);
      setTouched(new Set());
      setActivePlan(null);
      setRideNotes([]);

      if (!gpxUrl) {
        setRwgpsRestorePending(example.rwgpsRouteId ?? null);
        setGpxTrack(null);
        setGpxWaypoints([]);
        setRwgpsPois([]);
        setRwgpsCoursePoints([]);
        setGpxFileName(null);
        setGpxSurface(null);
        setGpxMissingWarning(null);
        clearGpx().catch(() => {});
        if (gpxFileRef.current) gpxFileRef.current.value = "";
        return;
      }

      // Derive the display filename from the URL (strip path and extension)
      const displayName =
        gpxUrl
          .split("/")
          .pop()
          ?.replace(/\.gpx$/i, "") ?? "example";
      setGpxFileName(displayName);
      setGpxLoading(true);
      setRwgpsRestorePending(null);
      setGpxTrack(null);
      setGpxWaypoints([]);
      setRwgpsPois([]);
      setRwgpsCoursePoints([]);
      setGpxSurface(null);
      setGpxMissingWarning(null);

      fetch(gpxUrl)
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch GPX (${res.status})`);
          return res.text();
        })
        .then((xml) => {
          setTimeout(() => {
            try {
              setGpxTrack(parseGpx(xml));
              setGpxWaypoints(parseGpxWaypoints(xml));
              setGpxSurface(extractSurfaceFromXml(xml));
              setForm((prev) => ({ ...prev, rwgpsRouteId: null }));
              saveGpx(displayName, xml).catch(() => {});
            } catch (err: unknown) {
              const msg =
                err instanceof Error ? err.message : "Invalid GPX file";
              setApiError(msg);
              setGpxFileName(null);
            } finally {
              setGpxLoading(false);
            }
          }, 0);
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : "Failed to load GPX";
          setApiError(msg);
          setGpxFileName(null);
          setGpxLoading(false);
        });
    },
    [newUnsavedPlan],
  );

  // Auto-load an example on first mount when ?example_name=<url_name> is present.
  // Runs once; the ESLint disable is intentional — handleLoadExample is stable.
  useEffect(() => {
    const name = new URLSearchParams(window.location.search).get("example");
    if (!name) return;
    const entry = EXAMPLES.find((e) => e.url_name === name);
    if (!entry) {
      // Unknown example — just clean the param.
      const url = new URL(window.location.href);
      url.searchParams.delete("example");
      window.history.replaceState({}, "", url.toString());
      return;
    }
    // Check if the current form (from localStorage) has meaningful user data.
    const dirty =
      form.segments.length > 1 ||
      (form.name?.trim() || "Course") !== "Course" ||
      form.segments.some(
        (seg) =>
          seg.splits.some((split) => split.distance.trim() !== "") ||
          (seg.name?.trim() ?? "") !== "",
      );
    if (dirty) {
      setPendingExampleLoad({ form: entry.form, gpxUrl: entry.gpxUrl });
      setConfirmExampleOpen(true);
    } else {
      handleLoadExample(entry.form, entry.gpxUrl);
      // Keep the ?example= param so the URL remains shareable.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-load a race plan on first mount when ?race_plan=<id> is present.
  // Only runs when SERVER_FUNCTIONS_ENABLED; shows a warning on 404/forbidden.
  useEffect(() => {
    if (!SERVER_FUNCTIONS_ENABLED) return;
    const params = new URLSearchParams(window.location.search);
    const planId = params.get("race_plan");
    if (!planId) return;
    // Remove the param from the URL immediately (before async fetch).
    const url = new URL(window.location.href);
    url.searchParams.delete("race_plan");
    window.history.replaceState({}, "", url.toString());
    getRacePlan(planId)
      .then((full) => {
        const loadedForm = full.payload as CourseFormState;
        const { id, user_id, name, is_public, created_at, updated_at } = full;
        handleLoadRacePlan(loadedForm, {
          id,
          user_id,
          name,
          is_public,
          created_at,
          updated_at,
        });
      })
      .catch((err: unknown) => {
        const status = (err as { response?: { status?: number } })?.response
          ?.status;
        if (status === 404 || status === 403) {
          setGpxMissingWarning(
            `Race plan not found. It may have been deleted or is not public.`,
          );
        } else {
          setGpxMissingWarning(
            `Could not load the shared race plan. Please try again later.`,
          );
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Derived dirty flag — true when the form has meaningful user data that
  // would be lost if an example is loaded without warning.
  const isFormDirty = useMemo(
    () =>
      gpxTrack !== null ||
      form.segments.length > 1 ||
      (form.name?.trim() || "Course") !== "Course" ||
      form.segments.some(
        (seg) =>
          seg.splits.some((split) => split.distance.trim() !== "") ||
          (seg.name?.trim() ?? "") !== "",
      ),
    [form, gpxTrack],
  );

  /** True when the loaded plan has unsaved local changes. */
  const isPlanDirty = useMemo(() => {
    if (!activePlan) return false;
    const clean = loadPlanCleanState(activePlan.id);
    if (clean === null) return false;
    return (
      canonicalizePlanForDirtyCheck(form) !==
      normalizePlanCleanState(clean, form)
    );
  }, [activePlan, form]);

  // After loading a plan, snapshot the actually-committed form state as clean.
  // This avoids false "dirty" when post-load normalization changes form shape.
  useEffect(() => {
    const pendingPlanId = pendingLoadedPlanCleanSnapshotRef.current;
    if (!pendingPlanId || activePlan?.id !== pendingPlanId) return;
    savePlanCleanState(pendingPlanId, form);
    pendingLoadedPlanCleanSnapshotRef.current = null;
  }, [activePlan, form]);

  // Guard that intercepts example loads when the form has data.
  const handleLoadExampleGuarded = useCallback(
    (example: CourseFormState, gpxUrl?: string, urlName?: string) => {
      if (isFormDirty) {
        setPendingExampleLoad({ form: example, gpxUrl, urlName });
        setConfirmExampleOpen(true);
      } else {
        handleLoadExample(example, gpxUrl);
        if (urlName) {
          const url = new URL(window.location.href);
          url.searchParams.set("example", urlName);
          window.history.replaceState({}, "", url.toString());
        }
      }
    },
    [isFormDirty, handleLoadExample],
  );

  const handleConfirmLoadExample = useCallback(() => {
    if (pendingExampleLoad) {
      handleLoadExample(pendingExampleLoad.form, pendingExampleLoad.gpxUrl);
      if (pendingExampleLoad.urlName) {
        const url = new URL(window.location.href);
        url.searchParams.set("example", pendingExampleLoad.urlName);
        window.history.replaceState({}, "", url.toString());
      }
      // Keep the ?example= param so the URL remains shareable.
    }
    setConfirmExampleOpen(false);
    setPendingExampleLoad(null);
    setExamplesOpen(false);
  }, [pendingExampleLoad, handleLoadExample]);

  const handleCancelLoadExample = useCallback(() => {
    setConfirmExampleOpen(false);
    setPendingExampleLoad(null);
  }, []);

  const handleExport = useCallback(async () => {
    // Embed the current GPX filename so an import on the same browser can
    // attempt to restore the file from IndexedDB.
    const strippedForm = stripIntermediateStopDistance(form);
    const exportData = gpxFileName
      ? { ...strippedForm, gpxFileName }
      : { ...strippedForm, gpxFileName: undefined };
    const json = JSON.stringify(exportData, null, 2);
    const blob = new Blob([json], { type: "application/json" });

    if ("showOpenFilePicker" in self) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: `pacing-${new Date().toISOString().slice(0, 10)}.json`,
          startIn: "downloads",
          types: [
            {
              description: "JSON File",
              accept: { "application/json": [".json"] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      } catch (err) {
        // User cancelled the save dialog — do nothing.
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Unexpected API error — fall through to legacy download.
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pacing-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [form, gpxFileName]);

  const handleImport = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result as string) as CourseFormState;
          handleLoadExample(parsed);
          setGpxMissingWarning(null);

          if (parsed.rwgpsRouteId) {
            setRwgpsRestorePending(parsed.rwgpsRouteId);
            return;
          }

          const embeddedName = parsed.gpxFileName;
          if (!embeddedName) return;

          // Try to restore the GPX from IndexedDB by filename.
          loadGpx(embeddedName)
            .then((record) => {
              if (record) {
                // Found the named file — restore it.
                setGpxFileName(record.fileName);
                setGpxLoading(true);
                setTimeout(() => {
                  try {
                    setGpxTrack(parseGpx(record.xml));
                    setGpxWaypoints(parseGpxWaypoints(record.xml));
                    setGpxSurface(extractSurfaceFromXml(record.xml));
                    // Update the "current" key so the GPX survives a page refresh.
                    saveGpx(record.fileName, record.xml).catch(() => {});
                  } catch {
                    setGpxFileName(null);
                    setGpxMissingWarning(
                      `This export included a GPX file “${embeddedName}” but it could not be loaded. Re-upload the file.`,
                    );
                  } finally {
                    setGpxLoading(false);
                  }
                }, 0);
              } else {
                // No record stored under that filename in this browser., or it’s a different file.
                setGpxMissingWarning(
                  `This export included a GPX file “${embeddedName}” but it is no longer stored in this browser. Re-upload the file.`,
                );
              }
            })
            .catch(() => {
              setGpxMissingWarning(
                `This export included a GPX file “${embeddedName}” but it could not be loaded. Re-upload the file.`,
              );
            });
        } catch {
          setApiError("Invalid JSON file.");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    },
    [handleLoadExample],
  );

  /**
   * Load a race plan from the database.  Mirrors the same GPX-restore logic as
   * handleImport: calls handleLoadExample (which handles RWGPS route restore and
   * state clearing), then restores activePlan and, if the plan has a named local
   * GPX file, tries to reload it from IndexedDB.
   */
  const handleLoadRacePlan = useCallback(
    (loadedForm: CourseFormState, plan: RacePlanSummary) => {
      handleLoadExample(loadedForm);
      // handleLoadExample clears activePlan; restore it after.
      setActivePlan(plan);
      openSavedPlan(plan.id);
      // Snapshot clean state after the loaded form is committed.
      pendingLoadedPlanCleanSnapshotRef.current = plan.id;

      // RWGPS route: handleLoadExample already called setRwgpsRestorePending.
      if (loadedForm.rwgpsRouteId) return;

      const embeddedName = loadedForm.gpxFileName;
      if (!embeddedName) return;

      // Try to restore the GPX from IndexedDB by filename.
      loadGpx(embeddedName)
        .then((record) => {
          if (record) {
            setGpxFileName(record.fileName);
            setGpxLoading(true);
            setTimeout(() => {
              try {
                setGpxTrack(parseGpx(record.xml));
                setGpxWaypoints(parseGpxWaypoints(record.xml));
                setGpxSurface(extractSurfaceFromXml(record.xml));
                saveGpx(record.fileName, record.xml).catch(() => {});
              } catch {
                setGpxFileName(null);
                setGpxMissingWarning(
                  `This plan included a GPX file "${embeddedName}" but it could not be loaded. Re-upload the file.`,
                );
              } finally {
                setGpxLoading(false);
              }
            }, 0);
          } else {
            setGpxMissingWarning(
              `This plan included a GPX file "${embeddedName}" but it is no longer stored in this browser. Re-upload the file.`,
            );
          }
        })
        .catch(() => {
          setGpxMissingWarning(
            `This plan included a GPX file "${embeddedName}" but it could not be loaded. Re-upload the file.`,
          );
        });
    },
    [handleLoadExample, openSavedPlan],
  );

  const handleGpxLoad = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      // Show loading state immediately with the filename
      const displayName = file.name.replace(/\.gpx$/i, "");
      setGpxFileName(displayName);
      setGpxLoading(true);
      setApiError(null);
      setGpxTrack(null);
      setGpxWaypoints([]);
      setRwgpsPois([]);
      setRwgpsCoursePoints([]);
      setGpxSurface(null);
      const reader = new FileReader();
      reader.onload = () => {
        const xml = reader.result as string;
        // Yield to the browser so the loading banner renders before
        // the synchronous (potentially heavy) parse blocks the main thread.
        setTimeout(() => {
          try {
            const track = parseGpx(xml);
            setGpxTrack(track);
            setGpxWaypoints(parseGpxWaypoints(xml));
            setGpxSurface(extractSurfaceFromXml(xml));
            setApiError(null);
            setGpxMissingWarning(null);
            setRwgpsRestorePending(null);
            setForm((prev) => ({ ...prev, rwgpsRouteId: null }));
            // Auto-detect timezone from the track's first point.
            const detectedTz = tzlookup(track[0].lat, track[0].lon);
            if (detectedTz) update({ timezone: detectedTz });
            // Persist to IDB so the GPX survives a page reload.
            saveGpx(displayName, xml).catch(() => {
              /* IDB unavailable */
            });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : "Invalid GPX file";
            setApiError(msg);
            setGpxFileName(null);
          } finally {
            setGpxLoading(false);
          }
        }, 0);
      };
      reader.readAsText(file);
      e.target.value = "";
    },
    [],
  );

  const handleGpxClear = useCallback(() => {
    setGpxTrack(null);
    setGpxWaypoints([]);
    setRwgpsPois([]);
    setRwgpsCoursePoints([]);
    setGpxSurface(null);
    setGpxFileName(null);
    setGpxLoading(false);
    setRwgpsRestorePending(null);
    setGpxMissingWarning(null);
    setForm((prev) => ({ ...prev, rwgpsRouteId: null }));
    if (gpxFileRef.current) gpxFileRef.current.value = "";
    clearGpx().catch(() => {
      /* IDB unavailable */
    });
  }, []);

  /** Load GPX track points directly (from RideWithGPS API) without a file. */
  const handleGpxLoadDirect = useCallback(
    (
      track: import("../types").GpxTrackPoint[],
      routeName: string,
      routeId: number,
      pois?: GpxWaypoint[],
      coursePoints?: GpxWaypoint[],
    ) => {
      if (track.length === 0) {
        setGpxLoading(false);
        setApiError(
          `RideWithGPS route ${routeId} did not include track points, so it cannot be mapped.`,
        );
        setGpxMissingWarning(
          `RideWithGPS route ${routeId} has no track points available. Try another route or export/import as GPX.`,
        );
        return;
      }
      setGpxFileName(routeName);
      setGpxTrack(track);
      setGpxWaypoints([]);
      setRwgpsPois(pois ?? []);
      setRwgpsCoursePoints(coursePoints ?? []);
      setGpxSurface("unknown");
      setGpxLoading(false);
      setApiError(null);
      setGpxMissingWarning(null);
      setRwgpsRestorePending(null);
      setForm((prev) => {
        const totalKm = track[track.length - 1]?.cumDist ?? 0;
        const totalUserDist =
          prev.unitSystem === "imperial" ? totalKm / 1.60934 : totalKm;
        const withRouteId = { ...prev, rwgpsRouteId: routeId };
        return hydrateDistancesFromTrackIfEmpty(withRouteId, totalUserDist);
      });
      clearGpx().catch(() => {
        /* IDB unavailable */
      });
      if (track.length > 0) {
        const detectedTz = tzlookup(track[0].lat, track[0].lon);
        if (detectedTz) update({ timezone: detectedTz });
      }
    },
    [],
  );

  useEffect(() => {
    const routeId = form.rwgpsRouteId;
    if (!routeId || gpxTrack) return;
    // Server functions are disabled — cannot authenticate with RideWithGPS.
    // Clear the stored route id so the stale reference doesn't keep triggering.
    if (!SERVER_FUNCTIONS_ENABLED) {
      setForm((prev) => ({ ...prev, rwgpsRouteId: null }));
      return;
    }
    if (rwgpsRestoreInFlightRef.current === routeId) return;

    const token = getRwgpsToken();
    if (!token) {
      setGpxLoading(false);
      setRwgpsRestorePending(routeId);
      setGpxMissingWarning(
        `This course references RideWithGPS route ${routeId}. Connect RideWithGPS and select the route to load it.`,
      );
      setGpxSearchOpen(true);
      return;
    }

    let cancelled = false;
    rwgpsRestoreInFlightRef.current = routeId;
    setGpxLoading(true);
    fetchRwgpsRouteById(token, routeId)
      .then((detail) => {
        if (cancelled) return;
        handleGpxLoadDirect(
          detail.track,
          detail.name,
          detail.id,
          detail.pois,
          detail.coursePoints,
        );
      })
      .catch(() => {
        if (cancelled) return;
        setRwgpsRestorePending(routeId);
        setGpxMissingWarning(
          `Could not auto-load RideWithGPS route ${routeId}. Reconnect RideWithGPS and select the route to continue.`,
        );
        setGpxSearchOpen(true);
      })
      .finally(() => {
        rwgpsRestoreInFlightRef.current = null;
        if (!cancelled) {
          setGpxLoading(false);
        }
      });

    return () => {
      cancelled = true;
      rwgpsRestoreInFlightRef.current = null;
    };
  }, [form.rwgpsRouteId, gpxTrack, handleGpxLoadDirect]);

  const sLabel = speedLabel(form.unitSystem);
  const dLabel = distanceLabel(form.unitSystem);
  const totalSplitCount = useMemo(
    () =>
      form.segments.reduce(
        (sum, seg) => sum + (seg.nullified ? 0 : seg.splits.length),
        0,
      ),
    [form.segments],
  );
  const fmtInTz = formatIsoInTzShort;
  const courseEndTz = useMemo(() => {
    if (!result || result.segment_details.length === 0) return null;
    const lastSeg = result.segment_details[result.segment_details.length - 1];
    if (!lastSeg || lastSeg.split_details.length === 0) return null;
    return lastSeg.split_details[lastSeg.split_details.length - 1].end_timezone;
  }, [result]);
  const rideOnlyTotals = useMemo(() => {
    if (!result) {
      return { distance: 0, movingH: 0, activeH: 0 };
    }
    return result.segment_details.reduce(
      (acc, seg, idx) => {
        if (!seg || form.segments[idx]?.nullified) return acc;
        return {
          distance: acc.distance + seg.distance,
          movingH: acc.movingH + seg.moving_time_hours,
          activeH: acc.activeH + seg.active_time_hours,
        };
      },
      { distance: 0, movingH: 0, activeH: 0 },
    );
  }, [form.segments, result]);

  // Stable string key from split distances only — doesn't change when unrelated
  // fields (rest stop, speed, etc.) are edited, so profiles aren't recomputed
  // on every keystroke in those fields.
  const splitDistancesKey = useMemo(
    () =>
      form.segments
        .map((seg) => seg.splits.map((sp) => sp.distance).join(","))
        .join("|"),
    [form.segments],
  );

  const [gpxProfiles, setGpxProfiles] = useState<SplitGpxProfile[][] | null>(
    null,
  );

  // The route and distances the last profiling run was for, whether or not it
  // worked: until it matches the plan, timezones and pacing may be out of date.
  const [profiledFor, setProfiledFor] = useState<{
    track: GpxTrackPoint[];
    key: string;
  } | null>(null);
  const profileKey = `${form.unitSystem}|${form.mode}|${splitDistancesKey}`;
  const profilesPending =
    !!gpxTrack &&
    !!gpxSurface &&
    (profiledFor?.track !== gpxTrack || profiledFor.key !== profileKey);

  // How far each split's end can move: short of the next split's end (in
  // course order, across segments). Null for the last split.
  const moveEndMaxKms = useMemo<(number | null)[][] | null>(() => {
    if (!gpxProfiles) return null;
    const ends = gpxProfiles.flat().map((p) => p.endKm);
    let k = 0;
    return gpxProfiles.map((seg) => seg.map(() => ends[++k] ?? null));
  }, [gpxProfiles]);

  // ── Weather forecast state (lives here so it survives tab changes) ──
  const [hourlyWeather, setHourlyWeather] = useState<
    HourlyWeatherPoint[] | null
  >(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  // Clear stale weather whenever the result or GPX profiles change.
  useEffect(() => {
    setHourlyWeather(null);
  }, [result, gpxProfiles]);

  // Sunrise and sunset where the rider is when they happen. Worked out on the
  // device from the plan and route, so no forecast is needed.
  const sunriseSunset = useMemo<SunriseSunsetEntry[]>(() => {
    if (!gpxProfiles || !result || !gpxTrack) return [];
    return courseSunEvents(
      computeHourlyCoursePoints(
        result,
        gpxProfiles,
        gpxTrack,
        interpolateLatLon,
      ).map((p) => ({ ms: Date.parse(p.timeIso), lat: p.lat, lon: p.lon })),
    );
  }, [result, gpxProfiles, gpxTrack]);

  // Derive the per-split SplitWeatherPair[][] from hourly data (no re-fetch).
  const splitWeather = useMemo<(SplitWeatherPair | null)[][] | null>(() => {
    if (!hourlyWeather || !result) return null;
    const splitCounts = result.segment_details.map(
      (seg) => seg.split_details.length,
    );
    return deriveWeatherPairsFromHourly(
      hourlyWeather,
      result.segment_details.length,
      splitCounts,
    );
  }, [hourlyWeather, result]);

  // Whole-course wind direction + impact stats derived from all hourly samples.
  const courseWindStats = useMemo(() => {
    if (!hourlyWeather || hourlyWeather.length === 0) return null;
    const dirCounts = { N: 0, E: 0, S: 0, W: 0 };
    let headCount = 0,
      tailCount = 0,
      crossCount = 0,
      windBearingCount = 0;
    for (const pt of hourlyWeather) {
      const w = pt.weather;
      const dir = w.windDirection;
      if (dir >= 315 || dir < 45) dirCounts.N++;
      else if (dir < 135) dirCounts.E++;
      else if (dir < 225) dirCounts.S++;
      else dirCounts.W++;
      const profile = gpxProfiles?.[pt.segIdx]?.[pt.splitIdx];
      if (
        profile &&
        !(
          profile.startLat === profile.endLat &&
          profile.startLon === profile.endLon
        )
      ) {
        const φ1 = (profile.startLat * Math.PI) / 180;
        const φ2 = (profile.endLat * Math.PI) / 180;
        const Δλ = ((profile.endLon - profile.startLon) * Math.PI) / 180;
        const y = Math.sin(Δλ) * Math.cos(φ2);
        const x =
          Math.cos(φ1) * Math.sin(φ2) -
          Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
        const bearing = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
        const diff = (w.windDirection - bearing + 360) % 360;
        const angle = diff > 180 ? 360 - diff : diff;
        if (angle <= 45) headCount++;
        else if (angle >= 135) tailCount++;
        else crossCount++;
        windBearingCount++;
      }
    }
    const windTotal = dirCounts.N + dirCounts.E + dirCounts.S + dirCounts.W;
    return {
      windDir:
        windTotal > 0
          ? {
              N: Math.round((dirCounts.N / windTotal) * 100),
              E: Math.round((dirCounts.E / windTotal) * 100),
              S: Math.round((dirCounts.S / windTotal) * 100),
              W: Math.round((dirCounts.W / windTotal) * 100),
            }
          : null,
      windImpact:
        windBearingCount > 0
          ? {
              head: Math.round((headCount / windBearingCount) * 100),
              tail: Math.round((tailCount / windBearingCount) * 100),
              cross: Math.round((crossCount / windBearingCount) * 100),
            }
          : null,
    };
  }, [hourlyWeather, gpxProfiles]);

  // Course-level aggregated GPX grade stats (used in the course summary grid).
  const courseGpx = useMemo(() => {
    if (!gpxProfiles) return null;
    const allProfiles = gpxProfiles
      .flat()
      .filter((p): p is SplitGpxProfile => p != null);
    if (allProfiles.length === 0) return null;
    const bucketKeys = [
      "b2",
      "b4",
      "b6",
      "b8",
      "b10",
      "b12",
      "b14",
      "b16",
      "b18",
      "b18plus",
      "bn2",
      "bn4",
      "bn6",
      "bn8",
      "bn10",
      "bn12",
      "bn14",
      "bn16",
      "bn18",
      "bn18plus",
    ] as const;
    const totalDistKm = allProfiles.reduce(
      (sum, p) => sum + (p.endKm - p.startKm),
      0,
    );
    if (totalDistKm === 0) return null;
    const bucketSumKm = Object.fromEntries(
      bucketKeys.map((k) => [k, 0]),
    ) as Record<(typeof bucketKeys)[number], number>;
    for (const p of allProfiles) {
      const splitDistKm = p.endKm - p.startKm;
      for (const k of bucketKeys) {
        bucketSumKm[k] += (p.gradeBuckets[k] / 100) * splitDistKm;
      }
    }
    return {
      gradeBuckets: Object.fromEntries(
        bucketKeys.map((k) => [
          k,
          Math.round((bucketSumKm[k] / totalDistKm) * 100),
        ]),
      ) as Record<(typeof bucketKeys)[number], number>,
      minGradePct: Math.min(...allProfiles.map((p) => p.minGradePct)),
      maxGradePct: Math.max(...allProfiles.map((p) => p.maxGradePct)),
    };
  }, [gpxProfiles]);

  const weatherAvailable = useMemo(() => {
    if (!gpxProfiles || !result) return false;
    const maxForecast = new Date();
    maxForecast.setDate(maxForecast.getDate() + 16);
    // Show for past courses (historical API) and near-future courses (forecast API).
    // Only hide when the entire course starts beyond the 16-day forecast window.
    return new Date(result.start_time) <= maxForecast;
  }, [gpxProfiles, result]);

  const splitMetricsData = useMemo(() => {
    if (!result) return [];
    const hasGpxMetrics =
      (gpxProfiles?.flat().filter((p): p is SplitGpxProfile => p != null)
        .length ?? 0) > 0;
    const elevFactor = form.unitSystem === "imperial" ? 3.28084 : 1;
    let splitNo = 1;
    return result.segment_details.flatMap((seg, segIdx) =>
      seg.split_details.flatMap((split, splitIdx) => {
        const isTransitSegment =
          !!form.segments[segIdx]?.nullified || !!seg.nullified;
        if (isTransitSegment) return [];

        const profile = gpxProfiles?.[segIdx]?.[splitIdx] ?? null;
        const breakdown = splitDifficultyBreakdown(profile);
        const point = {
          splitNo,
          segIdx,
          splitIdx,
          segmentName:
            form.segments[segIdx]?.name?.trim() || `Segment ${segIdx + 1}`,
          splitName:
            split.name?.trim() ||
            form.segments[segIdx]?.splits[splitIdx]?.name?.trim() ||
            `Split ${splitIdx + 1}`,
          distance: split.distance,
          elevGain: hasGpxMetrics
            ? Math.max(0, Math.round((profile?.elevGainM ?? 0) * elevFactor))
            : null,
          elevLoss: hasGpxMetrics
            ? Math.max(0, Math.round((profile?.elevLossM ?? 0) * elevFactor))
            : null,
          climbScore: hasGpxMetrics ? breakdown.climb : null,
          technicalDescentScore: hasGpxMetrics
            ? breakdown.technicalDescent
            : null,
          variabilityScore: hasGpxMetrics ? breakdown.variability : null,
          difficulty: hasGpxMetrics ? breakdown.total : null,
        };
        splitNo += 1;
        return [point];
      }),
    );
  }, [form.segments, form.unitSystem, gpxProfiles, result]);

  const avgSplitElevation = useMemo(() => {
    if (!gpxProfiles || gpxProfiles.flat().length === 0) return null;
    if (splitMetricsData.length === 0) return null;
    const count = splitMetricsData.length;
    const totalGain = splitMetricsData.reduce(
      (sum, row) => sum + (row.elevGain ?? 0),
      0,
    );
    const totalLoss = splitMetricsData.reduce(
      (sum, row) => sum + (row.elevLoss ?? 0),
      0,
    );
    return {
      gain: Math.round(totalGain / count),
      loss: Math.round(totalLoss / count),
      unit: form.unitSystem === "imperial" ? "ft" : "m",
    };
  }, [form.unitSystem, gpxProfiles, splitMetricsData]);

  const avgSplitDifficulty = useMemo(() => {
    if (!gpxProfiles || gpxProfiles.flat().length === 0) return null;
    if (splitMetricsData.length === 0) return null;
    const count = splitMetricsData.length;
    const climb =
      splitMetricsData.reduce((sum, row) => sum + (row.climbScore ?? 0), 0) /
      count;
    const technicalDescent =
      splitMetricsData.reduce(
        (sum, row) => sum + (row.technicalDescentScore ?? 0),
        0,
      ) / count;
    const variability =
      splitMetricsData.reduce(
        (sum, row) => sum + (row.variabilityScore ?? 0),
        0,
      ) / count;
    const total =
      splitMetricsData.reduce((sum, row) => sum + (row.difficulty ?? 0), 0) /
      count;
    return {
      climb: Math.round(climb),
      technicalDescent: Math.round(technicalDescent),
      variability: Math.round(variability),
      total: Math.round(total),
    };
  }, [gpxProfiles, splitMetricsData]);

  const handleFetchWeather = useCallback(() => {
    if (!gpxProfiles || !result || !gpxTrack) return;

    const coords = computeHourlyCoursePoints(
      result,
      gpxProfiles,
      gpxTrack,
      interpolateLatLon,
    );
    if (coords.length === 0) return;

    setWeatherLoading(true);
    fetchHourlyCourseWeather(coords, (partial) => {
      setHourlyWeather(partial);
    })
      .then(({ points }) => {
        setHourlyWeather(points.length > 0 ? points : null);
        setWeatherLoading(false);
      })
      .catch(() => {
        setWeatherLoading(false);
      });
  }, [result, gpxProfiles, gpxTrack]);

  // Memoized — avoids re-running the 30k-point RDP on every render.
  const { bannerGainM, bannerLossM } = useMemo(() => {
    if (!gpxTrack) return { bannerGainM: 0, bannerLossM: 0 };
    const { gainM, lossM } = computeElevGainLoss(gpxTrack);
    return { bannerGainM: gainM, bannerLossM: lossM };
  }, [gpxTrack]);

  // Per-split cumulative distances in user units (null when no GPX).
  // Used by SplitForm to show "X of Y mi (Z mi left/over)" label.
  const splitCumulativeDists = useMemo<(number | null)[][] | null>(() => {
    if (!gpxTrack) return null;
    let offset = 0;
    return form.segments.map((seg) => {
      const segCums: number[] = [];
      if (form.mode === "target_distance") {
        for (const split of seg.splits) {
          const d = parseFloat(split.distance);
          segCums.push(isNaN(d) ? 0 : d);
        }
        const lastD = parseFloat(
          seg.splits[seg.splits.length - 1]?.distance ?? "0",
        );
        offset = isNaN(lastD) ? offset : lastD;
      } else {
        for (const split of seg.splits) {
          const d = parseFloat(split.distance);
          offset += isNaN(d) ? 0 : d;
          segCums.push(offset);
        }
      }
      return segCums;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpxTrack, form.unitSystem, form.mode, splitDistancesKey]);

  const gpxTotalDistUser = useMemo<number | null>(() => {
    if (!gpxTrack) return null;
    const km = gpxTrack[gpxTrack.length - 1].cumDist;
    return form.unitSystem === "imperial"
      ? Math.round((km / 1.60934) * 10) / 10
      : Math.round(km * 10) / 10;
  }, [gpxTrack, form.unitSystem]);

  // TZ auto-detected from the GPX track's first point.
  const detectedCourseTz = useMemo(
    () => (gpxTrack ? tzlookup(gpxTrack[0].lat, gpxTrack[0].lon) : null),
    [gpxTrack],
  );

  // Per-split distance status relative to the GPX total.
  // "over"       → this split's cumulative distance exceeds the GPX total (red)
  // "under-last" → last split/segment and total hasn't reached GPX total (yellow)
  // null         → no GPX loaded or within range
  const splitGpxStatuses = useMemo(
    () => routeDistances(form, gpxTrack).statuses,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gpxTrack, form.unitSystem, form.mode, splitDistancesKey, form.segments],
  );

  // Debounced profile computation — expensive (GPX slicing + tzlookup per split).
  // Runs 400 ms after the user stops editing distances.
  // When unitSystem or mode changes the old profiles are for a different GPX slice, so
  // clear them immediately (before the debounce fires) to avoid briefly showing stale values.
  const prevUnitSystemRef = useRef(form.unitSystem);
  const prevModeRef = useRef(form.mode);
  useEffect(() => {
    if (
      form.unitSystem !== prevUnitSystemRef.current ||
      form.mode !== prevModeRef.current
    ) {
      prevUnitSystemRef.current = form.unitSystem;
      prevModeRef.current = form.mode;
      setGpxProfiles(null);
    }
  }, [form.unitSystem, form.mode]);

  useEffect(() => {
    if (!gpxTrack || !gpxSurface) {
      setGpxProfiles(null);
      return;
    }
    const timer = setTimeout(() => {
      try {
        // In target_distance mode the split distances are cumulative course
        // markers; convert them to per-split chunk distances before slicing
        // the GPX track (mirrors normalizeSplitDistances in courseProcessor).
        let tdOffset = 0;
        const splitDistances = form.segments.map((seg) => {
          const raw = seg.splits.map((sp) => parseFloat(sp.distance) || 0);
          if (form.mode !== "target_distance") return raw;
          const markers = [tdOffset, ...raw];
          const chunks = raw.map((_, i) =>
            Math.max(0, markers[i + 1] - markers[i]),
          );
          tdOffset = raw[raw.length - 1] || tdOffset;
          return chunks;
        });
        setGpxProfiles(
          computeAllProfiles(
            gpxTrack,
            gpxSurface,
            splitDistances,
            form.unitSystem,
          ),
        );
      } catch {
        setGpxProfiles(null);
      }
      setProfiledFor({ track: gpxTrack, key: profileKey });
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpxTrack, gpxSurface, splitDistancesKey, form.unitSystem, form.mode]);

  // When gpxProfiles are (re)computed or the course timezone changes, propagate
  // the detected per-split endpoint timezones into the form. This mirrors the
  // auto-detection effect in SplitForm but runs at the course level so it fires
  // even when all segments are collapsed and SplitForm is not mounted.
  useEffect(() => {
    if (!gpxProfiles) return;
    const courseTz = form.timezone;
    setForm((prev) => {
      let anythingChanged = false;
      const nextSegments = prev.segments.map((seg, i) => {
        const segProfiles = gpxProfiles[i];
        if (!segProfiles) return seg;
        let segChanged = false;
        const nextSplits = seg.splits.map((split, j) => {
          if (split.tzManuallySet) return split; // user-controlled — hands off
          const detectedTz = segProfiles[j]?.endTimezone ?? null;
          if (detectedTz && detectedTz !== courseTz) {
            if (!split.differentTimezone || split.timezone !== detectedTz) {
              segChanged = true;
              return {
                ...split,
                differentTimezone: true,
                timezone: detectedTz,
              };
            }
          } else if (detectedTz === courseTz && split.differentTimezone) {
            segChanged = true;
            return { ...split, differentTimezone: false };
          }
          return split;
        });
        if (!segChanged) return seg;
        anythingChanged = true;
        return { ...seg, splits: nextSplits };
      });
      if (!anythingChanged) return prev;
      return { ...prev, segments: nextSegments };
    });
  }, [gpxProfiles, form.timezone]);

  // Per-split [startKm, endKm] boundaries in the GPX track.
  // Used by the GPX export modal to slice the raw track for each split.
  const splitBoundariesKm = useMemo<[number, number][][] | null>(() => {
    if (!gpxTrack) return null;
    const toKm = form.unitSystem === "imperial" ? 1.60934 : 1;
    let tdOffset = 0;
    let cumulativeKm = 0;
    return form.segments.map((seg) => {
      const raw = seg.splits.map((sp) => parseFloat(sp.distance) || 0);
      let chunks: number[];
      if (form.mode !== "target_distance") {
        chunks = raw;
      } else {
        const markers = [tdOffset, ...raw];
        chunks = raw.map((_, i) => Math.max(0, markers[i + 1] - markers[i]));
        tdOffset = raw[raw.length - 1] || tdOffset;
      }
      return chunks.map((d) => {
        const startKm = cumulativeKm;
        const endKm = cumulativeKm + d * toKm;
        cumulativeKm = endKm;
        return [startKm, endKm] as [number, number];
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpxTrack, form.unitSystem, form.mode, splitDistancesKey]);

  // City label queue
  // Runs 600 ms after splitBoundariesKm changes. Each uncached Nominatim
  // request is staggered 1000 ms apart to respect the 1 req/s policy.
  // A distance change > 8.047 km (~5 mi) invalidates that cell cached label.
  useEffect(() => {
    if (!splitBoundariesKm || !gpxTrack) {
      // GPX cleared -- wipe all city state and cancel any in-flight work.
      cityGenRef.current++;
      cityQueueRef.current = [];
      setCityLabels([]);
      setCityFetching([]);
      setGpxStartCity(null);
      lastFetchedKmRef.current = [];
      return;
    }

    // Fetch the start-of-course city once from the first track point.
    const startPoint = gpxTrack[0];
    const cachedStart = getCachedGeocode(startPoint.lat, startPoint.lon);
    if (cachedStart !== undefined) {
      setGpxStartCity(cachedStart);
    } else {
      reverseGeocode(startPoint.lat, startPoint.lon).then((label) => {
        setGpxStartCity(label);
      });
    }

    const timer = setTimeout(() => {
      // A new generation stops the previous run's loop. Its queue is dropped
      // and rebuilt from the current boundaries: anything it hadn't finished
      // still has no lastFetchedKm, so it is queued again here at the km it
      // now sits at, never left waiting or looked up at an old km.
      const gen = ++cityGenRef.current;
      const track = gpxTrackRef.current;
      if (!track) return;

      const toFetch: CityQueueItem[] = [];
      splitBoundariesKm.forEach((segBounds, si) => {
        segBounds.forEach(([, endKm], sj) => {
          const prevKm = lastFetchedKmRef.current[si]?.[sj] ?? null;
          if (prevKm === null || Math.abs(endKm - prevKm) > 8.047) {
            if (lastFetchedKmRef.current[si])
              lastFetchedKmRef.current[si][sj] = null;
            toFetch.push({ segIdx: si, splitIdx: sj, endKm });
          }
        });
      });

      cityQueueRef.current = toFetch;
      setCityFetching(
        splitBoundariesKm.map((segBounds, si) =>
          segBounds.map((_, sj) =>
            toFetch.some((q) => q.segIdx === si && q.splitIdx === sj),
          ),
        ),
      );
      if (toFetch.length === 0) return;
      setCityLabels((prev) => {
        const next = prev.map((r) => [...r]);
        for (const { segIdx: si, splitIdx: sj } of toFetch) {
          if (!next[si]) next[si] = [];
          next[si][sj] = null;
        }
        return next;
      });

      async function processCityQueue() {
        while (cityQueueRef.current.length > 0 && cityGenRef.current === gen) {
          const item = cityQueueRef.current.shift();
          if (!item) break;
          const { segIdx: si, splitIdx: sj, endKm } = item;
          const t = gpxTrackRef.current;
          if (!t) break;

          const coord = interpolateLatLon(t, endKm);
          const cached = coord
            ? getCachedGeocode(coord.lat, coord.lon)
            : undefined;
          const isNetwork = coord !== null && cached === undefined;

          // Rate-limit real network requests to ≤1 req/s (Nominatim policy).
          // lastNetworkRequestMsRef is shared across all concurrent processor
          // invocations: the check and update are in the same synchronous block
          // (no await between them), so JS's single-threaded model guarantees
          // no two processors can both pass the guard simultaneously.
          if (isNetwork) {
            const elapsed = Date.now() - lastNetworkRequestMsRef.current;
            if (elapsed < 1000) {
              await new Promise<void>((resolve) =>
                setTimeout(resolve, 1000 - elapsed),
              );
              if (cityGenRef.current !== gen) break;
            }
            lastNetworkRequestMsRef.current = Date.now();
          }

          let label: string | null = null;
          if (coord) {
            label =
              cached !== undefined
                ? cached
                : await reverseGeocode(coord.lat, coord.lon);
          }

          if (cityGenRef.current !== gen) break;

          // A failed lookup isn't recorded, so the next run tries it again.
          if (!lastFetchedKmRef.current[si]) lastFetchedKmRef.current[si] = [];
          lastFetchedKmRef.current[si][sj] = label ? endKm : null;

          setCityLabels((prev) => {
            const next = prev.map((r) => [...r]);
            if (!next[si]) next[si] = [];
            next[si][sj] = label;
            return next;
          });
          setCityFetching((prev) => {
            const next = prev.map((r) => [...r]);
            if (!next[si]) next[si] = [];
            next[si][sj] = false;
            return next;
          });
        }
      }

      processCityQueue();
    }, 600);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpxTrack, splitBoundariesKm, cityRetryNonce]);

  const cityLookupBusy = cityFetching.some((row) => row?.some(Boolean));
  // Places the course needs that have no label: its start and each split end.
  const missingPlaceCount = gpxTrack
    ? (gpxStartCity ? 0 : 1) +
      form.segments.reduce(
        (n, seg, si) =>
          n + seg.splits.filter((_, sj) => !cityLabels[si]?.[sj]).length,
        0,
      )
    : 0;
  const retryCityLookups = useCallback(
    () => setCityRetryNonce((n) => n + 1),
    [],
  );

  // Auto-names to offer again: checked once place lookups are done and the
  // plan has been still for a moment, so a half-made edit (labels not yet
  // re-aligned after a split is added) never raises the prompt.
  useEffect(() => {
    if (!form.autoName || !gpxStartCity || cityLookupBusy) {
      setOutdatedAutoNames([]);
      return;
    }
    const t = setTimeout(() => {
      setOutdatedAutoNames(
        findOutdatedAutoNames({ form, cityLabels, startCity: gpxStartCity }),
      );
    }, 1500);
    return () => clearTimeout(t);
  }, [form, cityLabels, gpxStartCity, cityLookupBusy]);
  const showAutoNamePrompt =
    outdatedAutoNames.length > 0 &&
    !autoNameOpen &&
    outdatedSignature(outdatedAutoNames) !== autoNameDismissed;
  const autoNameUndoAvailable =
    autoNameUndo !== null && snapshotFits(form, autoNameUndo.snapshot);
  const clearAutoNameUndo = useCallback(() => setAutoNameUndo(null), []);
  const currentOutdatedAutoNames = () =>
    gpxStartCity
      ? findOutdatedAutoNames({ form, cityLabels, startCity: gpxStartCity })
      : [];

  // ”€”€ Handlers ”€”€
  const splitHasDistanceValue = (distanceRaw: string): boolean => {
    const trimmed = distanceRaw.trim();
    if (!trimmed) return false;
    return !Number.isNaN(Number(trimmed));
  };

  const applySegmentCountChange = (raw: string) => {
    update({ segmentCount: raw });
    const n = parseInt(raw, 10);
    if (!isNaN(n) && n > 0) {
      const curr = form.segments;
      if (n > curr.length) {
        const extra: SegmentFormState[] = Array.from(
          { length: n - curr.length },
          makeDefaultSegment,
        );
        setForm((prev) => ({
          ...prev,
          segmentCount: raw,
          segments: [...prev.segments, ...extra],
        }));
      } else if (n < curr.length) {
        setForm((prev) => ({
          ...prev,
          segmentCount: raw,
          segments: prev.segments.slice(0, n),
        }));
      }
    }
  };

  const handleSegmentCountChange = (raw: string) => {
    const n = parseInt(raw, 10);
    if (!isNaN(n) && n > 0 && n < form.segments.length) {
      const removedSegments = form.segments.slice(n);
      const removedWithDistance = removedSegments
        .flatMap((seg) => seg.splits)
        .filter((split) => splitHasDistanceValue(split.distance)).length;
      if (removedWithDistance > 0) {
        setPendingSegmentCountRaw(raw);
        setPendingDeletedSplitDistanceCount(removedWithDistance);
        setConfirmReduceSegmentsOpen(true);
        return;
      }
    }
    applySegmentCountChange(raw);
  };

  const updateSegment = (i: number, seg: SegmentFormState) => {
    setForm((prev) => {
      const next = [...prev.segments];
      next[i] = seg;
      return { ...prev, segments: next };
    });
  };

  // A split map's "Move split end here": the next split absorbs the change,
  // so later split ends stay put. startKm comes from the split's profile.
  // With restPatch ("Stop here") the split's rest stop is set in the same
  // update, so neither change overwrites the other.
  const moveSplitEndTo = (
    segIdx: number,
    splitIdx: number,
    newEndKm: number,
    restPatch?: Partial<RestStopFormType>,
  ) => {
    const startKm = gpxProfiles?.[segIdx]?.[splitIdx]?.startKm;
    if (startKm == null) return;
    setForm((prev) => {
      const segments = moveSplitEnd(
        prev.segments,
        segIdx,
        splitIdx,
        newEndKm,
        startKm,
        prev.mode,
        prev.unitSystem,
      );
      if (!segments) return prev;
      if (restPatch) {
        const split = segments[segIdx].splits[splitIdx];
        segments[segIdx].splits[splitIdx] = {
          ...split,
          rest_stop: { ...split.rest_stop, ...restPatch },
        };
      }
      return { ...prev, segments };
    });
  };

  const moveSplitToPrevSeg = (segIdx: number, splitIdx: number) => {
    setForm((prev) => {
      if (segIdx === 0) return prev;
      const segs = prev.segments.map((s) => ({ ...s, splits: [...s.splits] }));
      const [split] = segs[segIdx].splits.splice(splitIdx, 1);
      segs[segIdx - 1].splits.push(split);
      segs[segIdx - 1].splitCount = String(segs[segIdx - 1].splits.length);
      // Remove source segment if now empty
      const filtered =
        segs[segIdx].splits.length === 0
          ? segs.filter((_, i) => i !== segIdx)
          : segs.map((s) => ({ ...s, splitCount: String(s.splits.length) }));
      return {
        ...prev,
        segments: filtered,
        segmentCount: String(filtered.length),
      };
    });
  };

  const moveSplitToNextSeg = (segIdx: number, splitIdx: number) => {
    setForm((prev) => {
      if (segIdx >= prev.segments.length - 1) return prev;
      const segs = prev.segments.map((s) => ({ ...s, splits: [...s.splits] }));
      const [split] = segs[segIdx].splits.splice(splitIdx, 1);
      segs[segIdx + 1].splits.unshift(split);
      segs[segIdx + 1].splitCount = String(segs[segIdx + 1].splits.length);
      // Remove source segment if now empty
      const filtered =
        segs[segIdx].splits.length === 0
          ? segs.filter((_, i) => i !== segIdx)
          : segs.map((s) => ({ ...s, splitCount: String(s.splits.length) }));
      return {
        ...prev,
        segments: filtered,
        segmentCount: String(filtered.length),
      };
    });
  };

  const deleteSplit = (segIdx: number, splitIdx: number) => {
    setForm((prev) => {
      const segs = prev.segments.map((s) => ({ ...s, splits: [...s.splits] }));
      segs[segIdx].splits.splice(splitIdx, 1);
      // Remove segment if now empty
      const filtered =
        segs[segIdx].splits.length === 0
          ? segs.filter((_, i) => i !== segIdx)
          : segs.map((s) => ({ ...s, splitCount: String(s.splits.length) }));
      return {
        ...prev,
        segments: filtered,
        segmentCount: String(filtered.length),
      };
    });
  };

  const deleteSegment = (segIdx: number) => {
    setForm((prev) => {
      if (prev.segments.length <= 1) return prev;
      const filtered = prev.segments.filter((_, i) => i !== segIdx);
      return {
        ...prev,
        segments: filtered,
        segmentCount: String(filtered.length),
      };
    });
  };

  const insertSegment = (afterIndex: number) => {
    setForm((prev) => {
      const next = [...prev.segments];
      next.splice(afterIndex + 1, 0, makeDefaultSegment());
      return { ...prev, segments: next, segmentCount: String(next.length) };
    });
  };

  const insertSplitAfter = (segIdx: number, splitIdx: number) => {
    setForm((prev) => {
      const segs = prev.segments.map((s) => ({ ...s, splits: [...s.splits] }));
      segs[segIdx].splits.splice(splitIdx + 1, 0, makeDefaultSplit());
      segs[segIdx].splitCount = String(segs[segIdx].splits.length);
      return { ...prev, segments: segs };
    });
  };

  // ”€”€ Field-level validation keyed by input element IDs ”€”€
  const allErrorsComputed = useMemo(() => computeFieldErrors(form), [form]);

  // Stabilize the allErrors reference so effects that depend on it (e.g.
  // auto-calculate) don't fire when form fields that don't affect validation
  // change — most notably notes and description. The error content is compared
  // by JSON so a genuine change (new error or error resolved) still triggers.
  const allErrorsRef = useRef(allErrorsComputed);
  const allErrorsJsonRef = useRef<string | null>(null);
  const allErrorsJson = JSON.stringify(allErrorsComputed);
  if (allErrorsJson !== allErrorsJsonRef.current) {
    allErrorsJsonRef.current = allErrorsJson;
    allErrorsRef.current = allErrorsComputed;
  }
  const allErrors = allErrorsRef.current;

  const gpxDistanceWarnings = useMemo(() => {
    const warnings: string[] = [];
    splitGpxStatuses.forEach((seg, si) => {
      const segmentName = form.segments[si]?.name?.trim();
      seg.forEach((status, sj) => {
        const splitName = form.segments[si]?.splits[sj]?.name?.trim();
        const segmentLabel = segmentName || `Segment ${si + 1}`;
        const splitLabel = splitName || `Split ${sj + 1}`;
        const locationLabel = `${segmentLabel}, ${splitLabel}`;
        if (status === "over") {
          warnings.push(
            `${locationLabel}: cumulative distance exceeds GPX total.`,
          );
        } else if (status === "under-last") {
          warnings.push(
            `${locationLabel}: course distance has not yet reached GPX total.`,
          );
        }
      });
    });
    return warnings;
  }, [form.segments, splitGpxStatuses]);

  const describeFieldId = useCallback(
    (id: string): string => {
      const courseMap: Record<string, string> = {
        "init-speed": "Course speed",
        "min-speed": "Course minimum speed",
        dtr: "Course down time ratio",
        "split-delta": "Course speed delta",
        "seg-count": "Course segment count",
        "start-time": "Course start time",
        tz: "Course timezone",
        "ss-mode": "Course sub-split mode",
        "ss-count": "Course sub-split count",
        "ss-distance": "Course sub-split distance",
        "ss-threshold": "Course last sub-split threshold",
        "ss-distances": "Course sub-split distances",
      };
      const segmentMap: Record<string, string> = {
        "sleep-time": "Sleep time",
        "split-count": "Split count",
        dtr: "Down time ratio",
        "moving-speed": "Segment speed",
        "min-speed": "Segment minimum speed",
        "split-delta": "Segment speed delta",
        "transit-time": "Transit elapsed time",
        "transit-dist": "Transit distance",
      };
      const splitMap: Record<string, string> = {
        distance: "Split distance",
        "moving-speed": "Split speed",
        "down-time": "Down time",
        "adj-time": "Adjustment time",
        "ss-count": "Sub-split count",
        "ss-distance": "Sub-split distance",
        "ss-threshold": "Sub-split threshold",
        "ss-distances": "Sub-split distances",
      };

      const segLabel = (si: number) =>
        form.segments[si]?.name?.trim() || `Segment ${si + 1}`;
      const splitLabel = (si: number, sj: number) =>
        form.segments[si]?.splits[sj]?.name?.trim() || `Split ${sj + 1}`;

      if (id.startsWith("course-")) {
        const key = id.slice("course-".length);
        return courseMap[key] ?? `Course field (${key})`;
      }

      const transitRs = id.match(/^seg(\d+)-transit-rs-(.+)$/);
      if (transitRs) {
        const si = Number(transitRs[1]);
        return `${segLabel(si)} transit rest stop ${transitRs[2]}`;
      }

      const splitRs = id.match(/^seg(\d+)-split(\d+)-rs-(.+)$/);
      if (splitRs) {
        const si = Number(splitRs[1]);
        const sj = Number(splitRs[2]);
        return `${segLabel(si)}, ${splitLabel(si, sj)} rest stop ${splitRs[3]}`;
      }

      const splitIntermRs = id.match(/^seg(\d+)-split(\d+)-interm-rs-(.+)$/);
      if (splitIntermRs) {
        const si = Number(splitIntermRs[1]);
        const sj = Number(splitIntermRs[2]);
        const fieldMap: Record<string, string> = {
          name: "name",
          address: "address",
          alt: "alt URL",
          hours: "open hours",
        };
        const field = fieldMap[splitIntermRs[3]] ?? splitIntermRs[3];
        return `${segLabel(si)}, ${splitLabel(si, sj)} intermediate stop ${field}`;
      }

      const split = id.match(/^seg(\d+)-split(\d+)-(.+)$/);
      if (split) {
        const si = Number(split[1]);
        const sj = Number(split[2]);
        const key = split[3];
        return `${segLabel(si)}, ${splitLabel(si, sj)} ${splitMap[key] ?? key}`;
      }

      const segment = id.match(/^seg(\d+)-(.+)$/);
      if (segment) {
        const si = Number(segment[1]);
        const key = segment[2];
        return `${segLabel(si)} ${segmentMap[key] ?? key}`;
      }

      return id;
    },
    [form.segments],
  );

  const visibleErrors = useMemo(() => {
    const visible: Record<string, string> = {};
    for (const [id, msg] of Object.entries(allErrors)) {
      if (touched.has(id)) visible[id] = msg;
    }
    return visible;
  }, [allErrors, touched]);

  const handleBlur = useCallback((e: React.FocusEvent) => {
    const id = (e.target as HTMLElement).id;
    if (id) {
      setTouched((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        return next;
      });
    }
  }, []);

  // What the calculation actually reads. Text-only fields (notes,
  // description, names) leave this unchanged, so typing in them doesn't
  // re-run the course and re-render every result view.
  const calcKey = useMemo(() => {
    try {
      return JSON.stringify(serializeCourse(form, gpxProfiles));
    } catch (err) {
      return `error:${String(err)}`;
    }
  }, [form, gpxProfiles]);

  // -- Auto-calculate whenever the form becomes valid --
  useEffect(() => {
    if (Object.keys(allErrors).length > 0) return;

    let cancelled = false;

    const run = async () => {
      try {
        const payload = serializeCourse(form, gpxProfiles);
        if (!cancelled) {
          setResult(processCourse(payload));
          setApiError(null);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        if (err instanceof CalcError) {
          setApiError(
            err.validationErrors.length > 0
              ? err.validationErrors.join("\n")
              : err.message,
          );
        } else {
          console.log(err);
          setApiError("Calculation failed.");
        }
      }
    };

    const timer = setTimeout(run, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Keyed on calcKey, not form: it covers every input the calculation
    // reads, including GPX profiles once profiling completes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allErrors, calcKey]);

  // The header switches to the compact action row (Export / Share / Save /
  // ⋯) on a phone, and on any width where the full row leaves the title
  // too little room: cut short, or its lock and dot pushed to a new line.
  const courseHeaderRef = useRef<HTMLDivElement>(null);
  const [headerCrowded, setHeaderCrowded] = useState(false);
  // Measured when the header went compact: the title row's one-line width
  // and the full action row's width, to tell when the full row fits again.
  const headerFullRef = useRef({ natural: 0, actions: 0 });
  const compactHeader = isPhone || headerCrowded;
  // Anything that changes the title or the buttons: try the full row again.
  useLayoutEffect(() => {
    setHeaderCrowded(false);
  }, [activeTab, form.name, activePlan, isPlanDirty, user, enableRealtimeView]);
  useLayoutEffect(() => {
    const header = courseHeaderRef.current;
    if (!header || isPhone) return;
    const check = () => {
      const hs = getComputedStyle(header);
      if (headerCrowded) {
        // Room the title row would get in the full layout at this width:
        // all of it when the actions wrap below (<= 640px), else what the
        // actions leave. 8px of slack so it doesn't flip back and forth.
        const content =
          header.clientWidth -
          parseFloat(hs.paddingLeft) -
          parseFloat(hs.paddingRight);
        const { natural, actions } = headerFullRef.current;
        const room = window.matchMedia("(max-width: 640px)").matches
          ? content
          : content - actions - (parseFloat(hs.columnGap) || 0);
        if (room >= natural + 8) setHeaderCrowded(false);
        return;
      }
      const row = header.querySelector<HTMLElement>(".split-header-titlerow");
      if (!row) return;
      const kids = Array.from(row.children) as HTMLElement[];
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      // Each item's one-line width; the title's measured with wrapping and
      // clipping lifted for a moment, since it may be wrapped or cut short.
      const natural =
        kids.reduce((w, k) => {
          if (!k.classList.contains("split-header-title"))
            return w + k.getBoundingClientRect().width;
          const { whiteSpace, maxWidth } = k.style;
          k.style.whiteSpace = "nowrap";
          k.style.maxWidth = "none";
          const tw = k.scrollWidth;
          k.style.whiteSpace = whiteSpace;
          k.style.maxWidth = maxWidth;
          return w + tw;
        }, 0) +
        gap * Math.max(0, kids.length - 1);
      const extra = natural - row.clientWidth;
      if (extra > 1) {
        headerFullRef.current = {
          natural,
          actions:
            header
              .querySelector<HTMLElement>(".course-header-actions")
              ?.getBoundingClientRect().width ?? 0,
        };
        setHeaderCrowded(true);
      }
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(header);
    return () => ro.disconnect();
  }, [isPhone, headerCrowded, activeTab, form.name, activePlan, isPlanDirty]);

  // ── AI assistant callbacks ────────────────────────────────────────────────
  /** The plan's Realtime ride, for the Start ride button and the assistant. */
  const planRide = usePlanRideState(
    enableRealtimeView && (activeTab === "race_sheet" || assistantLoaded)
      ? (user?.id ?? null)
      : null,
    activePlan?.id ?? null,
  );
  const assistantSettings: AssistantSettings = {
    units: form.unitSystem,
    etaMarginOpen: userSettings.etaMarginOpen,
    etaMarginClose: userSettings.etaMarginClose,
    quickSetup: userSettings.quickSetup,
    stopTypes: userSettings.stopTypes,
    stopRadiusM: userSettings.stopRadiusM,
    signedIn: !!user,
    enableServerFunctions: SERVER_FUNCTIONS_ENABLED,
    enableGooglePlaces,
    gpxLoaded: !!gpxTrack,
    enableRealtime: enableRealtimeView,
    ...(planRide ? { planRide } : {}),
  };
  /** Field errors (labelled like the status icon list), then calculation errors. */
  const validateForAssistant = (f: CourseFormState): string[] => {
    const fieldErrs = Object.entries(computeFieldErrors(f)).map(
      ([id, msg]) => `${describeFieldId(id)}: ${msg}`,
    );
    if (fieldErrs.length > 0) return fieldErrs;
    try {
      processCourse(serializeCourse(f, gpxProfiles));
      return [];
    } catch (err) {
      if (err instanceof CalcError && err.validationErrors.length > 0)
        return err.validationErrors;
      return [err instanceof Error ? err.message : String(err)];
    }
  };
  /** The plan review. Recalculates, because `result` lags behind edits. */
  const checkPlanForAssistant = (): PlanCheck => {
    const errors = validateForAssistant(form);
    return buildPlanCheck({
      form,
      result:
        errors.length > 0
          ? null
          : processCourse(serializeCourse(form, gpxProfiles)),
      errors,
      gpxProfiles,
      gpxTrack,
      routeLoading: gpxLoading || profilesPending,
      margins: {
        etaMarginOpen: userSettings.etaMarginOpen,
        etaMarginClose: userSettings.etaMarginClose,
      },
      limits: userSettings.reviewLimits ?? REVIEW_LIMIT_DEFAULTS,
    });
  };
  const summarizeForAssistant = (f: CourseFormState): unknown => {
    try {
      const detail = processCourse(serializeCourse(f, gpxProfiles));
      const ctx = buildPlanContext(f, detail, assistantSettings) as {
        totals?: unknown;
      };
      return ctx.totals ?? null;
    } catch {
      return null;
    }
  };

  // ── Realtime: the plan's ride ──────────────────────────────────────────────
  const canStartRide =
    activeTab === "race_sheet" && enableRealtimeView && !!user;
  const planHasRide = planRide === "in_progress" || planRide === "finished";
  const startRideBlocked = !user
    ? "Starting a ride needs a connection"
    : Object.keys(allErrors).length > 0
      ? "Fix validation errors before starting a ride"
      : gpxLoading || profilesPending
        ? "The route is still loading"
        : apiError
          ? "Fix the calculation error before starting a ride"
          : !result
            ? "The plan hasn't been calculated yet"
            : null;
  /** The plan's checkpoints now, not from the debounced `result`. May throw. */
  function buildSnapshot(of: CourseFormState = form) {
    return buildRideSnapshot(
      of,
      processCourse(serializeCourse(of, gpxProfiles)),
      gpxProfiles,
      gpxTrack,
    );
  }
  /** What an Update means for the plan's ride. */
  function checkpointsToSave(planId: string, toSave: CourseFormState) {
    const tryToBuild = (of: CourseFormState) => {
      try {
        return buildSnapshot(of);
      } catch {
        return null;
      }
    };
    // Against the plan as last saved, calculated here too, so that a missing
    // route on this device doesn't count as a change.
    const clean = loadPlanCleanState(planId);
    const before =
      clean &&
      tryToBuild(
        withLookedUpCoords(JSON.parse(clean) as CourseFormState, toSave),
      );
    const after = tryToBuild(stripIntermediateStopDistance(toSave));
    return {
      snapshot: Object.keys(allErrors).length > 0 ? null : tryToBuild(toSave),
      sameCheckpoints:
        !!before && stableStringify(before) === stableStringify(after),
      routeLoading: gpxLoading || profilesPending,
    };
  }
  /** Start the plan's ride, which needs a saved plan of the rider's own. */
  const requestStartRide = () => {
    if (activePlan && activePlan.user_id === user?.id) {
      setStartRideOpen(true);
      return;
    }
    setStartAfterSave(true);
    setSavePlanPublic(false);
    setSavePlanError(null);
    setSavePlanOpen(true);
  };
  const saveBeforeStart = async () => {
    if (!activePlan) return;
    try {
      await saveActivePlan(activePlan);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      throw new Error(
        error instanceof RideConflictError
          ? "This plan already has a ride, started on another device. Close this to see it."
          : status === 404
            ? "This plan no longer exists. Save it as a new plan first."
            : updateErrorText(error),
      );
    }
  };
  /** Update, for My Plans to open another plan after. Rejects with the reason. */
  const saveBeforeOpening = async () => {
    if (!activePlan) return;
    try {
      await saveActivePlan(activePlan);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      throw new Error(
        error instanceof RideConflictError
          ? "These changes don't fit the plan's ride. Close this and choose Update to sort it out."
          : status === 404
            ? "The open plan no longer exists. Close this and save it as a new plan first."
            : updateErrorText(error),
      );
    }
  };
  /** My Plans renamed a plan or changed who can see it. */
  const handlePlanChanged = (plan: RacePlanSummary) => {
    if (plan.id !== activePlan?.id) return;
    setActivePlan({ ...activePlan, ...plan });
    if (plan.name === activePlan.name) return;
    // The new name is saved already, so it isn't an unsaved change here.
    renamePlanCleanState(plan.id, plan.name);
    update({ name: plan.name });
  };
  /** Loads the plan of a ride in progress. Rejects if there's no answer. */
  const openPlanOfRide = async (planId: string) => {
    if (navigator.onLine === false) throw new Error("Offline");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("No answer")), 10_000);
    });
    try {
      const full = await Promise.race([getRacePlan(planId), tooLate]);
      const { payload, ...plan } = full;
      handleLoadRacePlan(payload as CourseFormState, plan);
    } finally {
      clearTimeout(timer);
    }
  };
  const startRideButton =
    canStartRide &&
    (planHasRide ? (
      <button
        type="button"
        className="segments-toggle-btn segments-toggle-btn--ride"
        onClick={() => setActiveTab("realtime")}
        title="Open this plan's ride on the Realtime tab"
      >
        <i className="fas fa-stopwatch" /> Open ride
      </button>
    ) : (
      <button
        type="button"
        className="segments-toggle-btn segments-toggle-btn--ride"
        onClick={requestStartRide}
        disabled={startRideBlocked !== null}
        title={
          startRideBlocked ?? "Ride this plan and log your times as you go"
        }
      >
        <i className="fas fa-stopwatch" /> Start ride
      </button>
    ));

  /** Compact header: Export / Share / Save in fixed slots on every tab, the
   *  rest in a "⋯" menu listing only what this tab offers. */
  function renderPhoneHeaderActions() {
    const hasErrors = Object.keys(allErrors).length > 0;
    const canSave =
      SERVER_FUNCTIONS_ENABLED && !!user && activeTab !== "race_sheet";
    const openSaveDialog = () => {
      setSavePlanPublic(activePlan?.is_public ?? false);
      setSavePlanOpen(true);
    };
    // Menu: saving, then file actions, Reset (destructive) last.
    const items: OverflowItem[] = [];
    if (canSave && activePlan) {
      items.push({
        key: "save-as",
        tone: "save",
        label: (
          <>
            <i className="fa-regular fa-floppy-disk" /> Save as…
          </>
        ),
        onSelect: openSaveDialog,
      });
    }
    if (activeTab === "course") {
      items.push(
        {
          key: "import",
          tone: "import",
          label: (
            <>
              <i className="fas fa-download" /> Import
            </>
          ),
          onSelect: () => fileInputRef.current?.click(),
        },
        {
          key: "reset",
          tone: "reset",
          label: <>↺ Reset</>,
          onSelect: () => setConfirmResetOpen(true),
        },
      );
    }
    if (activeTab === "race_sheet" && gpxTrack) {
      if (!hourlyWeather) {
        items.push({
          key: "forecast",
          tone: "forecast",
          label: (
            <>
              <i className="fa-solid fa-cloud-sun" />{" "}
              {weatherLoading ? "Loading forecast…" : "Forecast"}
            </>
          ),
          onSelect: handleFetchWeather,
          disabled: !weatherAvailable || weatherLoading,
        });
      }
      items.push({
        key: "gpx",
        label: (
          <>
            <i className="fa-solid fa-download" /> GPX
          </>
        ),
        onSelect: () => setShowGpxExportModal(true),
      });
    }
    return (
      <>
        <button
          type="button"
          className="segments-toggle-btn segments-toggle-btn--export"
          onClick={() => setShowExportModal(true)}
          disabled={hasErrors}
          title={
            hasErrors
              ? "Fix validation errors before exporting"
              : "Export course configuration or cue sheet"
          }
        >
          <i className="fa-solid fa-file-export"></i> Export
        </button>
        {SERVER_FUNCTIONS_ENABLED &&
          (activePlan ? (
            <button
              type="button"
              className="segments-toggle-btn segments-toggle-btn--save"
              disabled={!canSave || savePlanSaving}
              onClick={requestUpdatePlan}
              title={
                !user
                  ? "Sign in to save plans"
                  : `Update "${form.name?.trim() || "plan"}"`
              }
            >
              <i className="fa-regular fa-floppy-disk"></i>
              {savePlanSaving ? " Saving…" : " Update"}
            </button>
          ) : (
            <button
              type="button"
              className="segments-toggle-btn segments-toggle-btn--save"
              disabled={!canSave}
              onClick={openSaveDialog}
              title={
                !user
                  ? "Sign in to save plans"
                  : "Save current plan to your account"
              }
            >
              <i className="fa-regular fa-floppy-disk"></i> Save
            </button>
          ))}
        {SERVER_FUNCTIONS_ENABLED && (
          <button
            type="button"
            className="segments-toggle-btn segments-toggle-btn--share"
            onClick={handleShare}
            disabled={!activePlan}
            title={activePlan ? "Share this plan" : "Save the plan to share it"}
          >
            {shareCopied ? (
              <>
                <i className="fas fa-check" /> Copied!
              </>
            ) : (
              <>
                <i className="fas fa-share-nodes" /> Share
              </>
            )}
          </button>
        )}
        <HeaderOverflowMenu items={items} />
        {startRideButton}
        {SERVER_FUNCTIONS_ENABLED && user && updatePlanError && (
          <span className="update-plan-error">{updatePlanError}</span>
        )}
      </>
    );
  }

  return (
    <AllErrorsContext.Provider value={allErrors}>
      <FieldErrorContext.Provider value={visibleErrors}>
        <nav
          className="site-nav"
          role="navigation"
          aria-label="Main navigation"
        >
          {/* Wordmark */}
          <div className="site-nav__wordmark">
            <span className="site-nav__title">
              Ultra <span>Cycling</span> Planner
            </span>
            <span className="site-nav__version">v{__APP_VERSION__}</span>
          </div>

          {/* Desktop nav actions */}
          <div className="nav-actions">
            <button
              type="button"
              className="nav-btn nav-btn--guide"
              onClick={() => guide.openGuide()}
              title="Open the guide"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2"
                  y="2"
                  width="12"
                  height="12"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
                <path
                  d="M5.5 6h5M5.5 9h3"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
              Guide
            </button>
            <button
              type="button"
              className="nav-btn"
              onClick={() => setExamplesOpen(true)}
              title="Load a pre-built example course"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3 13V6l5-3 5 3v7"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                <rect
                  x="6"
                  y="9"
                  width="4"
                  height="4"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
              </svg>
              Examples
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              style={{ display: "none" }}
              onChange={handleImport}
            />
            {SERVER_FUNCTIONS_ENABLED && user && (
              <button
                type="button"
                className="nav-btn"
                onClick={() => setRacePlanOpen(true)}
                title="Save or load race plans"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M13 10c0 2-1.5 3-5 3s-5-1-5-3c0-1.5 1-2.5 2-3L8 3l3 4c1 .5 2 1.5 2 3z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
                My Plans
              </button>
            )}
            <div className="nav-divider" aria-hidden="true" />
            <button
              type="button"
              className={`nav-btn nav-btn--primary${gpxLoading ? " nav-btn--loading" : ""}`}
              onClick={() => !gpxLoading && gpxFileRef.current?.click()}
              disabled={gpxLoading}
              title="Load a GPX track file for elevation profiles and nearby stops"
            >
              {gpxLoading ? (
                <>
                  <span className="btn-spinner btn-spinner-sm" /> Parsing…
                </>
              ) : (
                <>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2 8h12M8 2l6 6-6 6"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Load GPX
                </>
              )}
            </button>
            <input
              ref={gpxFileRef}
              type="file"
              accept=".gpx"
              style={{ display: "none" }}
              onChange={handleGpxLoad}
            />
            {SERVER_FUNCTIONS_ENABLED && (
              <button
                type="button"
                className="nav-btn nav-btn--search"
                onClick={() => {
                  setRwgpsRestorePending(form.rwgpsRouteId ?? null);
                  setGpxSearchOpen(true);
                }}
                title="Search and import routes from RideWithGPS"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="7"
                    cy="7"
                    r="4.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M10.5 10.5L13.5 13.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                Search Routes
              </button>
            )}
          </div>

          {/* Desktop user area */}
          <div className="nav-user">
            {SERVER_FUNCTIONS_ENABLED && user && (
              <>
                <UserAvatar user={user} size={30} />
                <span className="nav-user-name">{user.name}</span>
              </>
            )}
            <button
              type="button"
              className="nav-btn nav-settings-btn"
              onClick={() => setSettingsOpen(true)}
              title="Settings"
              aria-label="Settings"
            >
              <i className="fa-solid fa-gear" aria-hidden="true" />
            </button>
            {SERVER_FUNCTIONS_ENABLED &&
              (user ? (
                <button
                  type="button"
                  className="signout-btn nav-btn"
                  onClick={signOut}
                >
                  Sign out
                </button>
              ) : (
                <button
                  type="button"
                  className="signin-btn nav-btn"
                  onClick={login}
                >
                  Log in with Google
                </button>
              ))}
          </div>

          {/* Mobile: avatar + hamburger */}
          {SERVER_FUNCTIONS_ENABLED && user && (
            <div className="nav-mobile-avatar">
              <UserAvatar user={user} size={28} />
            </div>
          )}
          <button
            type="button"
            className={`hamburger${navOpen ? " open" : ""}`}
            onClick={() => setNavOpen((v) => !v)}
            aria-label="Toggle menu"
            aria-expanded={navOpen}
            aria-controls="mobile-nav-menu"
          >
            <span />
            <span />
            <span />
          </button>
        </nav>

        {/* Mobile drawer */}
        {navOpen && (
          <div
            id="mobile-nav-menu"
            className="mobile-menu open"
            role="dialog"
            aria-label="Mobile navigation"
          >
            <button
              type="button"
              className="nav-btn nav-btn--guide"
              onClick={() => {
                guide.openGuide();
                setNavOpen(false);
              }}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2"
                  y="2"
                  width="12"
                  height="12"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
                <path
                  d="M5.5 6h5M5.5 9h3"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
              Guide
            </button>
            <button
              type="button"
              className="nav-btn"
              onClick={() => {
                setExamplesOpen(true);
                setNavOpen(false);
              }}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3 13V6l5-3 5 3v7"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                <rect
                  x="6"
                  y="9"
                  width="4"
                  height="4"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
              </svg>
              Examples
            </button>
            {SERVER_FUNCTIONS_ENABLED && user && (
              <button
                type="button"
                className="nav-btn"
                onClick={() => {
                  setRacePlanOpen(true);
                  setNavOpen(false);
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M13 10c0 2-1.5 3-5 3s-5-1-5-3c0-1.5 1-2.5 2-3L8 3l3 4c1 .5 2 1.5 2 3z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
                My Plans
              </button>
            )}
            <div className="mobile-divider" />
            <button
              type="button"
              className={`nav-btn nav-btn--primary${gpxLoading ? " nav-btn--loading" : ""}`}
              disabled={gpxLoading}
              onClick={() => {
                setNavOpen(false);
                if (!gpxLoading) gpxFileRef.current?.click();
              }}
            >
              {gpxLoading ? (
                <>
                  <span className="btn-spinner btn-spinner-sm" /> Parsing…
                </>
              ) : (
                <>
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2 8h12M8 2l6 6-6 6"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Load GPX
                </>
              )}
            </button>
            {SERVER_FUNCTIONS_ENABLED && (
              <button
                type="button"
                className="nav-btn nav-btn--search"
                onClick={() => {
                  setNavOpen(false);
                  setRwgpsRestorePending(form.rwgpsRouteId ?? null);
                  setGpxSearchOpen(true);
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="7"
                    cy="7"
                    r="4.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M10.5 10.5L13.5 13.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                Search Routes
              </button>
            )}
            <div className="mobile-divider" />
            <div className="mobile-user">
              {SERVER_FUNCTIONS_ENABLED && user && (
                <div className="mobile-user-info">
                  <UserAvatar user={user} size={30} />
                  <span className="mobile-user-name">{user.name}</span>
                </div>
              )}
              <button
                type="button"
                className="nav-btn"
                onClick={() => {
                  setSettingsOpen(true);
                  setNavOpen(false);
                }}
              >
                <i className="fa-solid fa-gear" aria-hidden="true" />
                Settings
              </button>
              {SERVER_FUNCTIONS_ENABLED &&
                (user ? (
                  <button
                    type="button"
                    className="signout-btn nav-btn"
                    onClick={() => {
                      signOut();
                      setNavOpen(false);
                    }}
                  >
                    Sign out
                  </button>
                ) : (
                  <button
                    type="button"
                    className="signin-btn"
                    onClick={() => {
                      login();
                      setNavOpen(false);
                    }}
                  >
                    Log in with Google
                  </button>
                ))}
            </div>
          </div>
        )}

        <div
          className={`page-content${activeTab === "realtime" ? " page-content--ride" : ""}`}
        >
          <p className="app-description">
            Plan multi-day cycling events with detailed pacing, rest stops, and
            time estimates. Define segments and splits with custom speeds, decay
            rates, sub-split strategies, and rest stop open hours. The
            calculator projects arrival times, checks them against business
            hours, and supports timezone-aware scheduling across regions.
          </p>
          {activeTab !== "realtime" && <UpdateNotice />}
          {/* API error */}
          {apiError && (
            <div className="error-banner">
              <strong>Calc Error:</strong>
              <pre>{apiError}</pre>
            </div>
          )}
          {/* GPX banner — independent of tab state */}
          {gpxFileName && gpxLoading && (
            <div className="gpx-file-field gpx-file-field-loading">
              <div className="gpx-file-meta">
                <span className="gpx-file-label gpx-label-loading">
                  <span className="btn-spinner btn-spinner-sm" /> Parsing GPX
                </span>
                <span className="gpx-file-name">{gpxFileName}</span>
                <span className="gpx-file-stats gpx-stats-loading">
                  Reading track points…
                </span>
              </div>
            </div>
          )}
          {gpxFileName && gpxTrack && !gpxLoading && (
            <div className="gpx-file-field">
              <div className="gpx-file-meta">
                <span className="gpx-file-label">
                  <i className="fas fa-map" /> GPX route{" "}
                  {form.rwgpsRouteId && (
                    <a
                      href={`https://ridewithgps.com/routes/${form.rwgpsRouteId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#60a5fa", textDecoration: "none" }}
                    >
                      (RideWithGPS Route)
                    </a>
                  )}
                </span>
                <span className="gpx-file-name">{gpxFileName}</span>
                <div className="gpx-file-stats">
                  <span className="split-header-meta-item split-header-meta-item--dist">
                    {form.unitSystem === "imperial"
                      ? `${(gpxTrack[gpxTrack.length - 1].cumDist / 1.60934).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mi`
                      : `${gpxTrack[gpxTrack.length - 1].cumDist.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`}
                  </span>
                  {" · "}
                  <span className="split-header-meta-item split-header-meta-item--gain">
                    <i className="fa-solid fa-arrow-up" aria-hidden="true" />{" "}
                    {form.unitSystem === "imperial"
                      ? `${Math.round(bannerGainM * 3.28084).toLocaleString()} ft`
                      : `${Math.round(bannerGainM).toLocaleString()} m`}
                  </span>
                  {" · "}
                  <span className="split-header-meta-item split-header-meta-item--loss">
                    <i className="fa-solid fa-arrow-down" aria-hidden="true" />{" "}
                    {form.unitSystem === "imperial"
                      ? `${Math.round(bannerLossM * 3.28084).toLocaleString()} ft`
                      : `${Math.round(bannerLossM).toLocaleString()} m`}
                  </span>
                  {" · "}
                  <span className="split-header-meta-item">
                    {gpxTrack.length.toLocaleString()} pts
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="gpx-file-remove"
                onClick={handleGpxClear}
                aria-label="Remove GPX route"
              >
                Remove
              </button>
            </div>
          )}
          {gpxMissingWarning && (
            <div className="gpx-missing-warning">
              <span>
                <i className="fas fa-exclamation-triangle" />{" "}
                {gpxMissingWarning}
              </span>
              <button
                type="button"
                className="gpx-missing-dismiss"
                onClick={() => setGpxMissingWarning(null)}
                aria-label="Dismiss warning"
              >
                ✕
              </button>
            </div>
          )}

          {/* Course map — independent of tab state */}
          {gpxTrack && splitBoundariesKm && (
            <div className="course-map-collapsible" ref={courseMapContainerRef}>
              <div
                className="course-map-collapse-header"
                onClick={() => setMapCollapsed((c) => !c)}
              >
                <span className="collapse-icon">
                  {mapCollapsed ? (
                    <i className="fas fa-chevron-right" />
                  ) : (
                    <i className="fas fa-chevron-down" />
                  )}
                </span>
                <span>Course Map</span>
              </div>
              {!mapCollapsed && (
                <Suspense
                  fallback={<div className="map-loading">Loading map…</div>}
                >
                  <CourseMapDeferred
                    gpxTrack={gpxTrack}
                    splitBoundariesKm={splitBoundariesKm}
                    formSegments={form.segments}
                    unitSystem={form.unitSystem}
                    mode={form.mode}
                    gpxProfiles={gpxProfiles}
                    onMarkerClick={handleMapMarkerClick}
                    courseName={form.name?.trim() || undefined}
                    zoomTarget={mapZoomTarget}
                    onZoomTargetUsed={handleZoomTargetUsed}
                    hourlyWeather={hourlyWeather}
                    courseTz={form.timezone}
                    segmentBoundaryTimes={result?.segment_details.map(
                      (seg) => seg.end_time,
                    )}
                    sunriseSunset={sunriseSunset}
                  />
                </Suspense>
              )}
            </div>
          )}
          <div
            ref={courseHeaderRef}
            className={`course-settings-header course-persist-header${compactHeader ? " course-settings-header--compact" : ""}`}
          >
            <div className="split-header-left">
              <div className="split-header-titlerow">
                <button
                  type="button"
                  className={`course-validation-btn${Object.keys(allErrors).length > 0 || apiError || gpxDistanceWarnings.length > 0 ? " course-validation-btn--error" : " course-validation-btn--ok"}`}
                  title={
                    Object.keys(allErrors).length > 0
                      ? `${Object.keys(allErrors).length} validation error${Object.keys(allErrors).length === 1 ? "" : "s"} — click to view`
                      : gpxDistanceWarnings.length > 0
                        ? `${gpxDistanceWarnings.length} GPX distance warning${gpxDistanceWarnings.length === 1 ? "" : "s"} — click to view`
                        : apiError
                          ? "Calculation error — click to view"
                          : "No validation errors"
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    setValidationDialogOpen(true);
                  }}
                  aria-label={
                    Object.keys(allErrors).length > 0 ||
                    apiError ||
                    gpxDistanceWarnings.length > 0
                      ? "View validation errors"
                      : "Form is valid"
                  }
                >
                  <i
                    className={
                      Object.keys(allErrors).length > 0 ||
                      apiError ||
                      gpxDistanceWarnings.length > 0
                        ? "fa-solid fa-circle-exclamation"
                        : "fa-regular fa-circle-check"
                    }
                  />
                </button>
                {activeTab === "course" && isEditingCourseName ? (
                  <input
                    ref={courseNameInputRef}
                    className="split-header-name-input"
                    type="text"
                    value={form.name ?? ""}
                    placeholder="Course name (e.g. Mishigami 2025)"
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => update({ name: e.target.value })}
                    onBlur={() => setIsEditingCourseName(false)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "Escape") {
                        setIsEditingCourseName(false);
                        e.preventDefault();
                      }
                    }}
                  />
                ) : (
                  <span
                    className={
                      activeTab === "course"
                        ? "split-header-title split-header-title--editable"
                        : "split-header-title"
                    }
                    title={
                      activeTab === "course" ? "Click to rename" : undefined
                    }
                    onClick={(e) => {
                      if (activeTab !== "course") return;
                      e.stopPropagation();
                      setIsEditingCourseName(true);
                      setTimeout(() => courseNameInputRef.current?.focus(), 0);
                    }}
                  >
                    {form.name?.trim() || "Course"}
                  </span>
                )}
                {SERVER_FUNCTIONS_ENABLED && activePlan && (
                  <>
                    <i
                      className={`fas ${activePlan.is_public ? "fa-lock-open" : "fa-lock"} plan-visibility-icon`}
                      title={
                        activePlan.is_public
                          ? `"${activePlan.name}" is public`
                          : `"${activePlan.name}" is private`
                      }
                      aria-label={
                        activePlan.is_public ? "Public plan" : "Private plan"
                      }
                    />
                    {isPlanDirty && (
                      <span
                        className="plan-dirty-indicator"
                        title="You have unsaved changes — click Update to save"
                        aria-label="Unsaved changes"
                      >
                        ●
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
            <div
              className={`course-header-actions${compactHeader ? " course-header-actions--compact" : ""}${isPhone ? " course-header-actions--phone" : ""}`}
              onClick={(e) => e.stopPropagation()}
            >
              {compactHeader ? (
                renderPhoneHeaderActions()
              ) : (
                <>
                  {startRideButton}
                  {/* ── Group 1: Reset, Save as, Update ── */}
                  {activeTab === "course" && (
                    <button
                      className="segments-toggle-btn segments-toggle-btn--reset"
                      type="button"
                      onClick={() => setConfirmResetOpen(true)}
                      title="Reset all form fields to defaults"
                    >
                      ↺ Reset
                    </button>
                  )}
                  {/* ── Group 2: Import & Export ── */}
                  {activeTab === "course" && (
                    <button
                      type="button"
                      className="segments-toggle-btn segments-toggle-btn--import"
                      onClick={() => fileInputRef.current?.click()}
                      title="Import a previously exported JSON course"
                    >
                      <i className="fas fa-download"></i> Import
                    </button>
                  )}
                  {activeTab === "race_sheet" && !hourlyWeather && gpxTrack && (
                    <button
                      type="button"
                      className={`segments-toggle-btn segments-toggle-btn--forecast${weatherLoading ? " segments-toggle-btn--loading" : ""}`}
                      onClick={handleFetchWeather}
                      disabled={!weatherAvailable || weatherLoading}
                      title={
                        weatherAvailable
                          ? "Load weather forecast for each split (Open-Meteo, 16-day window)"
                          : "Weather forecast is only available for historical dates or within 16 days of the current date"
                      }
                    >
                      {weatherLoading ? (
                        "Loading forecast…"
                      ) : (
                        <>
                          <i className="fa-solid fa-cloud-sun" /> Forecast
                        </>
                      )}
                    </button>
                  )}
                  {activeTab === "race_sheet" && gpxTrack && (
                    <button
                      type="button"
                      className="segments-toggle-btn"
                      onClick={() => setShowGpxExportModal(true)}
                      title="Export GPX splits for this course"
                    >
                      <i className="fa-solid fa-download"></i> GPX
                    </button>
                  )}
                  <button
                    type="button"
                    className="segments-toggle-btn segments-toggle-btn--export"
                    onClick={() => setShowExportModal(true)}
                    disabled={Object.keys(allErrors).length > 0}
                    title={
                      Object.keys(allErrors).length > 0
                        ? "Fix validation errors before exporting"
                        : "Export course configuration or cue sheet"
                    }
                  >
                    <i className="fa-solid fa-file-export"></i> Export
                  </button>
                  {SERVER_FUNCTIONS_ENABLED &&
                    user &&
                    activeTab !== "race_sheet" && (
                      <button
                        type="button"
                        className="segments-toggle-btn segments-toggle-btn--save"
                        onClick={() => {
                          setSavePlanPublic(activePlan?.is_public ?? false);
                          setSavePlanOpen(true);
                        }}
                        title={
                          activePlan
                            ? "Save as a new plan"
                            : "Save current plan to your account"
                        }
                      >
                        <i className="fa-regular fa-floppy-disk"></i>
                        {activePlan ? " Save as\u2026" : " Save"}
                      </button>
                    )}
                  {SERVER_FUNCTIONS_ENABLED &&
                    user &&
                    activePlan &&
                    activeTab !== "race_sheet" && (
                      <button
                        type="button"
                        className="segments-toggle-btn segments-toggle-btn--save"
                        onClick={requestUpdatePlan}
                        disabled={savePlanSaving}
                        title={`Update "${form.name?.trim() || "plan"}"`}
                      >
                        <i className="fa-regular fa-floppy-disk"></i>
                        {savePlanSaving ? " Saving…" : " Update"}
                      </button>
                    )}
                  {SERVER_FUNCTIONS_ENABLED && user && updatePlanError && (
                    <span className="update-plan-error">{updatePlanError}</span>
                  )}
                  {SERVER_FUNCTIONS_ENABLED && activePlan && (
                    <button
                      type="button"
                      className="segments-toggle-btn segments-toggle-btn--share"
                      onClick={handleShare}
                      title={
                        activePlan.is_public
                          ? "Copy shareable link to clipboard"
                          : "Share this plan"
                      }
                    >
                      {shareCopied ? (
                        <>
                          <i className="fas fa-check" /> Copied!
                        </>
                      ) : (
                        <>
                          <i className="fas fa-share-nodes" /> Share
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Save-plan dialog */}
          <dialog
            ref={savePlanDialogRef}
            className="legend-modal"
            onClose={() => {
              setSavePlanOpen(false);
              setStartAfterSave(false);
              setSavingCopy(false);
            }}
          >
            <div className="legend-header">
              <h2>{activePlan ? "Save as New Plan" : "Save Race Plan"}</h2>
              <button
                className="legend-close"
                onClick={() => setSavePlanOpen(false)}
                aria-label="Close"
              >
                <i className="fas fa-times" />
              </button>
            </div>
            <div className="legend-body">
              {startAfterSave && (
                <p>
                  A ride belongs to a saved plan.{" "}
                  {activePlan
                    ? "Save your own copy first"
                    : "Save this one first"}
                  , then you can start the ride.
                </p>
              )}
              <p className="race-plan-save-name-preview">
                Saving as <strong>{newPlanName()}</strong>
              </p>
              <div className="race-plan-save-row">
                <label className="race-plan-public-label">
                  <input
                    type="checkbox"
                    checked={savePlanPublic}
                    onChange={(e) => setSavePlanPublic(e.target.checked)}
                  />{" "}
                  Public
                </label>
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={savePlanSaving}
                  onClick={handleSavePlan}
                >
                  {savePlanSaving ? (
                    <span className="btn-spinner btn-spinner-sm" />
                  ) : (
                    "Save"
                  )}
                </button>
              </div>
              {savePlanError && (
                <p className="field-error-msg">{savePlanError}</p>
              )}
              {hiddenStopsNotice}
            </div>
          </dialog>

          {/* Update confirmation: hidden stops that still hold details */}
          <dialog
            ref={updateConfirmDialogRef}
            className="legend-modal confirm-modal update-confirm-modal"
            onClose={() => setUpdateConfirmOpen(false)}
          >
            <div className="legend-header">
              <h2>Update plan</h2>
              <button
                className="legend-close"
                onClick={() => setUpdateConfirmOpen(false)}
                aria-label="Close"
              >
                <i className="fas fa-times" />
              </button>
            </div>
            <div className="legend-body">
              {updateConfirmOpen && hiddenStopsNotice}
              <div className="confirm-modal__actions">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setUpdateConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ghost-btn confirm-modal__confirm-btn"
                  onClick={() => {
                    if (activePlan && hiddenStops.length > 0)
                      setKeptHiddenStops(hiddenStopsKey(activePlan.id));
                    setUpdateConfirmOpen(false);
                    void handleUpdatePlan();
                  }}
                >
                  {hiddenStops.length > 0 ? "Update, keep details" : "Update"}
                </button>
              </div>
            </div>
          </dialog>

          {/* Share plan dialog — shown for private plans or plans without an RWGPS route */}
          <dialog
            ref={shareDialogRef}
            className="legend-modal"
            onClose={() => setShareModalOpen(false)}
          >
            <div className="legend-header">
              <h2>
                <i className="fas fa-share-nodes" /> Share Plan
              </h2>
              <button
                className="legend-close"
                onClick={() => setShareModalOpen(false)}
                aria-label="Close"
              >
                <i className="fas fa-times" />
              </button>
            </div>
            <div className="legend-body">
              {!form.rwgpsRouteId && (
                <div className="share-modal-warning">
                  <i className="fas fa-triangle-exclamation" />{" "}
                  <strong>No map will be included.</strong> This plan uses a GPX
                  file, which is stored locally and cannot be shared via link.
                  Anyone who opens the link will need to upload the GPX
                  themselves to see the map. To avoid this, connect an{" "}
                  <strong>RideWithGPS route</strong> and update the plan before
                  sharing.
                </div>
              )}
              {activePlan && !activePlan.is_public && (
                <p>
                  <strong>{activePlan.name}</strong> is private — only you can
                  access it with your account. Anyone else who opens the link
                  will see a "plan not found" message.
                </p>
              )}
              <div className="share-modal-actions">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    copyShareUrl();
                    setShareModalOpen(false);
                  }}
                >
                  <i className="fas fa-link" />{" "}
                  {activePlan?.is_public ? "Copy link" : "Copy link anyway"}
                </button>
                {activePlan && !activePlan.is_public && (
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={handleShareMakePublic}
                  >
                    <i className="fas fa-lock-open" /> Make public &amp; copy
                    link
                  </button>
                )}
              </div>
              {hiddenStopsNotice}
            </div>
          </dialog>

          {/* Validation status dialog */}
          <dialog
            ref={validationDialogRef}
            className="legend-modal"
            onClose={() => setValidationDialogOpen(false)}
          >
            {(() => {
              const hasValidationIssues =
                Object.keys(allErrors).length > 0 ||
                Boolean(apiError) ||
                gpxDistanceWarnings.length > 0;
              return (
                <>
                  <div className="legend-header">
                    <h2>
                      {hasValidationIssues ? (
                        <>
                          <i className="fa-solid fa-circle-exclamation validation-dialog__icon--error" />{" "}
                          Validation Issues
                        </>
                      ) : (
                        <>
                          <i className="fa-regular fa-circle-check validation-dialog__icon--ok" />{" "}
                          Form Valid
                        </>
                      )}
                    </h2>
                    <button
                      className="legend-close"
                      onClick={() => setValidationDialogOpen(false)}
                      aria-label="Close"
                    >
                      <i className="fas fa-times" />
                    </button>
                  </div>
                  <div className="legend-body">
                    {!hasValidationIssues ? (
                      <p className="validation-dialog__ok-msg">
                        No validation errors — the form is ready to calculate.
                      </p>
                    ) : (
                      <>
                        {gpxDistanceWarnings.length > 0 && (
                          <ul className="validation-dialog__list">
                            {gpxDistanceWarnings.map((msg, idx) => (
                              <li key={`gpx-warning-${idx}`}>{msg}</li>
                            ))}
                          </ul>
                        )}
                        {Object.keys(allErrors).length > 0 && (
                          <ul className="validation-dialog__list">
                            {Object.entries(allErrors).map(([id, msg], idx) => (
                              <li key={`${id}-${idx}`}>
                                {describeFieldId(id)}: {msg}
                              </li>
                            ))}
                          </ul>
                        )}
                        {apiError && (
                          <div className="validation-dialog__api-error">
                            <strong>Calc Error:</strong>
                            <pre>{apiError}</pre>
                          </div>
                        )}
                      </>
                    )}
                    {hiddenStopsNotice}
                  </div>
                </>
              );
            })()}
          </dialog>
          <div className="app-tab-bar" role="tablist" ref={tabBarRef}>
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === "course"}
              className={`app-tab-btn${activeTab === "course" ? " active" : ""}`}
              onClick={() => startTabTransition(() => setActiveTab("course"))}
            >
              <i className="fas fa-pencil-alt" /> Course
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === "fueling"}
              className={`app-tab-btn${activeTab === "fueling" ? " active" : ""}`}
              onClick={() => startTabTransition(() => setActiveTab("fueling"))}
            >
              <i className="fas fa-utensils" /> Fueling
            </button>
            {/* Spacer: editable tabs (inputs) left, read-only views (outputs) right */}
            <span className="app-tab-spacer" aria-hidden="true" />
            <button
              role="tab"
              type="button"
              aria-selected={activeTab === "race_sheet"}
              className={`app-tab-btn${activeTab === "race_sheet" ? " active" : ""}`}
              onClick={() =>
                startTabTransition(() => setActiveTab("race_sheet"))
              }
            >
              <i className="fas fa-file-alt" /> Race Sheet
            </button>
            {enableRealtimeView && (
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === "realtime"}
                className={`app-tab-btn${activeTab === "realtime" ? " active" : ""}`}
                onClick={() =>
                  startTabTransition(() => setActiveTab("realtime"))
                }
              >
                <i className="fas fa-stopwatch" /> Realtime
                <span className="app-tab-beta">beta</span>
              </button>
            )}
          </div>
          {rideNotes.length > 0 && (
            <div
              ref={rideNoteRef}
              className="gpx-missing-warning ride-note"
              role="status"
            >
              <span>
                <i className="fas fa-stopwatch" aria-hidden="true" /> Plan
                updated. {rideNotes.join(" ")}
              </span>
              <button
                type="button"
                className="gpx-missing-dismiss"
                onClick={() => setRideNotes([])}
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>
          )}
          <div className="course-form" onBlur={handleBlur}>
            {enableAiAssistant && user && (
              <button
                type="button"
                ref={assistantLauncherRef}
                className={`assistant-launcher${assistantOpen ? " assistant-launcher--open" : ""}`}
                onClick={assistantOpen ? hideAssistant : openAssistant}
                aria-expanded={assistantOpen}
                aria-label={
                  assistantOpen
                    ? "Minimize the AI assistant"
                    : `AI assistant (beta)${assistantUnread ? ": new reply" : ""}`
                }
                title={
                  assistantOpen
                    ? "Minimize the AI assistant"
                    : "AI assistant (beta)"
                }
              >
                <i
                  className={`fa-solid ${assistantOpen ? "fa-chevron-down" : "fa-comments"}`}
                  aria-hidden="true"
                />
                {assistantUnread && !assistantOpen && (
                  <span className="assistant-launcher-dot" aria-hidden="true" />
                )}
              </button>
            )}
            <Suspense fallback={null}>
              {enableAiAssistant && user && assistantLoaded && (
                <AssistantPanel
                  key={`${user.id}|${chatEpoch}`}
                  userId={user.id}
                  planKey={chatKey}
                  open={assistantOpen}
                  onMinimize={hideAssistant}
                  onClose={hideAssistant}
                  onUnread={() => setAssistantUnread(true)}
                  form={form}
                  getPlanContext={() =>
                    buildPlanContext(form, result, assistantSettings)
                  }
                  checkPlan={checkPlanForAssistant}
                  validate={validateForAssistant}
                  summarize={summarizeForAssistant}
                  onApply={(next) => {
                    setAiUndo({ before: form, after: next });
                    setForm(next);
                  }}
                  defaults={assistantDefaults}
                  onOpenSettings={() => {
                    setSettingsTab("assistant");
                    setSettingsOpen(true);
                  }}
                  canUndo={aiUndo !== null && aiUndo.after === form}
                  onUndo={() => {
                    if (aiUndo && aiUndo.after === form) setForm(aiUndo.before);
                    setAiUndo(null);
                  }}
                />
              )}
              <LegendModal
                open={guide.open}
                section={guide.section}
                onNavigate={guide.navigate}
                onClose={guide.close}
              />
              <ExampleModal
                open={examplesOpen}
                onClose={() => setExamplesOpen(false)}
                examples={EXAMPLES}
                onSelect={handleLoadExampleGuarded}
              />
              {criteriaModalOpen && (
                <FindNearbyModal
                  unitSystem={form.unitSystem}
                  onClose={() => setCriteriaModalOpen(false)}
                />
              )}
              <UserSettingsModal
                open={settingsOpen}
                onClose={() => {
                  setSettingsOpen(false);
                  setSettingsTab(undefined);
                }}
                unitSystem={form.unitSystem}
                initialTab={settingsTab}
              />
              <ConfirmModal
                open={confirmExampleOpen}
                title="Load example?"
                message="You have existing course data that will be replaced by the example. Do you want to continue?"
                confirmLabel="Load example"
                cancelLabel="Keep my data"
                onConfirm={handleConfirmLoadExample}
                onCancel={handleCancelLoadExample}
              />
              <ConfirmModal
                open={confirmResetOpen}
                title="Reset course?"
                message="This will clear your current course data and restore defaults. Continue?"
                confirmLabel="Reset"
                cancelLabel="Cancel"
                onConfirm={handleConfirmReset}
                onCancel={handleCancelReset}
              />
              <ConfirmModal
                open={confirmReduceSegmentsOpen}
                title="Reduce segment count?"
                message={`Reducing segment count will delete ${pendingDeletedSplitDistanceCount} split${pendingDeletedSplitDistanceCount === 1 ? "" : "s"} with distance values. Continue?`}
                confirmLabel="Reduce"
                cancelLabel="Cancel"
                onConfirm={() => {
                  if (pendingSegmentCountRaw != null) {
                    applySegmentCountChange(pendingSegmentCountRaw);
                  }
                  setConfirmReduceSegmentsOpen(false);
                  setPendingSegmentCountRaw(null);
                  setPendingDeletedSplitDistanceCount(0);
                }}
                onCancel={() => {
                  setConfirmReduceSegmentsOpen(false);
                  setPendingSegmentCountRaw(null);
                  setPendingDeletedSplitDistanceCount(0);
                }}
              />
              <ConfirmModal
                open={pendingUnitSystem !== null}
                title="Switch unit system?"
                message={`Switching from ${form.unitSystem === "imperial" ? "Imperial" : "Metric"} to ${pendingUnitSystem === "imperial" ? "Imperial" : "Metric"}. Convert existing distance and speed values to the new system, or keep the current numbers as-is?`}
                confirmLabel="Convert values"
                tone="primary"
                cancelLabel="Keep values"
                onConfirm={handleConvertUnitSystem}
                onCancel={handleKeepUnitSystemValues}
              />

              <GpxSearchModal
                open={gpxSearchOpen}
                onClose={() => setGpxSearchOpen(false)}
                unitSystem={form.unitSystem}
                initialMode={rwgpsRestorePending ? "route-id" : "collections"}
                initialRouteId={rwgpsRestorePending}
                onSelect={(track, routeName, routeId, pois, coursePoints) => {
                  handleGpxLoadDirect(
                    track,
                    routeName,
                    routeId,
                    pois,
                    coursePoints,
                  );
                  setRwgpsRestorePending(null);
                  setGpxSearchOpen(false);
                }}
              />
              {SERVER_FUNCTIONS_ENABLED && user && (
                <RacePlanModal
                  open={racePlanOpen}
                  onClose={() => setRacePlanOpen(false)}
                  savedVersion={racePlanSavedVersion}
                  openPlanId={activePlan?.id ?? null}
                  unsaved={
                    activePlan
                      ? isPlanDirty
                        ? {
                            name: activePlan.name,
                            canSave: activePlan.user_id === user.id,
                          }
                        : null
                      : isFormDirty
                        ? {
                            name: form.name?.trim() || "Course",
                            canSave: false,
                          }
                        : null
                  }
                  onSaveOpenPlan={saveBeforeOpening}
                  onChanged={handlePlanChanged}
                  onSaveCourse={() => {
                    setRacePlanOpen(false);
                    setSavePlanPublic(false);
                    setSavePlanOpen(true);
                  }}
                  onBrowseExamples={() => {
                    setRacePlanOpen(false);
                    setExamplesOpen(true);
                  }}
                  rideUserId={realtimeUserId}
                  onDeleted={(planId) => {
                    if (planId !== activePlan?.id) return;
                    // What is open is an unsaved plan now, with a new chat.
                    setActivePlan(null);
                    planGone();
                  }}
                  onLoad={(loadedForm, plan) => {
                    handleLoadRacePlan(loadedForm, plan);
                    setRacePlanOpen(false);
                  }}
                />
              )}
              {gpxTrack && showGpxExportModal && (
                <GpxExportModal
                  open={showGpxExportModal}
                  onClose={() => setShowGpxExportModal(false)}
                  segments={form.segments}
                  gpxTrack={gpxTrack}
                  splitBoundariesKm={splitBoundariesKm ?? []}
                  gpxProfiles={gpxProfiles ?? []}
                  unitSystem={form.unitSystem}
                  gpxWaypoints={gpxWaypoints}
                  rwgpsPois={rwgpsPois}
                  rwgpsCoursePoints={rwgpsCoursePoints}
                  defaultFileName={form.name?.trim() || "Course"}
                />
              )}
              {showExportModal && (
                <ExportModal
                  open={showExportModal}
                  onClose={() => setShowExportModal(false)}
                  onExportJson={handleExport}
                  jsonExportDisabled={Object.keys(allErrors).length > 0}
                  form={form}
                  result={result}
                  splitBoundariesKm={splitBoundariesKm}
                  gpxTrack={gpxTrack ?? []}
                  gpxProfiles={gpxProfiles}
                  rwgpsPois={rwgpsPois}
                  rwgpsCoursePoints={rwgpsCoursePoints}
                />
              )}
            </Suspense>
            <div
              className={
                activeTab !== "course" ? "tab-panel--hidden" : undefined
              }
            >
              {/* Course Settings Card */}
              <div className="course-settings-card">
                <div className="segment-body">
                  {/* Unit & Mode Toggles */}
                  <div className="toggle-row--inline">
                    <div className="toggle-row-label-group">
                      <span id="units-label">Units</span>
                    </div>
                    <div
                      className="toggle-group"
                      role="group"
                      aria-labelledby="units-label"
                    >
                      <button
                        type="button"
                        className={
                          form.unitSystem === "imperial" ? "active" : ""
                        }
                        onClick={() => requestUnitSystemChange("imperial")}
                      >
                        Imperial
                      </button>
                      <button
                        type="button"
                        className={form.unitSystem === "metric" ? "active" : ""}
                        onClick={() => requestUnitSystemChange("metric")}
                      >
                        Metric
                      </button>
                    </div>
                  </div>

                  <div className="toggle-row--inline">
                    <div className="toggle-row-label-group">
                      <span className="field-label-row">
                        <span id="mode-label">Distance Mode</span>
                        <HelpLink section="term-mode" />
                      </span>
                      <span className="hint">
                        {form.mode === "distance"
                          ? "Distance values define the length of each split."
                          : "Distance values define course mile-markers."}
                      </span>
                    </div>
                    <div
                      className="toggle-group"
                      role="group"
                      aria-labelledby="mode-label"
                    >
                      <button
                        type="button"
                        className={form.mode === "distance" ? "active" : ""}
                        onClick={() => update({ mode: "distance" })}
                      >
                        Split
                      </button>
                      <button
                        type="button"
                        className={
                          form.mode === "target_distance" ? "active" : ""
                        }
                        onClick={() => update({ mode: "target_distance" })}
                      >
                        Target
                      </button>
                    </div>
                  </div>

                  {/* Course-level inputs */}
                  <div className="field course-description-field">
                    <label htmlFor="course-description">Description</label>
                    <DraftTextarea
                      id="course-description"
                      className="course-description-textarea"
                      value={form.description ?? ""}
                      onCommit={(text) =>
                        update({ description: text.slice(0, 400) })
                      }
                      placeholder="Optional notes about this course…"
                      rows={3}
                      maxLength={400}
                      countClassName="course-description-charcount"
                    />
                  </div>

                  <div className="fields-grid">
                    <div className="field">
                      <FieldLabel htmlFor="course-init-speed" help="term-speed">
                        Speed ({sLabel}) *
                      </FieldLabel>
                      <NumberInput
                        id="course-init-speed"
                        step="any"
                        min="0"
                        value={form.init_moving_speed}
                        onChange={(v) => update({ init_moving_speed: v })}
                        placeholder="e.g. 16"
                      />
                      <FieldError fieldId="course-init-speed" />
                    </div>

                    <div className="field">
                      <FieldLabel
                        htmlFor="course-min-speed"
                        help="term-min-speed"
                      >
                        Min Speed ({sLabel}) *
                      </FieldLabel>
                      <NumberInput
                        id="course-min-speed"
                        step="1"
                        min="0"
                        value={form.min_moving_speed}
                        onChange={(v) => update({ min_moving_speed: v })}
                        placeholder="e.g. 14"
                      />
                      <FieldError fieldId="course-min-speed" />
                    </div>

                    <div className="field">
                      <FieldLabel
                        htmlFor="course-dtr"
                        help="term-down-time-ratio"
                      >
                        Down Time Ratio *
                      </FieldLabel>
                      <NumberInput
                        id="course-dtr"
                        step="0.05"
                        min="0"
                        max="1"
                        value={form.down_time_ratio}
                        onChange={(v) => update({ down_time_ratio: v })}
                        placeholder="e.g. 0.05"
                      />
                      <FieldError fieldId="course-dtr" />
                    </div>

                    <div className="field">
                      <FieldLabel
                        htmlFor="course-split-delta"
                        help="term-speed-delta"
                        title="Per-split speed change: positive builds, negative fades."
                      >
                        Speed ∆ ({sLabel}) *
                      </FieldLabel>
                      <NumberInput
                        id="course-split-delta"
                        step="0.05"
                        value={form.split_delta}
                        onChange={(v) => update({ split_delta: v })}
                        placeholder="0"
                      />
                      <FieldError fieldId="course-split-delta" />
                    </div>

                    <div className="field span-two-columns">
                      <FieldLabel
                        htmlFor="course-start-time"
                        help="start-time-timezone"
                      >
                        Start Time *
                      </FieldLabel>
                      <input
                        id="course-start-time"
                        type="datetime-local"
                        value={form.start_time}
                        onChange={(e) => update({ start_time: e.target.value })}
                      />
                      <FieldError fieldId="course-start-time" />
                      {form.timezone !== browserTimezone &&
                        (() => {
                          const hint = formatStartTimeHint(
                            form.start_time,
                            form.timezone,
                          );
                          return hint ? (
                            <span className="start-time-tz-hint">
                              Interpreted as {hint}
                            </span>
                          ) : null;
                        })()}
                    </div>

                    <div className="field span-two-columns">
                      <label htmlFor="course-tz">
                        Timezone
                        {detectedCourseTz &&
                          form.timezone !== detectedCourseTz && (
                            <button
                              type="button"
                              className="tz-reset-btn"
                              title="Reset to GPS auto-detected timezone"
                              onClick={() =>
                                update({ timezone: detectedCourseTz })
                              }
                            >
                              ✕ Reset to auto
                            </button>
                          )}
                      </label>
                      <TimezoneSelect
                        id="course-tz"
                        value={form.timezone}
                        onChange={(tz) => update({ timezone: tz })}
                      />
                      <FieldError fieldId="course-tz" />
                    </div>
                    <div className="field">
                      <label htmlFor="course-ss-mode">Sub-Split Mode</label>
                      <select
                        id="course-ss-mode"
                        value={form.sub_split_mode}
                        onChange={(e) =>
                          update({
                            sub_split_mode: e.target.value as SubSplitMode,
                          })
                        }
                      >
                        <option value="hour">Hourly</option>
                        <option value="even">Even</option>
                        <option value="fixed">Fixed Size</option>
                        <option value="custom">Custom</option>
                      </select>
                    </div>

                    {form.sub_split_mode === "even" && (
                      <div className="field">
                        <label htmlFor="course-ss-count">Count *</label>
                        <NumberInput
                          id="course-ss-count"
                          min="1"
                          step="1"
                          value={form.sub_split_count ?? ""}
                          onChange={(v) => update({ sub_split_count: v })}
                          placeholder="1"
                        />
                        <FieldError fieldId="course-ss-count" />
                      </div>
                    )}

                    {form.sub_split_mode === "fixed" && (
                      <>
                        <div className="field">
                          <label htmlFor="course-ss-distance">
                            Size ({distanceLabel(form.unitSystem)}) *
                          </label>
                          <NumberInput
                            id="course-ss-distance"
                            step="any"
                            value={form.sub_split_distance ?? ""}
                            onChange={(v) => update({ sub_split_distance: v })}
                            placeholder="e.g. 20"
                          />
                          <FieldError fieldId="course-ss-distance" />
                        </div>
                        <div className="field">
                          <label htmlFor="course-ss-threshold">
                            Last Threshold ({distanceLabel(form.unitSystem)}) *
                          </label>
                          <NumberInput
                            id="course-ss-threshold"
                            step="any"
                            value={form.last_sub_split_threshold ?? ""}
                            onChange={(v) =>
                              update({ last_sub_split_threshold: v })
                            }
                            placeholder="e.g. 10"
                          />
                          <FieldError fieldId="course-ss-threshold" />
                        </div>
                      </>
                    )}

                    {form.sub_split_mode === "custom" && (
                      <div className="field field--full-width">
                        <label htmlFor="course-ss-distances">
                          Distances (comma-sep.) *
                        </label>
                        <input
                          id="course-ss-distances"
                          type="text"
                          value={form.sub_split_distances ?? ""}
                          onChange={(e) =>
                            update({ sub_split_distances: e.target.value })
                          }
                          placeholder="e.g. 10, 20, 30"
                        />
                        <FieldError fieldId="course-ss-distances" />
                      </div>
                    )}

                    <div className="field">
                      <label htmlFor="course-seg-count"># of Segments</label>
                      <NumberInput
                        id="course-seg-count"
                        min="1"
                        step="1"
                        value={form.segmentCount}
                        onChange={(v) => handleSegmentCountChange(v)}
                        placeholder="1"
                      />
                      <FieldError fieldId="course-seg-count" />
                    </div>
                  </div>

                  {/* Segments Toolbar */}
                  <div className="segments-toolbar">
                    <div className="segments-toolbar-left">
                      <button
                        className="segments-toggle-btn"
                        onClick={() => setCollapseAllSignal((s) => s + 1)}
                        title="Collapse all segments and their splits"
                      >
                        <i className="fa-solid fa-angles-up"></i> Collapse
                      </button>
                      <button
                        className="segments-toggle-btn"
                        onClick={() => setExpandAllSignal((s) => s + 1)}
                        title="Expand all segments (splits stay collapsed)"
                      >
                        <i className="fa-solid fa-angles-down"></i> Expand
                      </button>
                    </div>
                    <div className="segments-toolbar-right">
                      <button
                        type="button"
                        className="segments-toggle-btn"
                        onClick={() => setQuickSetupOpen(true)}
                        title="Lay out segments and splits along the route"
                      >
                        <i className="fa-solid fa-bolt"></i>{" "}
                        <span className="lbl-long">Quick Setup</span>
                        <span className="lbl-short">Setup</span>
                      </button>
                      {gpxStartCity && (
                        <button
                          type="button"
                          className="segments-toggle-btn"
                          onClick={handleAutoName}
                          title="Name all splits and segments using their nearest cities"
                        >
                          <i className="fa-solid fa-tags"></i>{" "}
                          <span className="lbl-long">Auto-Name</span>
                          <span className="lbl-short">Name</span>
                        </button>
                      )}
                      <AutoNameOutdatedBadge
                        outdated={showAutoNamePrompt ? outdatedAutoNames : []}
                        onRename={() => {
                          // Work out the list again: the plan may have
                          // changed since the last check.
                          const items = currentOutdatedAutoNames();
                          if (form.autoName && items.length)
                            commitAutoNames(
                              items,
                              new Set(items.map((it) => it.id)),
                              form.autoName,
                            );
                        }}
                        onReview={() => setAutoNameOpen(true)}
                        onKeep={() => {
                          setForm((prev) =>
                            keepCurrentNames(prev, currentOutdatedAutoNames()),
                          );
                          setOutdatedAutoNames([]);
                        }}
                        onDismiss={() =>
                          setAutoNameDismissed(
                            outdatedSignature(outdatedAutoNames),
                          )
                        }
                      />
                    </div>
                  </div>
                  <AutoNameUndoToast
                    renamedCount={
                      autoNameUndoAvailable ? autoNameUndo!.count : null
                    }
                    onUndo={() => {
                      if (autoNameUndo)
                        setForm((prev) =>
                          restoreNames(prev, autoNameUndo.snapshot),
                        );
                      setAutoNameUndo(null);
                    }}
                    onUndoExpired={clearAutoNameUndo}
                  />
                  {/* Pagination controls — always present so page-size preference persists */}
                  <div className="seg-pagination">
                    <button
                      type="button"
                      className="seg-page-btn seg-page-btn--first"
                      disabled={clampedSegPage === 0}
                      onClick={() => setSegPage(0)}
                      title="First page"
                    >
                      «
                    </button>
                    <button
                      type="button"
                      className="seg-page-btn"
                      disabled={clampedSegPage === 0}
                      onClick={() => setSegPage((p) => Math.max(0, p - 1))}
                      title="Previous page"
                    >
                      ‹<span className="lbl-long"> Prev</span>
                    </button>
                    <span className="seg-page-label">
                      {totalSegPages > 1
                        ? `Segments ${clampedSegPage * segPageSize + 1}-${Math.min(
                            (clampedSegPage + 1) * segPageSize,
                            form.segments.length,
                          )} of ${form.segments.length}`
                        : `${form.segments.length} segment${form.segments.length !== 1 ? "s" : ""}`}
                    </span>
                    <button
                      type="button"
                      className="seg-page-btn"
                      disabled={clampedSegPage >= totalSegPages - 1}
                      onClick={() =>
                        setSegPage((p) => Math.min(totalSegPages - 1, p + 1))
                      }
                      title="Next page"
                    >
                      <span className="lbl-long">Next </span>›
                    </button>
                    <button
                      type="button"
                      className="seg-page-btn seg-page-btn--last"
                      disabled={clampedSegPage >= totalSegPages - 1}
                      onClick={() => setSegPage(Math.max(0, totalSegPages - 1))}
                      title="Last page"
                    >
                      »
                    </button>
                    <select
                      className="seg-page-size"
                      value={segPageSize}
                      onChange={(e) => {
                        const newSize = Number(e.target.value);
                        // Keep the first visible segment on screen after resize.
                        const firstVisible = clampedSegPage * segPageSize;
                        setSegPageSize(newSize);
                        setSegPage(Math.floor(firstVisible / newSize));
                      }}
                      title="Segments per page"
                    >
                      <option value={5}>5 / page</option>
                      <option value={10}>10 / page</option>
                      <option value={20}>20 / page</option>
                    </select>
                  </div>
                  <div className="segments-container">
                    {form.segments
                      .slice(
                        clampedSegPage * segPageSize,
                        (clampedSegPage + 1) * segPageSize,
                      )
                      .flatMap((seg, localIdx) => {
                        const i = clampedSegPage * segPageSize + localIdx;
                        const totalOnPage = Math.min(
                          segPageSize,
                          form.segments.length - clampedSegPage * segPageSize,
                        );
                        const isLastOnPage = localIdx === totalOnPage - 1;
                        const segEl = (
                          <SegmentFormComponent
                            key={i}
                            segIndex={i}
                            value={seg}
                            onChange={(s) => updateSegment(i, s)}
                            unitSystem={form.unitSystem}
                            mode={form.mode}
                            isLastSeg={i === form.segments.length - 1}
                            totalSegments={form.segments.length}
                            onMoveSplitToPrevSeg={(splitIdx) =>
                              moveSplitToPrevSeg(i, splitIdx)
                            }
                            onMoveSplitToNextSeg={(splitIdx) =>
                              moveSplitToNextSeg(i, splitIdx)
                            }
                            onDeleteSplit={(splitIdx) =>
                              deleteSplit(i, splitIdx)
                            }
                            onInsertSplitAfter={(splitIdx) =>
                              insertSplitAfter(i, splitIdx)
                            }
                            onMoveSplitEnd={(splitIdx, km, restPatch) =>
                              moveSplitEndTo(i, splitIdx, km, restPatch)
                            }
                            moveEndMaxKms={moveEndMaxKms?.[i]}
                            canDeleteSegment={form.segments.length > 1}
                            onDeleteSegment={() => deleteSegment(i)}
                            prevSegNullified={
                              i > 0 ? !!form.segments[i - 1].nullified : false
                            }
                            nextSegNullified={
                              i < form.segments.length - 1
                                ? !!form.segments[i + 1].nullified
                                : false
                            }
                            gpxProfiles={gpxProfiles?.[i] ?? null}
                            gpxTrack={gpxTrack}
                            courseTz={form.timezone}
                            courseSplitMode={form.sub_split_mode}
                            splitStatuses={splitGpxStatuses[i]}
                            cityLabels={cityLabels[i]}
                            cityFetching={cityFetching[i]}
                            cumulativeDists={
                              splitCumulativeDists?.[i] ?? undefined
                            }
                            segmentStartDist={
                              i === 0
                                ? 0
                                : (splitCumulativeDists?.[i - 1]?.[
                                    form.segments[i - 1].splits.length - 1
                                  ] ?? null)
                            }
                            gpxTotalDist={gpxTotalDistUser}
                            segmentStartCity={
                              i === 0
                                ? gpxStartCity
                                : (cityLabels[i - 1]?.[
                                    form.segments[i - 1].splits.length - 1
                                  ] ?? null)
                            }
                            expandSignal={
                              mapNavTarget?.segIdx === i
                                ? mapNavTarget.rev
                                : undefined
                            }
                            expandSplitIdx={
                              mapNavTarget?.segIdx === i
                                ? mapNavTarget.splitIdx
                                : -1
                            }
                            expandTab={
                              mapNavTarget?.segIdx === i
                                ? mapNavTarget.tab
                                : undefined
                            }
                            collapseSignal={collapseAllSignal || undefined}
                            expandAllSignal={expandAllSignal || undefined}
                            splitResults={
                              result?.segment_details[i]?.split_details ??
                              undefined
                            }
                            segmentResult={result?.segment_details[i] ?? null}
                            etaMarginOpen={userSettings.etaMarginOpen}
                            etaMarginClose={userSettings.etaMarginClose}
                            onZoomToSegment={
                              gpxTrack
                                ? () => handleZoomToSegment(i)
                                : undefined
                            }
                            onZoomToSplit={
                              gpxTrack
                                ? (splitIdx: number) =>
                                    handleZoomToSplit(i, splitIdx)
                                : undefined
                            }
                            rwgpsRouteId={form.rwgpsRouteId ?? null}
                          />
                        );
                        if (isLastOnPage) return [segEl];
                        return [
                          segEl,
                          <InsertZone
                            key={`insert-seg-${i}`}
                            onInsert={() => insertSegment(i)}
                            label={`Insert segment after segment ${i + 1}`}
                          />,
                        ];
                      })}
                  </div>
                </div>
              </div>
            </div>
            {activeTab === "fueling" && (
              <Suspense fallback={<div className="map-loading">Loading…</div>}>
                <FuelingView
                  result={result}
                  form={form}
                  fluidUnits={resolveFluidUnits(
                    userSettings.nutrition.fluidUnits,
                    form.unitSystem,
                  )}
                  onEditPlan={setFuelingTarget}
                  onRemovePlan={(segIdx, splitIdx) =>
                    setSplitNutrition(segIdx, splitIdx, undefined)
                  }
                />
              </Suspense>
            )}
            {fuelingTarget && (
              <Suspense fallback={null}>
                <FuelingPlannerModal
                  key={`${fuelingTarget.segIdx}:${fuelingTarget.splitIdx}`}
                  target={fuelingTarget}
                  settings={userSettings.nutrition}
                  sweatTests={userSettings.sweatTests}
                  units={resolveFluidUnits(
                    userSettings.nutrition.fluidUnits,
                    form.unitSystem,
                  )}
                  savedItems={userSettings.fuelSavedItems ?? []}
                  onUnitsChange={(units) => {
                    // Flipping the switch makes it the rider's own choice,
                    // kept across courses until reset in Settings.
                    updateUserSettings({
                      nutrition: {
                        ...userSettings.nutrition,
                        fluidUnits: units,
                      },
                    }).catch((error) =>
                      console.warn("[user_settings] units not synced:", error),
                    );
                  }}
                  onSavedItemsChange={(items) => {
                    updateUserSettings({ fuelSavedItems: items }).catch(
                      (error) =>
                        console.warn(
                          "[user_settings] saved items not synced:",
                          error,
                        ),
                    );
                  }}
                  onSave={(target, document) => {
                    setSplitNutrition(target.segIdx, target.splitIdx, document);
                    setFuelingTarget(null);
                  }}
                  onClose={() => setFuelingTarget(null)}
                />
              </Suspense>
            )}
            {activeTab === "race_sheet" && (
              <div className="projections-tab">
                {result && (
                  <div className="course-proj-summary">
                    {form.description?.trim() && (
                      <div
                        className={`split-results-notes split-results-notes--clampable${descExpanded ? " split-results-notes--open" : ""}`}
                        onClick={() => setDescExpanded((v) => !v)}
                      >
                        <div className="split-results-notes-header">
                          <i
                            className="fa-solid fa-note-sticky"
                            aria-hidden="true"
                          />
                          <span className="split-results-notes-label">
                            Course Description
                          </span>
                        </div>
                        <div className="split-results-notes-body">
                          {form.description.trim()}
                        </div>
                      </div>
                    )}
                    <div className="split-results-panel">
                      <dl className="split-results-grid race-summary-grid">
                        <div>
                          <dt title="Course start time">Start</dt>
                          <dd>{fmtInTz(result.start_time, form.timezone)}</dd>
                        </div>
                        <div>
                          <dt title="Course end time">End</dt>
                          <dd>
                            {fmtInTz(
                              result.end_time,
                              courseEndTz ?? form.timezone,
                            )}
                            {courseEndTz && courseEndTz !== form.timezone && (
                              <span className="split-end-tz">
                                {fmtInTz(result.end_time, form.timezone)}
                              </span>
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt title="Total course distance">Distance</dt>
                          <dd>
                            {result.distance.toLocaleString(undefined, {
                              minimumFractionDigits: 1,
                              maximumFractionDigits: 1,
                            })}{" "}
                            {dLabel}
                          </dd>
                        </div>
                        <div>
                          <dt title="Total elapsed time">Elapsed</dt>
                          <dd title={fmtDur(result.elapsed_time_hours, "full")}>
                            {fmtDur(result.elapsed_time_hours)}
                          </dd>
                        </div>
                        <div
                          className={
                            Math.abs(result.sleep_time_hours) < 1 / 3600
                              ? "rs-row--redundant"
                              : undefined
                          }
                        >
                          <dt title="Time spent actively riding or moving">
                            Active
                          </dt>
                          <dd
                            title={fmtDur(
                              Math.max(
                                0,
                                result.elapsed_time_hours -
                                  result.sleep_time_hours,
                              ),
                              "full",
                            )}
                          >
                            {fmtDur(
                              Math.max(
                                0,
                                result.elapsed_time_hours -
                                  result.sleep_time_hours,
                              ),
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt title="Time spent moving (excludes down time)">
                            Moving
                          </dt>
                          <dd title={fmtDur(result.moving_time_hours, "full")}>
                            {fmtDur(result.moving_time_hours)}
                          </dd>
                        </div>
                        <div>
                          <dt title="Time stopped or inactive">Down</dt>
                          <dd title={fmtDur(result.down_time_hours, "full")}>
                            {fmtDur(result.down_time_hours)}
                          </dd>
                        </div>
                        <div
                          className={
                            Math.abs(result.sleep_time_hours) < 1 / 3600
                              ? "rs-row--redundant"
                              : undefined
                          }
                        >
                          <dt title="Sleep time across the course">Sleep</dt>
                          <dd title={fmtDur(result.sleep_time_hours, "full")}>
                            {fmtDur(result.sleep_time_hours)}
                          </dd>
                        </div>
                        <div
                          className={
                            Math.abs(result.adjustment_time_hours) < 1 / 3600
                              ? "rs-row--redundant"
                              : undefined
                          }
                        >
                          <dt title="Time spent on adjustments (rest stops, etc.)">
                            Adj Time
                          </dt>
                          <dd
                            title={fmtDur(result.adjustment_time_hours, "full")}
                          >
                            {fmtDur(result.adjustment_time_hours)}
                          </dd>
                        </div>
                        <div
                          className={
                            Math.abs(result.transit_time_hours) < 1 / 3600
                              ? "rs-row--redundant"
                              : undefined
                          }
                        >
                          <dt title="Time spent on transit segments">
                            Transit
                          </dt>
                          <dd title={fmtDur(result.transit_time_hours, "full")}>
                            {fmtDur(result.transit_time_hours)}
                          </dd>
                        </div>
                        <div>
                          <dt title="Average moving speed across ride segments (excludes transit)">
                            Speed
                          </dt>
                          <dd>
                            {rideOnlyTotals.movingH > 0
                              ? (
                                  rideOnlyTotals.distance /
                                  rideOnlyTotals.movingH
                                ).toFixed(2)
                              : "0.00"}{" "}
                            {sLabel}
                          </dd>
                        </div>
                        <div>
                          <dt title="Average pace across ride segments (excludes transit)">
                            Pace
                          </dt>
                          <dd>
                            {(rideOnlyTotals.activeH > 0
                              ? rideOnlyTotals.distance / rideOnlyTotals.activeH
                              : 0
                            ).toFixed(2)}{" "}
                            {sLabel}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <button
                      type="button"
                      className="optional-toggle"
                      onClick={() => setShowCourseResultsGrid((v) => !v)}
                    >
                      <span
                        className={`chevron${showCourseResultsGrid ? " open" : ""}`}
                      >
                        ▶
                      </span>
                      More details
                    </button>

                    {showCourseResultsGrid && (
                      <div className="split-results-panel">
                        <dl className="split-results-grid">
                          <div>
                            <dt title="Moving-time ratio: active first, course elapsed in parentheses">
                              Moving Ratio
                            </dt>
                            <dd
                              className="proj-segment-ratio-value"
                              title={formatRawDualRatio(
                                result.moving_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                                result.elapsed_time_hours,
                              )}
                            >
                              {formatRatioPercent(
                                result.moving_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                              )}{" "}
                              (
                              {formatRatioPercent(
                                result.moving_time_hours,
                                result.elapsed_time_hours,
                              )}
                              )
                            </dd>
                          </div>
                          <div>
                            <dt title="Down-time ratio: active first, course elapsed in parentheses">
                              Down Ratio
                            </dt>
                            <dd
                              className="proj-segment-ratio-value"
                              title={formatRawDualRatio(
                                result.down_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                                result.elapsed_time_hours,
                              )}
                            >
                              {formatRatioPercent(
                                result.down_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                              )}{" "}
                              (
                              {formatRatioPercent(
                                result.down_time_hours,
                                result.elapsed_time_hours,
                              )}
                              )
                            </dd>
                          </div>
                          <div>
                            <dt title="Sleep-time ratio: active first, course elapsed in parentheses">
                              Sleep Ratio
                            </dt>
                            <dd
                              className="proj-segment-ratio-value"
                              title={formatRawDualRatio(
                                result.sleep_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                                result.elapsed_time_hours,
                              )}
                            >
                              {formatRatioPercent(
                                result.sleep_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                              )}{" "}
                              (
                              {formatRatioPercent(
                                result.sleep_time_hours,
                                result.elapsed_time_hours,
                              )}
                              )
                            </dd>
                          </div>
                          <div>
                            <dt title="Adjustment ratio: active first, course elapsed in parentheses">
                              Adj Ratio
                            </dt>
                            <dd
                              className="proj-segment-ratio-value"
                              title={formatRawDualRatio(
                                result.adjustment_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                                result.elapsed_time_hours,
                              )}
                            >
                              {formatRatioPercent(
                                result.adjustment_time_hours,
                                Math.max(
                                  0,
                                  result.elapsed_time_hours -
                                    result.sleep_time_hours,
                                ),
                              )}{" "}
                              (
                              {formatRatioPercent(
                                result.adjustment_time_hours,
                                result.elapsed_time_hours,
                              )}
                              )
                            </dd>
                          </div>
                          <div>
                            <dt title="Down time divided by moving time, with course elapsed time in parentheses">
                              Down / Moving
                            </dt>
                            <dd
                              className="proj-segment-ratio-value"
                              title={formatRawRatio(
                                result.down_time_hours,
                                result.moving_time_hours,
                              )}
                            >
                              {formatRatioPercent(
                                result.down_time_hours,
                                result.moving_time_hours,
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt title="Active time divided by elapsed time, with course elapsed time in parentheses">
                              Active / Elapsed
                            </dt>
                            <dd
                              className="proj-segment-ratio-value"
                              title={formatRawRatio(
                                result.elapsed_time_hours -
                                  result.sleep_time_hours,
                                result.elapsed_time_hours,
                              )}
                            >
                              {formatRatioPercent(
                                result.elapsed_time_hours -
                                  result.sleep_time_hours,
                                result.elapsed_time_hours,
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt title="Average distance per split">
                              Avg Split Distance
                            </dt>
                            <dd>
                              {(totalSplitCount > 0
                                ? result.distance / totalSplitCount
                                : 0
                              ).toFixed(2)}
                              {` ${dLabel}`}
                            </dd>
                          </div>
                          <div>
                            <dt title="Average elevation gain/loss per split">
                              Avg Split Elevation
                            </dt>
                            <dd>
                              {avgSplitElevation ? (
                                <>
                                  <i className="fa-solid fa-arrow-up" />{" "}
                                  {avgSplitElevation.gain.toLocaleString()} /{" "}
                                  <i className="fa-solid fa-arrow-down" />{" "}
                                  {avgSplitElevation.loss.toLocaleString()}{" "}
                                  {avgSplitElevation.unit}
                                </>
                              ) : (
                                "-"
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt title="Average split difficulty score (0-100)">
                              Avg Difficulty
                            </dt>
                            <dd>
                              {avgSplitDifficulty
                                ? `${avgSplitDifficulty.total}/100`
                                : "-"}
                            </dd>
                          </div>
                          <div>
                            <dt title="Average climb, technical descent, and variability subscores per split">
                              Avg Subs (C/D/V)
                            </dt>
                            <dd>
                              {avgSplitDifficulty
                                ? `${avgSplitDifficulty.climb}/${avgSplitDifficulty.technicalDescent}/${avgSplitDifficulty.variability}`
                                : "-"}
                            </dd>
                          </div>
                          {splitMetricsData.length > 0 && (
                            <div style={{ gridColumn: "1 / -1" }}>
                              <dt title="Per-split chart of distance, elevation gain/loss, estimated difficulty, and component subscores">
                                Split Metrics
                              </dt>
                              <dd>
                                <SplitMetricsChart
                                  data={splitMetricsData}
                                  unitSystem={form.unitSystem}
                                  distanceLabel={dLabel}
                                  hasGpxMetrics={
                                    !!gpxProfiles &&
                                    gpxProfiles.flat().length > 0
                                  }
                                  onZoomToSplit={
                                    gpxTrack ? handleZoomToSplit : undefined
                                  }
                                />
                              </dd>
                            </div>
                          )}
                          {courseWindStats?.windDir && (
                            <div style={{ gridColumn: "1 / -1" }}>
                              <dt title="Proportion of hourly forecast samples with wind from each cardinal direction">
                                Wind Direction
                              </dt>
                              <dd>
                                {"N "}
                                {courseWindStats.windDir.N}%{" · "}
                                {"E "}
                                {courseWindStats.windDir.E}%{" · "}
                                {"S "}
                                {courseWindStats.windDir.S}%{" · "}
                                {"W "}
                                {courseWindStats.windDir.W}%
                              </dd>
                            </div>
                          )}
                          {courseWindStats?.windImpact && (
                            <div style={{ gridColumn: "1 / -1" }}>
                              <dt title="Proportion of hourly samples by wind angle relative to route bearing: headwind (≤45° ahead), crosswind (45-135°), tailwind (≥135° behind)">
                                Wind Impact
                              </dt>
                              <dd>
                                <i className="fa-solid fa-arrow-up" />{" "}
                                {courseWindStats.windImpact.head}% head{" · "}
                                <i className="fa-solid fa-arrows-left-right" />{" "}
                                {courseWindStats.windImpact.cross}% cross{" · "}
                                <i className="fa-solid fa-arrow-down" />{" "}
                                {courseWindStats.windImpact.tail}% tail
                              </dd>
                            </div>
                          )}
                          {courseGpx && (
                            <>
                              <div style={{ gridColumn: "1 / -1" }}>
                                <dt title="% of course distance in each absolute-grade bucket">
                                  Grade Distribution
                                </dt>
                                <dd>
                                  <GradeDistributionBar
                                    gradeBuckets={courseGpx.gradeBuckets}
                                  />
                                </dd>
                              </div>
                              <div>
                                <dt title="Steepest descent grade across the course">
                                  Min Grade
                                </dt>
                                <dd>{courseGpx.minGradePct.toFixed(1)}%</dd>
                              </div>
                              <div>
                                <dt title="Steepest ascent grade across the course">
                                  Max Grade
                                </dt>
                                <dd>{courseGpx.maxGradePct.toFixed(1)}%</dd>
                              </div>
                            </>
                          )}
                        </dl>
                      </div>
                    )}
                  </div>
                )}

                <div className="segments-toolbar">
                  <div className="segments-toolbar-left">
                    <button
                      className="segments-toggle-btn"
                      onClick={() => setCollapseAllSignal((s) => s + 1)}
                      title="Collapse all segments and their splits"
                    >
                      <i className="fa-solid fa-angles-up"></i> Collapse
                    </button>
                    <button
                      className="segments-toggle-btn"
                      onClick={() => setExpandAllSignal((s) => s + 1)}
                      title="Expand all segments (splits stay collapsed)"
                    >
                      <i className="fa-solid fa-angles-down"></i> Expand
                    </button>
                  </div>
                </div>

                <div className="seg-pagination">
                  <button
                    type="button"
                    className="seg-page-btn seg-page-btn--first"
                    disabled={clampedSegPage === 0}
                    onClick={() => setSegPage(0)}
                    title="First page"
                  >
                    «
                  </button>
                  <button
                    type="button"
                    className="seg-page-btn"
                    disabled={clampedSegPage === 0}
                    onClick={() => setSegPage((p) => Math.max(0, p - 1))}
                    title="Previous page"
                  >
                    <i className="fa-solid fa-chevron-left"></i>
                  </button>
                  <span className="seg-page-label">
                    {totalSegPages > 1
                      ? `Segments ${clampedSegPage * segPageSize + 1}-${Math.min(
                          (clampedSegPage + 1) * segPageSize,
                          form.segments.length,
                        )} of ${form.segments.length}`
                      : `${form.segments.length} segment${form.segments.length !== 1 ? "s" : ""}`}
                  </span>
                  <button
                    type="button"
                    className="seg-page-btn"
                    disabled={clampedSegPage >= totalSegPages - 1}
                    onClick={() =>
                      setSegPage((p) => Math.min(totalSegPages - 1, p + 1))
                    }
                    title="Next page"
                  >
                    <i className="fa-solid fa-chevron-right"></i>
                  </button>
                  <button
                    type="button"
                    className="seg-page-btn seg-page-btn--last"
                    disabled={clampedSegPage >= totalSegPages - 1}
                    onClick={() => setSegPage(Math.max(0, totalSegPages - 1))}
                    title="Last page"
                  >
                    <i className="fa-solid fa-angle-double-right"></i>
                  </button>
                  <select
                    className="seg-page-size"
                    value={segPageSize}
                    onChange={(e) => {
                      const newSize = Number(e.target.value);
                      const firstVisible = clampedSegPage * segPageSize;
                      setSegPageSize(newSize);
                      setSegPage(Math.floor(firstVisible / newSize));
                    }}
                    title="Segments per page"
                  >
                    <option value={5}>5 / page</option>
                    <option value={10}>10 / page</option>
                    <option value={20}>20 / page</option>
                  </select>
                </div>

                <Suspense
                  fallback={<div className="map-loading">Loading…</div>}
                >
                  <ProjectionsView
                    result={result}
                    form={form}
                    unitSystem={form.unitSystem}
                    courseTz={form.timezone}
                    courseStartCity={gpxStartCity}
                    segmentIndexes={pagedSegmentIndexes}
                    mapNavTarget={mapNavTarget}
                    collapseSignal={collapseAllSignal}
                    expandAllSignal={expandAllSignal}
                    gpxTrack={gpxTrack}
                    cityLabels={cityLabels}
                    cityFetching={cityFetching}
                    gpxProfiles={gpxProfiles}
                    splitCumulativeDists={splitCumulativeDists}
                    gpxTotalDist={gpxTotalDistUser}
                    etaMarginOpen={userSettings.etaMarginOpen}
                    etaMarginClose={userSettings.etaMarginClose}
                    splitWeather={splitWeather}
                    hourlyWeather={hourlyWeather}
                    onZoomToSegment={handleZoomToSegment}
                    onZoomToSplit={handleZoomToSplit}
                  />
                </Suspense>
              </div>
            )}
            {activeTab === "realtime" &&
              (enableRealtimeView || flagsLoading) && (
                <LazyRealtimeTab
                  userId={realtimeUserId}
                  etaMarginOpen={userSettings.etaMarginOpen}
                  etaMarginClose={userSettings.etaMarginClose}
                  gpxTrack={gpxTrack}
                  plan={
                    activePlan && {
                      id: activePlan.id,
                      name: activePlan.name,
                      isMine: activePlan.user_id === realtimeUserId,
                    }
                  }
                  startBlocked={startRideBlocked}
                  hasUnsavedChanges={activePlan ? isPlanDirty : isFormDirty}
                  onStart={requestStartRide}
                  onOpenPlan={openPlanOfRide}
                />
              )}
          </div>

          <QuickSetupDialog
            open={quickSetupOpen}
            unitSystem={form.unitSystem}
            gpxTotal={gpxTotalDistUser}
            currentEnd={quickSetupCurrentEnd}
            currentSegments={form.segments.length}
            routePoints={quickSetupRoutePoints}
            prefs={userSettings.quickSetup}
            onCancel={() => setQuickSetupOpen(false)}
            onBuild={handleQuickSetupBuild}
          />
          <ConfirmModal
            open={quickSetupPending !== null}
            title="Replace the plan?"
            message={quickSetupReplaceMessage}
            confirmLabel="Replace"
            cancelLabel="Go back"
            onConfirm={() => {
              if (quickSetupPending) applyQuickSetup(quickSetupPending);
              setQuickSetupPending(null);
            }}
            onCancel={() => setQuickSetupPending(null)}
          />

          {startRideOpen && user && activePlan && (
            <StartRideDialog
              userId={user.id}
              planId={activePlan.id}
              planName={form.name?.trim() || "Untitled"}
              buildSnapshot={() => buildSnapshot()}
              onSave={isPlanDirty ? saveBeforeStart : null}
              onClose={() => setStartRideOpen(false)}
              onStarted={() => {
                setStartRideOpen(false);
                setActiveTab("realtime");
              }}
            />
          )}
          {rideConflict && activePlan && (
            <RideConflictDialog
              conflict={rideConflict}
              planName={activePlan.name}
              busy={savePlanSaving}
              onSaveCopy={() => {
                setRideConflict(null);
                setSavingCopy(true);
                setSavePlanPublic(activePlan.is_public);
                setSavePlanError(null);
                setSavePlanOpen(true);
              }}
              onErase={() => void handleUpdatePlan(rideConflict.rideId)}
              onClose={() => setRideConflict(null)}
            />
          )}
          {unsentOnSignOut > 0 && (
            <ConfirmModal
              open
              title="Sign out?"
              message={`${unsentOnSignOut} logged ride ${unsentOnSignOut === 1 ? "time hasn't" : "times haven't"} been sent yet. Signing out deletes ${unsentOnSignOut === 1 ? "it" : "them"} from this device. Connect to the internet first to keep ${unsentOnSignOut === 1 ? "it" : "them"}.`}
              confirmLabel="Sign out anyway"
              onConfirm={finishSignOut}
              onCancel={() => setUnsentOnSignOut(0)}
            />
          )}

          <AutoNameDialog
            open={autoNameOpen}
            form={form}
            cityLabels={cityLabels}
            startCity={gpxStartCity}
            labelsLoading={cityLookupBusy}
            missingPlaces={missingPlaceCount}
            onRetryLookups={retryCityLookups}
            onCancel={() => setAutoNameOpen(false)}
            onApply={commitAutoNames}
          />
        </div>
      </FieldErrorContext.Provider>
    </AllErrorsContext.Provider>
  );
}
