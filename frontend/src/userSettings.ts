import type { MapTileLayerKey } from "./calculator/mapTileLayers";
import type { NutritionSavedItem } from "fuel-hydration-scheduler";
import {
  normalizeFluidUnits,
  NUTRITION_DEFAULTS,
  type NutritionSettings,
} from "./nutritionSettings";
import { normalizeSweatTests, type SweatTest } from "./sweatLog";
import {
  normalizeSavedSearches,
  type RecentStopSearch,
} from "./calculator/recentStopSearches";
import {
  normalizeCueShow,
  normalizeCueUnpavedMinKm,
  type CueShow,
} from "./calculator/courseCues";
import {
  normalizeClimbMinCat,
  normalizeClimbSteepPct,
  type ClimbMinCat,
} from "./calculator/climbs";
import {
  sanitizeQuickSetupPrefs,
  type QuickSetupPrefs,
} from "./calculator/quickSetupPrefs";
import { isEffort, isModelKey, type Effort, type ModelKey } from "./ai/models";
import { normalizeReviewLimits, type ReviewLimits } from "./ai/reviewLimits";

export const SETTINGS_VERSION = 1;

export interface UserSettings {
  settingsVersion: number;
  etaMarginOpen: number;
  etaMarginClose: number;
  /** Persisted stop types (stopCategories.ts keys). Undefined = DEFAULT_STOP_TYPES. */
  stopTypes?: string[];
  /** Persisted nearby-stop search radius in metres. */
  stopRadiusM?: number;
  /** Stop searches starred in the map's search bar, in the order saved. */
  savedStopSearches?: RecentStopSearch[];
  /** Race Sheet course cues: shortest unpaved stretch listed, km. Undefined = 1.5 mi. */
  cueUnpavedMinKm?: number;
  /** Race Sheet course cues: which kinds are shown; set from the table's chips. */
  cueShow?: CueShow;
  /** Climbs: lowest category listed, or "all". Undefined = Cat 4. */
  climbMinCat?: ClimbMinCat;
  /** Climbs: also list any climb with a 100 m stretch this steep, %; null = off. Undefined = 12. */
  climbSteepPct?: number | null;
  /** Default map tile layer for all map components. */
  defaultMapStyle?: MapTileLayerKey;
  nutrition: NutritionSettings;
  /**
   * Fuel items saved with ☆ in the fueling planner. Kept apart from
   * `nutrition` so saving the Settings dialog never touches them. The planner
   * validates the list when it mounts and drops entries it can't use.
   */
  fuelSavedItems?: NutritionSavedItem[];
  /** The rider's sweat tests; saved from the Sweat log dialog, not Settings' Save. */
  sweatTests?: SweatTest[];
  /** Quick Setup's last-used choices; saved when the rider builds, not from Settings. */
  quickSetup?: QuickSetupPrefs;
  /** AI assistant: the model and effort new chats start with. Undefined = Opus, low. */
  aiModel?: ModelKey;
  aiEffort?: Effort;
  /** AI assistant: when its plan review speaks up. Undefined = REVIEW_LIMIT_DEFAULTS. */
  reviewLimits?: ReviewLimits;
  /** When the rider last changed a setting (ISO time); absent until they do. */
  updatedAt?: string;
}

export const USER_SETTINGS_DEFAULTS: UserSettings = {
  settingsVersion: SETTINGS_VERSION,
  etaMarginOpen: 15,
  etaMarginClose: 7,
  nutrition: NUTRITION_DEFAULTS,
};

const LS_KEY = "user_settings_v1";

export type StoredUserSettings = Omit<Partial<UserSettings>, "nutrition"> & {
  nutrition?: Partial<NutritionSettings>;
};

export function normalizeUserSettings(
  settings: StoredUserSettings,
): UserSettings {
  return {
    ...USER_SETTINGS_DEFAULTS,
    ...settings,
    nutrition: {
      ...NUTRITION_DEFAULTS,
      ...settings.nutrition,
      fluidUnits: normalizeFluidUnits(settings.nutrition?.fluidUnits),
    },
    fuelSavedItems: Array.isArray(settings.fuelSavedItems)
      ? settings.fuelSavedItems
      : undefined,
    sweatTests: normalizeSweatTests(settings.sweatTests),
    savedStopSearches: normalizeSavedSearches(settings.savedStopSearches),
    quickSetup: sanitizeQuickSetupPrefs(settings.quickSetup),
    cueUnpavedMinKm: normalizeCueUnpavedMinKm(settings.cueUnpavedMinKm),
    cueShow: normalizeCueShow(settings.cueShow),
    climbMinCat: normalizeClimbMinCat(settings.climbMinCat),
    climbSteepPct: normalizeClimbSteepPct(settings.climbSteepPct),
    aiModel: isModelKey(settings.aiModel) ? settings.aiModel : undefined,
    aiEffort: isEffort(settings.aiEffort) ? settings.aiEffort : undefined,
    reviewLimits: normalizeReviewLimits(settings.reviewLimits),
    updatedAt:
      typeof settings.updatedAt === "string" ? settings.updatedAt : undefined,
    settingsVersion: SETTINGS_VERSION,
  };
}

export function loadSettingsFromStorage(): UserSettings {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return normalizeUserSettings({});
    const parsed = JSON.parse(raw) as StoredUserSettings;
    return normalizeUserSettings(parsed);
  } catch {
    return normalizeUserSettings({});
  }
}

export function saveSettingsToStorage(settings: UserSettings): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(settings));
  } catch {
    // localStorage unavailable — silently ignore
  }
}

/**
 * The account this device's settings were last synced with. Kept outside the
 * settings so it is never sent to the server.
 */
const ACCOUNT_KEY = "user_settings_account";

export function loadSettingsAccount(): string | null {
  try {
    return localStorage.getItem(ACCOUNT_KEY);
  } catch {
    return null;
  }
}

export function saveSettingsAccount(userId: string): void {
  try {
    localStorage.setItem(ACCOUNT_KEY, userId);
  } catch {
    // localStorage unavailable — silently ignore
  }
}

/**
 * Which copy wins when a rider signs in: the device's or the account's.
 *
 * The device copy wins only if it belongs to this rider (never synced, or
 * last synced with this same account) and was changed more recently than the
 * account copy, or the account has none. `upload` says whether to send the
 * winner to the account. A copy left by another account never wins and is
 * never uploaded.
 */
export function settingsOnSignIn(
  device: UserSettings,
  account: StoredUserSettings | null,
  deviceAccount: string | null,
  userId: string,
): { settings: UserSettings; upload: boolean } {
  const accountHasSettings = account != null && Object.keys(account).length > 0;
  const deviceIsTheirs = deviceAccount == null || deviceAccount === userId;
  if (!deviceIsTheirs) {
    return { settings: normalizeUserSettings(account ?? {}), upload: false };
  }
  if (!accountHasSettings) {
    return { settings: device, upload: device.updatedAt != null };
  }
  const deviceNewer =
    device.updatedAt != null &&
    (typeof account.updatedAt !== "string" ||
      device.updatedAt > account.updatedAt);
  return deviceNewer
    ? { settings: device, upload: true }
    : { settings: normalizeUserSettings(account), upload: false };
}
