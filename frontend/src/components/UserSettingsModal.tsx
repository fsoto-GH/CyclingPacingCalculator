import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AmenityContext } from "../amenityContext";
import { useAppSettings } from "../AppSettingsContext";
import { AMENITY_LIST } from "../calculator/nearbyStops";
import {
  MAP_TILE_LAYERS,
  GOOGLE_TILE_LAYER_KEYS,
  type MapTileLayerKey,
} from "../calculator/mapTileLayers";
import type { UnitSystem } from "../types";
import {
  nutritionSettingsDraft,
  parseNutritionSettings,
  type NutritionSettingsDraft,
} from "../nutritionSettings";
import { cToF, fToC, planSweat } from "../sweatLog";
import { TitleWithHelp } from "./HelpLink";
import {
  CUE_UNPAVED_MIN_KM_RANGE,
  DEFAULT_CUE_UNPAVED_MIN_KM,
} from "../calculator/courseCues";
import {
  CLIMB_STEEP_PCT_RANGE,
  DEFAULT_CLIMB_MIN_CAT,
  DEFAULT_CLIMB_STEEP_PCT,
  type ClimbMinCat,
} from "../calculator/climbs";
import { StopTypeChecks } from "./StopTypeChecks";
import AssistantSettings, { type ReviewLimitsDraft } from "./AssistantSettings";
import { DEFAULT_EFFORT, DEFAULT_MODEL } from "../ai/models";
import {
  REVIEW_LIMIT_DEFAULTS,
  REVIEW_LIMIT_RANGES,
  type ReviewLimits,
} from "../ai/reviewLimits";

const SweatLogModal = lazy(() => import("./SweatLogModal"));

type NutritionField = {
  key: keyof NutritionSettingsDraft;
  label: string;
  description: string;
  min: number;
  max?: number;
  step: number | "any";
  optional?: boolean;
};

const NUTRITION_GROUPS: {
  title: string;
  hint?: string;
  sweatLog?: boolean;
  fields: NutritionField[];
}[] = [
  {
    title: "Hourly targets",
    hint: "Starting rates for every hour of a new plan; change any hour in the planner. Leave fluid or sodium blank to fill it from your sweat test.",
    fields: [
      {
        key: "targetCarbsGph",
        label: "Carbs (g/h)",
        description: "Blank starts at 0.",
        min: 0,
        step: "any",
        optional: true,
      },
      {
        key: "targetSodiumMgph",
        label: "Sodium (mg/h)",
        description: "Blank uses the sweat test, else 0.",
        min: 0,
        step: "any",
        optional: true,
      },
      {
        key: "targetFluidMlph",
        label: "Fluid (ml/h)",
        description: "Blank uses the sweat test, else 0.",
        min: 0,
        step: "any",
        optional: true,
      },
    ],
  },
  {
    title: "Sweat test",
    sweatLog: true,
    fields: [
      {
        key: "sweatRateLph",
        label: "Sweat rate (L/h)",
        description:
          "Fluid lost per hour. Typed in, it replaces your sweat log; blank uses the log.",
        min: 0,
        step: "any",
        optional: true,
      },
      {
        key: "allowedDeficitL",
        label: "Allowed fluid deficit (L)",
        description:
          "Fluid loss allowed in each split, spread over its hours; a ride with several splits allows it in every one. Blank means no deficit.",
        min: 0,
        step: "any",
        optional: true,
      },
      {
        key: "sweatSodiumMgL",
        label: "Sweat sodium (mg/L)",
        description:
          "Sodium per litre of sweat. Blank uses the average of logged tests that have it.",
        min: 0,
        step: "any",
        optional: true,
      },
      {
        key: "sodiumSharePct",
        label: "Sodium replaced (%)",
        description:
          "Share of sweat sodium that filled sodium targets put back; 100 replaces all of it.",
        min: 0,
        max: 100,
        step: 5,
      },
      {
        key: "sweatPlanTempC",
        label: "Planning temperature (°C)",
        description:
          "Temperature new plans read your sweat log at. Blank uses your tests' average.",
        min: -30,
        max: 55,
        step: 0.5,
        optional: true,
      },
      {
        key: "sweatHeatSlopeLphPerC",
        label: "Heat sensitivity (L/h per °C)",
        description:
          "Blank lets the log work it out from tests at least 5 °C apart; until then the rate stays flat.",
        min: 0,
        max: 0.2,
        step: 0.005,
        optional: true,
      },
      {
        key: "sweatLogHalfLifeDays",
        label: "Recency half-life (days)",
        description:
          "A test this many days old counts half as much. Blank counts every test equally.",
        min: 1,
        max: 730,
        step: 1,
        optional: true,
      },
    ],
  },
  {
    title: "Schedule",
    fields: [
      {
        key: "sipCadenceMin",
        label: "Sip cadence (min)",
        description: "Time between scheduled drink sips.",
        min: 1,
        max: 60,
        step: 1,
      },
      {
        key: "solidOffsetMin",
        label: "Solid offset (min)",
        description:
          "Time after a sip to schedule a gel or chew; must be less than the cadence.",
        min: 0.01,
        step: "any",
      },
      {
        key: "minSolidGapMin",
        label: "Minimum solid gap (min)",
        description:
          "Minimum time between gels and chews. Item-specific rules may require longer.",
        min: 0,
        max: 180,
        step: "any",
      },
    ],
  },
  {
    title: "Absorption limits",
    fields: [
      {
        key: "concentrationCapPct",
        label: "Concentration cap (%)",
        description: "Maximum rolling carbohydrate-to-fluid concentration.",
        min: 5,
        max: 30,
        step: 0.5,
      },
      {
        key: "rollingWindowMin",
        label: "Rolling window (min)",
        description: "Time window used to calculate concentration.",
        min: 10,
        max: 240,
        step: 10,
      },
    ],
  },
];

