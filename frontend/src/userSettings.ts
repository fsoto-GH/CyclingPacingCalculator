import type { MapTileLayerKey } from "./calculator/mapTileLayers";
import type { NutritionSavedItem } from "fuel-hydration-scheduler";
import {
  normalizeFluidUnits,
  NUTRITION_DEFAULTS,
  type NutritionSettings,
} from "./nutritionSettings";

export const SETTINGS_VERSION = 1;

export interface UserSettings {
  settingsVersion: number;
  etaMarginOpen: number;
  etaMarginClose: number;
  /** Persisted amenity stop types. Undefined = use all (default). */
  stopTypes?: string[];
  /** Persisted nearby-stop search radius in metres. */
  stopRadiusM?: number;
  /** Default map tile layer for all map components. */
  defaultMapStyle?: MapTileLayerKey;
  nutrition: NutritionSettings;
  /**
   * Fuel items saved with ☆ in the fueling planner. Kept apart from
   * `nutrition` so saving the Settings dialog never touches them. The planner
   * validates the list when it mounts and drops entries it can't use.
   */
  fuelSavedItems?: NutritionSavedItem[];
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

export function normalizeUserSettings(settings: StoredUserSettings): UserSettings {
  return {
    ...USER_SETTINGS_DEFAULTS,
    ...settings,
    nutrition: {
      ...NUTRITION_DEFAULTS,
      ...settings.nutrition,
      fluidUnits: normalizeFluidUnits(settings.nutrition?.fluidUnits),
    },
    fuelSavedItems: Array.isArray(settings.fuelSavedItems) ? settings.fuelSavedItems : undefined,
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
