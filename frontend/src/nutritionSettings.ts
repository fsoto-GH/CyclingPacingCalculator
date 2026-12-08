import type { UnitSystem } from "./types";

/**
 * How the fueling planner shows fluid volumes. "course" follows the course's
 * unit system (imperial → fl oz, metric → ml); "ml" and "floz" are a rider's
 * own choice, set by flipping the planner's switch or in Settings.
 */
export type FluidUnitsPreference = "course" | "ml" | "floz";
export const FLUID_UNITS_PREFERENCES: FluidUnitsPreference[] = ["course", "ml", "floz"];

/** The planner's display units for a preference and the course's unit system. */
export function resolveFluidUnits(
  preference: FluidUnitsPreference,
  unitSystem: UnitSystem,
): "ml" | "floz" {
  if (preference === "ml" || preference === "floz") return preference;
  return unitSystem === "imperial" ? "floz" : "ml";
}

export function normalizeFluidUnits(value: unknown): FluidUnitsPreference {
  return FLUID_UNITS_PREFERENCES.includes(value as FluidUnitsPreference)
    ? (value as FluidUnitsPreference)
    : "course";
}

export interface NutritionSettings {
  sipCadenceMin: number;
  solidOffsetMin: number;
  minSolidGapMin: number;
  concentrationCapPct: number;
  rollingWindowMin: number;
  sweatRateLph: number | null;
  sweatSodiumMgL: number | null;
  allowedDeficitL: number | null;
  fluidUnits: FluidUnitsPreference;
}

export const NUTRITION_DEFAULTS: NutritionSettings = {
  sipCadenceMin: 10,
  solidOffsetMin: 5,
  minSolidGapMin: 30,
  concentrationCapPct: 12,
  rollingWindowMin: 60,
  sweatRateLph: null,
  sweatSodiumMgL: null,
  allowedDeficitL: null,
  fluidUnits: "course",
};

export type NutritionSettingsDraft = { [K in keyof NutritionSettings]: string };

export function nutritionSettingsDraft(settings: NutritionSettings): NutritionSettingsDraft {
  return {
    sipCadenceMin: String(settings.sipCadenceMin),
    solidOffsetMin: String(settings.solidOffsetMin),
    minSolidGapMin: String(settings.minSolidGapMin),
    concentrationCapPct: String(settings.concentrationCapPct),
    rollingWindowMin: String(settings.rollingWindowMin),
    sweatRateLph: settings.sweatRateLph == null ? "" : String(settings.sweatRateLph),
    sweatSodiumMgL: settings.sweatSodiumMgL == null ? "" : String(settings.sweatSodiumMgL),
    allowedDeficitL: settings.allowedDeficitL == null ? "" : String(settings.allowedDeficitL),
    fluidUnits: settings.fluidUnits,
  };
}

export function parseNutritionSettings(
  draft: NutritionSettingsDraft,
): { settings: NutritionSettings; error?: never } | { error: string; settings?: never } {
  const required = (value: string) => value.trim() === "" ? NaN : Number(value);
  const optional = (value: string) => value.trim() === "" ? null : Number(value);
  const sipCadenceMin = required(draft.sipCadenceMin);
  const solidOffsetMin = required(draft.solidOffsetMin);
  const minSolidGapMin = required(draft.minSolidGapMin);
  const concentrationCapPct = required(draft.concentrationCapPct);
  const rollingWindowMin = required(draft.rollingWindowMin);
  const sweatRateLph = optional(draft.sweatRateLph);
  const sweatSodiumMgL = optional(draft.sweatSodiumMgL);
  const allowedDeficitL = optional(draft.allowedDeficitL);

  if (!Number.isInteger(sipCadenceMin) || sipCadenceMin < 1 || sipCadenceMin > 60) {
    return { error: "Sip cadence must be a whole number from 1 to 60 minutes." };
  }
  if (!Number.isFinite(solidOffsetMin) || solidOffsetMin < 0.01 || solidOffsetMin >= sipCadenceMin) {
    return { error: "Solid offset must be at least 0.01 minutes and less than sip cadence." };
  }
  if (!Number.isFinite(minSolidGapMin) || minSolidGapMin < 0 || minSolidGapMin > 180) {
    return { error: "Minimum solid gap must be between 0 and 180 minutes." };
  }
  if (!Number.isFinite(concentrationCapPct) || concentrationCapPct < 5 || concentrationCapPct > 30 || concentrationCapPct * 2 % 1 !== 0) {
    return { error: "Concentration cap must be 5–30%, in 0.5% increments." };
  }
  if (!Number.isInteger(rollingWindowMin) || rollingWindowMin < 10 || rollingWindowMin > 240 || rollingWindowMin % 10 !== 0) {
    return { error: "Rolling window must be 10–240 minutes, in 10-minute increments." };
  }
  if ([sweatRateLph, sweatSodiumMgL, allowedDeficitL].some(
    (value) => value !== null && (!Number.isFinite(value) || value < 0),
  )) {
    return { error: "Sweat rate, sweat sodium, and fluid deficit must be non-negative numbers or blank." };
  }
  return {
    settings: {
      sipCadenceMin, solidOffsetMin, minSolidGapMin, concentrationCapPct,
      rollingWindowMin, sweatRateLph, sweatSodiumMgL, allowedDeficitL,
      fluidUnits: normalizeFluidUnits(draft.fluidUnits),
    },
  };
}