/**
 * Settings store temperatures in °C; an imperial course shows the planning
 * temperature and heat sensitivity in °F instead. These convert the two
 * draft fields between the stored and the shown units.
 */
function convertDraftText(
  text: string,
  convert: (n: number) => number,
  places: number,
): string {
  if (text.trim() === "" || !Number.isFinite(Number(text))) return text;
  return String(
    Math.round(convert(Number(text)) * 10 ** places) / 10 ** places,
  );
}

function shownNutritionDraft(
  draft: NutritionSettingsDraft,
  imperial: boolean,
): NutritionSettingsDraft {
  if (!imperial) return draft;
  return {
    ...draft,
    sweatPlanTempC: convertDraftText(draft.sweatPlanTempC, cToF, 1),
    sweatHeatSlopeLphPerC: convertDraftText(
      draft.sweatHeatSlopeLphPerC,
      (perC) => (perC * 5) / 9,
      4,
    ),
  };
}

function storedNutritionDraft(
  draft: NutritionSettingsDraft,
  imperial: boolean,
): NutritionSettingsDraft {
  if (!imperial) return draft;
  return {
    ...draft,
    sweatPlanTempC: convertDraftText(draft.sweatPlanTempC, fToC, 2),
    sweatHeatSlopeLphPerC: convertDraftText(
      draft.sweatHeatSlopeLphPerC,
      (perF) => (perF * 9) / 5,
      5,
    ),
  };
}

/** Labels and help for the two temperature fields on an imperial course. */
const IMPERIAL_FIELD_TEXT: Partial<
  Record<
    keyof NutritionSettingsDraft,
    Pick<NutritionField, "label" | "description" | "min" | "max" | "step">
  >
> = {
  sweatPlanTempC: {
    label: "Planning temperature (°F)",
    description:
      "Temperature new plans read your sweat log at. Blank uses your tests' average.",
    min: -22,
    max: 131,
    step: 1,
  },
  sweatHeatSlopeLphPerC: {
    label: "Heat sensitivity (L/h per °F)",
    description:
      "Blank lets the log work it out from tests at least 9 °F apart; until then the rate stays flat.",
    min: 0,
    max: 0.11,
    step: 0.0025,
  },
};

// ── Tabs ─────────────────────────────────────────────────────────────────────

export type SettingsTab =
  | "stops"
  | "map"
  | "raceSheet"
  | "fueling"
  | "sweat"
  | "assistant";

const ALL_TABS: {
  id: SettingsTab;
  label: string;
  icon: string;
  hint: string;
  help: string;
}[] = [
  {
    id: "stops",
    label: "Rest stops",
    icon: "fa-store",
    hint: "How rest stops are found along the course, and when their ETA badges warn you.",
    help: "nearby-stops",
  },
  {
    id: "map",
    label: "Map",
    icon: "fa-map",
    hint: "Applied as the starting map style for all map views.",
    help: "course-map",
  },
  {
    id: "raceSheet",
    label: "Race Sheet",
    icon: "fa-file-alt",
    hint: "Which climbs count, and what each split's course cues list.",
    help: "course-cues",
  },
  {
    id: "fueling",
    label: "Fueling",
    icon: "fa-bottle-water",
    hint: "Defaults for new fueling plans. Plans you already made keep their own values.",
    help: "nutrition-settings",
  },
  {
    id: "sweat",
    label: "Sweat",
    icon: "fa-droplet",
    hint: "Your sweat test and sweat log set the fluid and sodium that new plans start from.",
    help: "sweat-log",
  },
  {
    id: "assistant",
    label: "Assistant",
    icon: "fa-comments",
    hint: "Your API key, how much thinking (and money) each answer takes, and when plan reviews speak up.",
    help: "ai-assistant-models",
  },
];

