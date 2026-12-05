// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  NUTRITION_DEFAULTS,
  nutritionSettingsDraft,
  parseNutritionSettings,
} from "./nutritionSettings";
import {
  loadSettingsFromStorage,
  normalizeUserSettings,
  saveSettingsToStorage,
} from "./userSettings";

describe("nutrition settings", () => {
  beforeEach(() => localStorage.clear());

  it("migrates older settings and retains optional measurements through storage", () => {
    const old = normalizeUserSettings({ etaMarginOpen: 20 });
    expect(old.nutrition).toEqual(NUTRITION_DEFAULTS);
    expect(normalizeUserSettings({ nutrition: { sipCadenceMin: 12 } }).nutrition)
      .toEqual({ ...NUTRITION_DEFAULTS, sipCadenceMin: 12 });

    const settings = normalizeUserSettings({
      nutrition: { ...NUTRITION_DEFAULTS, sweatRateLph: 0.8, sweatSodiumMgL: 750, allowedDeficitL: 0 },
    });
    saveSettingsToStorage(settings);
    expect(loadSettingsFromStorage()).toEqual(settings);
  });

  it("distinguishes blank optional measurements from zero and accepts valid overrides", () => {
    const draft = nutritionSettingsDraft(NUTRITION_DEFAULTS);
    expect(parseNutritionSettings({ ...draft, sipCadenceMin: "12", solidOffsetMin: "6", sweatRateLph: "0", sweatSodiumMgL: "750" }))
      .toEqual({ settings: { ...NUTRITION_DEFAULTS, sipCadenceMin: 12, solidOffsetMin: 6, sweatRateLph: 0, sweatSodiumMgL: 750 } });
  });

  it("rejects invalid cadence, spacing, rules, and optional measurements", () => {
    const draft = nutritionSettingsDraft(NUTRITION_DEFAULTS);
    for (const invalid of [
      { sipCadenceMin: "1.5" },
      { sipCadenceMin: "5", solidOffsetMin: "5" },
      { minSolidGapMin: "-1" },
      { concentrationCapPct: "12.1" },
      { rollingWindowMin: "15" },
      { sweatRateLph: "-0.1" },
      { sweatSodiumMgL: "Infinity" },
    ]) {
      expect(parseNutritionSettings({ ...draft, ...invalid }).error).toBeTruthy();
    }
  });
});
