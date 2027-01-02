// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  NUTRITION_DEFAULTS,
  nutritionSettingsDraft,
  parseNutritionSettings,
  resolveFluidUnits,
} from "./nutritionSettings";
import {
  loadSettingsFromStorage,
  normalizeUserSettings,
  saveSettingsToStorage,
  settingsOnSignIn,
  USER_SETTINGS_DEFAULTS,
} from "./userSettings";

describe("nutrition settings", () => {
  beforeEach(() => localStorage.clear());

  it("migrates older settings and retains optional measurements through storage", () => {
    const old = normalizeUserSettings({ etaMarginOpen: 20 });
    expect(old.nutrition).toEqual(NUTRITION_DEFAULTS);
    expect(
      normalizeUserSettings({ nutrition: { sipCadenceMin: 12 } }).nutrition,
    ).toEqual({ ...NUTRITION_DEFAULTS, sipCadenceMin: 12 });

    const settings = normalizeUserSettings({
      nutrition: {
        ...NUTRITION_DEFAULTS,
        sweatRateLph: 0.8,
        sweatSodiumMgL: 750,
        allowedDeficitL: 0,
      },
    });
    saveSettingsToStorage(settings);
    expect(loadSettingsFromStorage()).toEqual(settings);
  });

  it("distinguishes blank optional measurements from zero and accepts valid overrides", () => {
    const draft = nutritionSettingsDraft(NUTRITION_DEFAULTS);
    expect(
      parseNutritionSettings({
        ...draft,
        sipCadenceMin: "12",
        solidOffsetMin: "6",
        sweatRateLph: "0",
        sweatSodiumMgL: "750",
      }),
    ).toEqual({
      settings: {
        ...NUTRITION_DEFAULTS,
        sipCadenceMin: 12,
        solidOffsetMin: 6,
        sweatRateLph: 0,
        sweatSodiumMgL: 750,
      },
    });
  });

  it("keeps hourly targets optional and the sodium share whole", () => {
    expect(NUTRITION_DEFAULTS).toMatchObject({
      targetCarbsGph: null,
      targetSodiumMgph: null,
      targetFluidMlph: null,
      sodiumSharePct: 100,
    });
    const draft = nutritionSettingsDraft(NUTRITION_DEFAULTS);
    expect(draft).toMatchObject({ targetCarbsGph: "", sodiumSharePct: "100" });
    expect(
      parseNutritionSettings({
        ...draft,
        targetCarbsGph: "80",
        targetSodiumMgph: "0",
        sodiumSharePct: "75",
      }).settings,
    ).toMatchObject({
      targetCarbsGph: 80,
      targetSodiumMgph: 0,
      targetFluidMlph: null,
      sodiumSharePct: 75,
    });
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
      { targetCarbsGph: "-5" },
      { sodiumSharePct: "120" },
      { sodiumSharePct: "" },
    ]) {
      expect(
        parseNutritionSettings({ ...draft, ...invalid }).error,
      ).toBeTruthy();
    }
  });

  it("follows the course's units for fluid unless the rider picked one", () => {
    expect(NUTRITION_DEFAULTS.fluidUnits).toBe("course");
    expect(resolveFluidUnits("course", "imperial")).toBe("floz");
    expect(resolveFluidUnits("course", "metric")).toBe("ml");
    expect(resolveFluidUnits("ml", "imperial")).toBe("ml");
    expect(resolveFluidUnits("floz", "metric")).toBe("floz");

    const draft = nutritionSettingsDraft(NUTRITION_DEFAULTS);
    expect(
      parseNutritionSettings({ ...draft, fluidUnits: "floz" }).settings
        ?.fluidUnits,
    ).toBe("floz");
    expect(
      parseNutritionSettings({ ...draft, fluidUnits: "cups" }).settings
        ?.fluidUnits,
    ).toBe("course");
    expect(
      normalizeUserSettings({ nutrition: { fluidUnits: "cups" as never } })
        .nutrition.fluidUnits,
    ).toBe("course");
  });

  it("keeps saved fuel items apart from the nutrition settings", () => {
    const items = [
      {
        id: "saved-1",
        kind: "salt" as const,
        label: "Tab",
        sodium: 300,
        minGapMin: 0,
      },
    ];
    const settings = normalizeUserSettings({ fuelSavedItems: items });
    expect(settings.fuelSavedItems).toEqual(items);
    expect(
      normalizeUserSettings({ fuelSavedItems: "nope" as never }).fuelSavedItems,
    ).toBeUndefined();
    saveSettingsToStorage(settings);
    expect(loadSettingsFromStorage().fuelSavedItems).toEqual(items);
  });
});

describe("settings on sign-in", () => {
  const device = (updatedAt?: string) =>
    normalizeUserSettings({ etaMarginOpen: 30, updatedAt });
  const account = { etaMarginOpen: 10, updatedAt: "2026-06-01T00:00:00.000Z" };

  it("keeps the newer copy and uploads the device's when it wins", () => {
    // Changed on this device after the account copy: device wins.
    expect(
      settingsOnSignIn(
        device("2026-07-01T00:00:00.000Z"),
        account,
        null,
        "rider",
      ),
    ).toEqual({ settings: device("2026-07-01T00:00:00.000Z"), upload: true });
    // Account copy is newer, or the device was never changed: account wins.
    expect(
      settingsOnSignIn(
        device("2026-05-01T00:00:00.000Z"),
        account,
        "rider",
        "rider",
      ).settings.etaMarginOpen,
    ).toBe(10);
    expect(settingsOnSignIn(device(), account, null, "rider")).toMatchObject({
      upload: false,
      settings: { etaMarginOpen: 10 },
    });
    // Account copies from before change times were recorded lose to a changed device.
    expect(
      settingsOnSignIn(
        device("2026-01-01T00:00:00.000Z"),
        { etaMarginOpen: 10 },
        null,
        "rider",
      ).upload,
    ).toBe(true);
  });

  it("uploads device changes to an empty account", () => {
    expect(
      settingsOnSignIn(device("2026-07-01T00:00:00.000Z"), {}, null, "rider")
        .upload,
    ).toBe(true);
    expect(settingsOnSignIn(device(), {}, null, "rider")).toEqual({
      settings: device(),
      upload: false,
    });
  });

  it("never hands one account's device copy to another account", () => {
    const other = settingsOnSignIn(
      device("2026-07-01T00:00:00.000Z"),
      account,
      "someone-else",
      "rider",
    );
    expect(other).toMatchObject({
      upload: false,
      settings: { etaMarginOpen: 10 },
    });
    expect(
      settingsOnSignIn(
        device("2026-07-01T00:00:00.000Z"),
        {},
        "someone-else",
        "rider",
      ),
    ).toEqual({
      settings: {
        ...USER_SETTINGS_DEFAULTS,
        fuelSavedItems: undefined,
        sweatTests: undefined,
        updatedAt: undefined,
      },
      upload: false,
    });
  });
});