// ── Course cue cut-off (stored in km, typed in the course unit) ─────────────

const KM_PER_MI = 1.60934;

function cueMinDraft(km: number | undefined, unitSystem: UnitSystem): string {
  const v = km ?? DEFAULT_CUE_UNPAVED_MIN_KM;
  return String(
    Math.round((unitSystem === "imperial" ? v / KM_PER_MI : v) * 10) / 10,
  );
}

function cueMinBounds(unitSystem: UnitSystem): string {
  const [lo, hi] = CUE_UNPAVED_MIN_KM_RANGE;
  return unitSystem === "imperial"
    ? `${(lo / KM_PER_MI).toFixed(1)} and ${Math.floor(hi / KM_PER_MI)} mi`
    : `${lo} and ${hi} km`;
}

/** The typed cut-off in km, or null when it's not a number in range. */
function parseCueMin(text: string, unitSystem: UnitSystem): number | null {
  const v = Number(text);
  if (text.trim() === "" || !Number.isFinite(v)) return null;
  const km = unitSystem === "imperial" ? v * KM_PER_MI : v;
  const [lo, hi] = CUE_UNPAVED_MIN_KM_RANGE;
  // The shown bounds are rounded, so allow a hair either side.
  return km >= lo - 0.02 && km <= hi + 0.02
    ? Math.min(hi, Math.max(lo, km))
    : null;
}

// ── Plan review limits (hours; blank = the default) ─────────────────────────

const REVIEW_LIMIT_NAMES: Record<keyof ReviewLimits, string> = {
  gapNoteHours: "no-open-stop note",
  gapWarnHours: "no-open-stop warning",
  noSleepHours: "no-sleep warning",
};

function reviewLimitsDraft(
  limits: ReviewLimits = REVIEW_LIMIT_DEFAULTS,
): ReviewLimitsDraft {
  return {
    gapNoteHours: String(limits.gapNoteHours),
    gapWarnHours: String(limits.gapWarnHours),
    noSleepHours: String(limits.noSleepHours),
  };
}

/** The typed limits, and what's wrong with each one that can't be used. */
function parseReviewLimits(draft: ReviewLimitsDraft): {
  limits: ReviewLimits;
  errors: Partial<ReviewLimitsDraft>;
} {
  const limits = { ...REVIEW_LIMIT_DEFAULTS };
  const errors: Partial<ReviewLimitsDraft> = {};
  for (const key of Object.keys(limits) as (keyof ReviewLimits)[]) {
    // Some phones' decimal pads have a comma instead of a point.
    const text = draft[key].trim().replace(",", ".");
    if (text === "") continue;
    const [lo, hi] = REVIEW_LIMIT_RANGES[key];
    const n = Number(text);
    if (n >= lo && n <= hi) limits[key] = n;
    else errors[key] = `Must be between ${lo} and ${hi} hours`;
  }
  if (
    !errors.gapNoteHours &&
    !errors.gapWarnHours &&
    limits.gapWarnHours <= limits.gapNoteHours
  ) {
    errors.gapWarnHours = `Must be more than the note's ${limits.gapNoteHours} hours`;
  }
  return { limits, errors };
}

/** The tab holding the field a nutrition error is about. */
function nutritionErrorTab(error: string): SettingsTab {
  return /^(Sweat rate|Sodium replaced|Planning temperature|Heat sensitivity|Recency)/.test(
    error,
  )
    ? "sweat"
    : "fueling";
}

// ── Radius helpers (mirrored from FindNearbyModal) ───────────────────────────

const IMPERIAL_STEPS_MI = [0.5, 1, 2, 3, 5, 10, 15, 25];
const METRIC_STEPS_KM = [1, 2, 5, 8, 10, 15, 25, 40];
const WARN_INDEX = 4;

function stepsForUnit(unitSystem: UnitSystem): number[] {
  return unitSystem === "imperial"
    ? IMPERIAL_STEPS_MI.map((mi) => mi * 1609.34)
    : METRIC_STEPS_KM.map((km) => km * 1000);
}

