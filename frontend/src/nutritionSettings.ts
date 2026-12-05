export interface NutritionSettings {
  sipCadenceMin: number;
  solidOffsetMin: number;
  minSolidGapMin: number;
  concentrationCapPct: number;
  rollingWindowMin: number;
  sweatRateLph: number | null;
  sweatSodiumMgL: number | null;
  allowedDeficitL: number | null;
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
    },
  };
}