function closestStepIndex(radiusM: number, steps: number[]): number {
  let best = 0;
  let bestDiff = Infinity;
  steps.forEach((s, i) => {
    const diff = Math.abs(s - radiusM);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

function fmtStep(stepM: number, unitSystem: UnitSystem): string {
  if (unitSystem === "imperial") {
    const mi = stepM / 1609.34;
    return `${mi % 1 === 0 ? mi.toFixed(0) : mi.toFixed(1)} mi`;
  }
  const km = stepM / 1000;
  return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} km`;
}

// ── Component ────────────────────────────────────────────────────────────────

interface UserSettingsModalProps {
  open: boolean;
  onClose: () => void;
  unitSystem: UnitSystem;
  /** The tab to open on; otherwise the one last shown. */
  initialTab?: SettingsTab;
}

export default function UserSettingsModal({
  open,
  onClose,
  unitSystem,
  initialTab,
}: UserSettingsModalProps) {
  const {
    user,
    enableServerFunctions,
    userSettings,
    updateUserSettings,
    enableGoogleMaps,
    enableGooglePlaces,
    enableAiAssistant,
  } = useAppSettings();
  const { selectedTypes, radiusM, setSelectedTypes, setRadiusM } =
    useContext(AmenityContext);

  const dialogRef = useRef<HTMLDialogElement>(null);

  // Local form state
  const [etaOpen, setEtaOpen] = useState(() =>
    String(userSettings.etaMarginOpen),
  );
  const [etaClose, setEtaClose] = useState(() =>
    String(userSettings.etaMarginClose),
  );
  const steps = stepsForUnit(unitSystem);
  const [sliderIndex, setSliderIndex] = useState(() =>
    closestStepIndex(radiusM, steps),
  );
  const [mapStyle, setMapStyle] = useState<MapTileLayerKey>(() =>
    userSettings.defaultMapStyle &&
    (!GOOGLE_TILE_LAYER_KEYS.has(userSettings.defaultMapStyle) ||
      enableGoogleMaps)
      ? userSettings.defaultMapStyle
      : "osm",
  );
  const [cueMin, setCueMin] = useState(() =>
    cueMinDraft(userSettings.cueUnpavedMinKm, unitSystem),
  );
  const [climbMinCat, setClimbMinCat] = useState<ClimbMinCat>(
    () => userSettings.climbMinCat ?? DEFAULT_CLIMB_MIN_CAT,
  );
  const [steepOn, setSteepOn] = useState(
    () => userSettings.climbSteepPct !== null,
  );
  const [steepPct, setSteepPct] = useState(() =>
    String(userSettings.climbSteepPct ?? DEFAULT_CLIMB_STEEP_PCT),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [nutritionDraft, setNutritionDraft] = useState(() =>
    shownNutritionDraft(
      nutritionSettingsDraft(userSettings.nutrition),
      unitSystem === "imperial",
    ),
  );

  // The tab shown; kept across opens, since the dialog stays mounted.
  const [chosenTab, setTab] = useState<SettingsTab>("stops");
  // The Assistant tab needs the account flag, which can go away.
  const showAssistant = enableAiAssistant && user != null;
  const SETTINGS_TABS = ALL_TABS.filter(
    (t) => t.id !== "assistant" || showAssistant,
  );
  const tab = chosenTab === "assistant" && !showAssistant ? "stops" : chosenTab;
  const [aiChoice, setAiChoice] = useState({
    model: userSettings.aiModel ?? DEFAULT_MODEL,
    effort: userSettings.aiEffort ?? DEFAULT_EFFORT,
  });
  const [reviewDraft, setReviewDraft] = useState(() =>
    reviewLimitsDraft(userSettings.reviewLimits),
  );
  const review = parseReviewLimits(reviewDraft);
  const tabRefs = useRef<
    Partial<Record<SettingsTab, HTMLButtonElement | null>>
  >({});
  const bodyRef = useRef<HTMLDivElement>(null);
  const [sweatLogOpen, setSweatLogOpen] = useState(false);

  // Sync local state when modal opens
  useEffect(() => {
    if (!open) return;
    setEtaOpen(String(userSettings.etaMarginOpen));
    setEtaClose(String(userSettings.etaMarginClose));
    setNutritionDraft(
      shownNutritionDraft(
        nutritionSettingsDraft(userSettings.nutrition),
        unitSystem === "imperial",
      ),
    );
    setSliderIndex(closestStepIndex(radiusM, steps));
    setCueMin(cueMinDraft(userSettings.cueUnpavedMinKm, unitSystem));
    setClimbMinCat(userSettings.climbMinCat ?? DEFAULT_CLIMB_MIN_CAT);
    setSteepOn(userSettings.climbSteepPct !== null);
    setSteepPct(String(userSettings.climbSteepPct ?? DEFAULT_CLIMB_STEEP_PCT));
    const def = userSettings.defaultMapStyle;
    setMapStyle(
      def && (!GOOGLE_TILE_LAYER_KEYS.has(def) || enableGoogleMaps)
        ? def
        : "osm",
    );
    setAiChoice({
      model: userSettings.aiModel ?? DEFAULT_MODEL,
      effort: userSettings.aiEffort ?? DEFAULT_EFFORT,
    });
    setReviewDraft(reviewLimitsDraft(userSettings.reviewLimits));
    if (initialTab) setTab(initialTab);
    setValidationError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Each tab starts at its top.
  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [tab]);

  // Open / close the native dialog
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  // On a phone the tabs scroll sideways: keep the chosen one in view.
  useEffect(() => {
    if (open)
      tabRefs.current[tab]?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
      });
  }, [open, tab]);

  function handleSelectAll() {
    const allSelected = AMENITY_LIST.every((t) => selectedTypes.has(t));
    setSelectedTypes(allSelected ? new Set() : new Set(AMENITY_LIST));
  }

  async function handleSave() {
    const openN = parseInt(etaOpen, 10);
    const closeN = parseInt(etaClose, 10);
    if (
      etaOpen.trim() === "" ||
      isNaN(openN) ||
      openN < 0 ||
      !Number.isInteger(openN) ||
      etaClose.trim() === "" ||
      isNaN(closeN) ||
      closeN < 0 ||
      !Number.isInteger(closeN)
    ) {
      setTab("stops");
      setValidationError("ETA margins must be non-negative integers.");
      return;
    }

    if (selectedTypes.size === 0) {
      setTab("stops");
      setValidationError("Select at least one stop type.");
      return;
    }

    const cueMinKm = parseCueMin(cueMin, unitSystem);
    if (cueMinKm == null) {
      setTab("raceSheet");
      setValidationError(
        `Unpaved cue cut-off must be between ${cueMinBounds(unitSystem)}.`,
      );
      return;
    }

    const [steepLo, steepHi] = CLIMB_STEEP_PCT_RANGE;
    const steepN = Number(steepPct);
    if (
      steepOn &&
      (steepPct.trim() === "" ||
        !Number.isFinite(steepN) ||
        steepN < steepLo ||
        steepN > steepHi)
    ) {
      setTab("raceSheet");
      setValidationError(
        `Steep pitch grade must be between ${steepLo}% and ${steepHi}%.`,
      );
      return;
    }

    const nutrition = parseNutritionSettings(
      storedNutritionDraft(nutritionDraft, unitSystem === "imperial"),
    );
    if (nutrition.error) {
      setTab(nutritionErrorTab(nutrition.error));
      setValidationError(nutrition.error);
      return;
    }

    const badLimit = (
      Object.keys(REVIEW_LIMIT_NAMES) as (keyof ReviewLimits)[]
    ).find((key) => review.errors[key]);
    if (showAssistant && badLimit) {
      setTab("assistant");
      setValidationError(
        `The ${REVIEW_LIMIT_NAMES[badLimit]} ${review.errors[badLimit]!.replace("Must", "must")}.`,
      );
      return;
    }

    setValidationError(null);
    const currentRadiusM = steps[sliderIndex];
    setRadiusM(currentRadiusM);

    setSaving(true);
    try {
      await updateUserSettings({
        etaMarginOpen: openN,
        etaMarginClose: closeN,
        stopTypes: [...selectedTypes],
        stopRadiusM: currentRadiusM,
        defaultMapStyle: mapStyle,
        cueUnpavedMinKm: cueMinKm,
        climbMinCat,
        climbSteepPct: steepOn ? steepN : null,
        nutrition: nutrition.settings,
        ...(showAssistant
          ? {
              aiModel: aiChoice.model,
              aiEffort: aiChoice.effort,
              reviewLimits: review.limits,
            }
          : {}),
      });
      onClose();
    } catch (error) {
      console.error("[user_settings] upsert failed:", error);
      setValidationError(
        "Could not sync settings to your account. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const currentRadiusM = steps[sliderIndex];
  // The fit settings as typed so far, so the log reflects them before Save.
  const draftNutrition =
    parseNutritionSettings(
      storedNutritionDraft(nutritionDraft, unitSystem === "imperial"),
    ).settings ?? userSettings.nutrition;
  const sweatTests = userSettings.sweatTests ?? [];
  const sweat = planSweat(draftNutrition, sweatTests);
  const imperial = unitSystem === "imperial";
  let sweatSummary: string;
  if (!sweatTests.length) sweatSummary = "No sweat tests logged yet.";
  else if (sweat.rateSource === "settings")
    sweatSummary = `${sweatTests.length} test${sweatTests.length === 1 ? "" : "s"} logged; the sweat rate below replaces them.`;
  else if (sweat.rateLph == null)
    sweatSummary = `${sweatTests.length} test${sweatTests.length === 1 ? "" : "s"} logged, none in use.`;
  else {
    const at = sweat.atTempC ?? 0;
    sweatSummary = `${sweatTests.length} test${sweatTests.length === 1 ? "" : "s"} logged. New plans use ${sweat.rateLph.toFixed(2)} L/h at ${Math.round(imperial ? cToF(at) : at)} ${imperial ? "°F" : "°C"}.`;
  }

  const renderNutritionField = (baseField: NutritionField) => {
    const field = imperial
      ? { ...baseField, ...IMPERIAL_FIELD_TEXT[baseField.key] }
      : baseField;
    const id = `usm-nutrition-${field.key}`;
    return (
      <div className="field" key={field.key}>
        <label htmlFor={id}>{field.label}</label>
        <input
          id={id}
          type="number"
          min={field.min}
          max={field.max}
          step={field.step}
          value={nutritionDraft[field.key]}
          placeholder={field.optional ? "Not set" : undefined}
          aria-describedby={`${id}-help`}
          onChange={(e) =>
            setNutritionDraft((prev) => ({
              ...prev,
              [field.key]: e.target.value,
            }))
          }
        />
        <p className="nutrition-setting-description" id={`${id}-help`}>
          {field.description}
        </p>
      </div>
    );
  };

  const panels: Record<SettingsTab, ReactNode> = {
    assistant: user && (
      <AssistantSettings
        userId={user.id}
        choice={aiChoice}
        onChoice={setAiChoice}
        reviewLimits={reviewDraft}
        reviewErrors={review.errors}
        onReviewLimits={setReviewDraft}
      />
    ),
    stops: (
      <>
        <section className="nutrition-settings-group" aria-label="Search">
          <h4 className="nutrition-settings-heading">Search</h4>
          {/* Radius slider */}
          <div className="fnm-radius-row">
            <label className="fnm-radius-label" htmlFor="usm-radius-slider">
              Search radius:{" "}
              <strong>{fmtStep(currentRadiusM, unitSystem)}</strong>
            </label>
            <input
              id="usm-radius-slider"
              type="range"
              className="fnm-radius-slider"
              min={0}
              max={steps.length - 1}
              step={1}
              value={sliderIndex}
              onChange={(e) => setSliderIndex(Number(e.target.value))}
            />
            <div className="fnm-radius-ticks">
              {steps.map((s, i) => (
                <span
                  key={i}
                  className={i === sliderIndex ? "fnm-tick-active" : ""}
                >
                  {fmtStep(s, unitSystem)}
                </span>
              ))}
            </div>
            {sliderIndex >= WARN_INDEX ? (
              <p className="fnm-radius-warn">
                ⚠ Large radius — search may take a while.
              </p>
            ) : (
              <p
                className="fnm-radius-warn fnm-radius-warn--hidden"
                aria-hidden="true"
              >
                &nbsp;
              </p>
            )}
          </div>

          {/* Stop type checkboxes */}
          <div className="fnm-checks-header">
            <span className="fnm-checks-title">Stop Types</span>
            <button
              type="button"
              className="action-btn action-btn-export fnm-select-all-btn"
              onClick={handleSelectAll}
            >
              {AMENITY_LIST.every((t) => selectedTypes.has(t))
                ? "Deselect All"
                : "Select All"}
            </button>
          </div>
          <StopTypeChecks
            selected={selectedTypes}
            onChange={setSelectedTypes}
            googlePlaces={enableGooglePlaces}
          />
        </section>
        <section className="nutrition-settings-group" aria-label="ETA margins">
          <h4 className="nutrition-settings-heading">ETA margins</h4>
          <p className="nutrition-setting-description">
            Time windows (in minutes) for the &ldquo;Near open&rdquo; and
            &ldquo;Near close&rdquo; ETA badges on rest stops.
          </p>
          <div className="fields-grid">
            <div className="field">
              <label htmlFor="usm-eta-open">Near Open (min)</label>
              <input
                id="usm-eta-open"
                type="number"
                min="0"
                step="1"
                value={etaOpen}
                onChange={(e) => setEtaOpen(e.target.value)}
              />
              {(() => {
                const v = parseInt(etaOpen, 10);
                if (
                  etaOpen.trim() === "" ||
                  isNaN(v) ||
                  v < 0 ||
                  !Number.isInteger(v)
                )
                  return (
                    <span className="field-error">
                      Must be a non-negative integer
                    </span>
                  );
                return null;
              })()}
            </div>
            <div className="field">
              <label htmlFor="usm-eta-close">Near Close (min)</label>
              <input
                id="usm-eta-close"
                type="number"
                min="0"
                step="1"
                value={etaClose}
                onChange={(e) => setEtaClose(e.target.value)}
              />
              {(() => {
                const v = parseInt(etaClose, 10);
                if (
                  etaClose.trim() === "" ||
                  isNaN(v) ||
                  v < 0 ||
                  !Number.isInteger(v)
                )
                  return (
                    <span className="field-error">
                      Must be a non-negative integer
                    </span>
                  );
                return null;
              })()}
            </div>
          </div>
        </section>
      </>
    ),
    map: (
      <div className="field">
        <label htmlFor="usm-map-style">Map style</label>
        <select
          id="usm-map-style"
          value={mapStyle}
          onChange={(e) => setMapStyle(e.target.value as MapTileLayerKey)}
        >
          {(Object.keys(MAP_TILE_LAYERS) as MapTileLayerKey[]).map((key) => {
            const isGoogle = GOOGLE_TILE_LAYER_KEYS.has(key);
            if (isGoogle && !enableGoogleMaps) return null;
            return (
              <option key={key} value={key}>
                {MAP_TILE_LAYERS[key].label}
              </option>
            );
          })}
        </select>
      </div>
    ),
    raceSheet: (
      <>
        <section className="nutrition-settings-group" aria-label="Climbs">
          <h4 className="nutrition-settings-heading">Climbs</h4>
          <p className="nutrition-setting-description">
            Climbs average at least 3% over at least 0.5 km (0.3 mi). Their
            category comes from length × grade, as on Strava. Listed climbs are
            counted in split and segment headers and shown in the course cues.
          </p>
          <div className="field">
            <label htmlFor="usm-climb-min-cat">Show climbs from</label>
            <select
              id="usm-climb-min-cat"
              value={climbMinCat}
              onChange={(e) => setClimbMinCat(e.target.value as ClimbMinCat)}
            >
              <option value="all">All climbs</option>
              <option value="4">Cat 4 and harder</option>
              <option value="3">Cat 3 and harder</option>
              <option value="2">Cat 2 and harder</option>
            </select>
          </div>
          <div className="field">
            <label className="usm-check">
              <input
                id="usm-climb-steep-on"
                type="checkbox"
                checked={steepOn}
                disabled={climbMinCat === "all"}
                onChange={(e) => setSteepOn(e.target.checked)}
              />{" "}
              Also list shorter climbs with a pitch of at least
            </label>
            <input
              id="usm-climb-steep-pct"
              type="number"
              min={CLIMB_STEEP_PCT_RANGE[0]}
              max={CLIMB_STEEP_PCT_RANGE[1]}
              step={1}
              value={steepPct}
              disabled={!steepOn || climbMinCat === "all"}
              aria-label="Steep pitch grade (%)"
              aria-describedby="usm-climb-steep-help"
              onChange={(e) => setSteepPct(e.target.value)}
            />
            <p
              className="nutrition-setting-description"
              id="usm-climb-steep-help"
            >
              Grade (%) over the steepest 100 m. Catches short walls that score
              below the category, such as a 0.5 mi climb that hits 15%. Lower it
              if 8% already feels steep to you.
            </p>
          </div>
        </section>
        <section className="nutrition-settings-group" aria-label="Course cues">
          <h4 className="nutrition-settings-heading">Course cues</h4>
          <div className="field">
            <label htmlFor="usm-cue-min">
              Shortest unpaved stretch (
              {unitSystem === "imperial" ? "mi" : "km"})
            </label>
            <input
              id="usm-cue-min"
              type="number"
              min={0.1}
              step={0.1}
              value={cueMin}
              aria-describedby="usm-cue-min-help"
              onChange={(e) => setCueMin(e.target.value)}
            />
            <p className="nutrition-setting-description" id="usm-cue-min-help">
              Unpaved stretches at least this long are listed in each
              split&rsquo;s course cues (RideWithGPS routes). Highway stretches
              are always listed.
            </p>
          </div>
        </section>
      </>
    ),
    fueling: (
      <>
        <div className="fields-grid fields-grid--2col">
          <div className="field">
            <label htmlFor="usm-nutrition-fluidUnits">Fluid units</label>
            <select
              id="usm-nutrition-fluidUnits"
              value={nutritionDraft.fluidUnits}
              aria-describedby="usm-nutrition-fluidUnits-help"
              onChange={(e) =>
                setNutritionDraft((prev) => ({
                  ...prev,
                  fluidUnits: e.target.value,
                }))
              }
            >
              <option value="course">Match course units</option>
              <option value="ml">Millilitres (ml)</option>
              <option value="floz">Fluid ounces (fl oz)</option>
            </select>
            <p
              className="nutrition-setting-description"
              id="usm-nutrition-fluidUnits-help"
            >
              How the fueling planner shows volumes. Flipping its ml / fl oz
              switch sets this too.
            </p>
          </div>
        </div>
        {NUTRITION_GROUPS.filter((group) => !group.sweatLog).map((group) => (
          <section
            className="nutrition-settings-group"
            key={group.title}
            aria-label={group.title}
          >
            <h4 className="nutrition-settings-heading">{group.title}</h4>
            {group.hint && (
              <p className="nutrition-setting-description">{group.hint}</p>
            )}
            <div className="fields-grid fields-grid--2col">
              {group.fields.map(renderNutritionField)}
            </div>
          </section>
        ))}
      </>
    ),
    sweat: (
      <>
        <div className="sweat-log-summary-row">
          <p>{sweatSummary}</p>
          <button
            type="button"
            className="action-btn"
            onClick={() => setSweatLogOpen(true)}
          >
            Open sweat log
          </button>
        </div>
        {NUTRITION_GROUPS.filter((group) => group.sweatLog).map((group) => (
          <section
            className="nutrition-settings-group"
            key={group.title}
            aria-label={group.title}
          >
            <h4 className="nutrition-settings-heading">{group.title}</h4>
            {group.hint && (
              <p className="nutrition-setting-description">{group.hint}</p>
            )}
            <div className="fields-grid fields-grid--2col">
              {group.fields.map(renderNutritionField)}
            </div>
          </section>
        ))}
      </>
    ),
  };

  function handleTabKey(e: KeyboardEvent) {
    const keys = [
      "ArrowDown",
      "ArrowRight",
      "ArrowUp",
      "ArrowLeft",
      "Home",
      "End",
    ];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const i = SETTINGS_TABS.findIndex((t) => t.id === tab);
    const n = SETTINGS_TABS.length;
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? n - 1
          : e.key === "ArrowDown" || e.key === "ArrowRight"
            ? (i + 1) % n
            : (i - 1 + n) % n;
    const id = SETTINGS_TABS[next].id;
    setTab(id);
    tabRefs.current[id]?.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal user-settings-modal"
      onClose={onClose}
    >
      <div className="legend-header">
        <TitleWithHelp help="settings-dialog">
          <h2>Settings</h2>
        </TitleWithHelp>
        <button className="legend-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="settings-layout">
        <div
          className="settings-tabs"
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          onKeyDown={handleTabKey}
        >
          {SETTINGS_TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              role="tab"
              id={`usm-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`usm-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className={`settings-tab${tab === t.id ? " settings-tab--active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              <i className={`fa-solid ${t.icon}`} aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="legend-body user-settings-body" ref={bodyRef}>
          {!user && (
            <p className="user-settings-hint user-settings-storage-note">
              {enableServerFunctions
                ? "Saved on this device. Sign in to keep them in sync across devices."
                : "Saved on this device."}
            </p>
          )}
          {SETTINGS_TABS.map((t) => (
            <section
              key={t.id}
              id={`usm-panel-${t.id}`}
              role="tabpanel"
              aria-labelledby={`usm-tab-${t.id}`}
              className="settings-panel"
              hidden={tab !== t.id}
            >
              <TitleWithHelp help={t.help}>
                <h3 className="settings-panel-title">{t.label}</h3>
              </TitleWithHelp>
              <p className="user-settings-hint">{t.hint}</p>
              {panels[t.id]}
            </section>
          ))}
        </div>
      </div>

      {sweatLogOpen && (
        <Suspense fallback={null}>
          <SweatLogModal
            open
            onClose={() => setSweatLogOpen(false)}
            imperial={imperial}
            tests={sweatTests}
            settings={draftNutrition}
            onChange={(tests) => updateUserSettings({ sweatTests: tests })}
          />
        </Suspense>
      )}

      <div className="legend-footer">
        {validationError && (
          <p className="fnm-validation-error">{validationError}</p>
        )}
        <button
          type="button"
          className="action-btn action-btn-export"
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </dialog>
  );
}
