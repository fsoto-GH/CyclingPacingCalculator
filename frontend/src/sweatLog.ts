/**
 * Sweat log: a rider's sweat tests, the sweat rate each one implies, and a
 * line fitted through them (sweat rate against temperature). All values are
 * stored in metric: °C, kg, ml, minutes.
 */

import type { NutritionSettings } from "./nutritionSettings";

export type SweatEffort = "easy" | "steady" | "hard" | "race";
export const SWEAT_EFFORTS: SweatEffort[] = ["easy", "steady", "hard", "race"];

export interface SweatTest {
  id: string;
  /** Day of the test, YYYY-MM-DD. */
  date: string;
  durationMin: number;
  tempC: number;
  humidityPct?: number | null;
  avgPowerW?: number | null;
  effort?: SweatEffort | null;
  weightBeforeKg: number;
  weightAfterKg: number;
  fluidInMl: number;
  urineMl?: number | null;
  /** Lab or patch result for this test, if any. */
  sweatSodiumMgL?: number | null;
  notes?: string;
  /** Kept in the log but left out of the fit. */
  excluded?: boolean;
}

/**
 * Sweat rate in L/h: body mass lost plus fluid drunk, minus urine, over the
 * test's hours. Treats 1 kg as 1 L, the usual field-test simplification.
 */
export function sweatRateLph(
  test: Pick<
    SweatTest,
    "durationMin" | "weightBeforeKg" | "weightAfterKg" | "fluidInMl" | "urineMl"
  >,
): number | null {
  const hours = test.durationMin / 60;
  const lossL =
    test.weightBeforeKg -
    test.weightAfterKg +
    test.fluidInMl / 1000 -
    (test.urineMl ?? 0) / 1000;
  if (!(hours > 0) || !Number.isFinite(lossL) || lossL < 0) return null;
  return lossL / hours;
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const optionalNumber = (
  value: unknown,
  min = 0,
  max = Infinity,
): number | null =>
  finite(value) && value >= min && value <= max ? value : null;
/** Left blank, or a number in range: the same ranges normalizeSweatTests keeps. */
const optionalOk = (value: unknown, min = 0, max = Infinity): boolean =>
  value == null || optionalNumber(value, min, max) != null;

/** Why a test can't be logged, or null when it can. */
export function sweatTestProblem(test: SweatTest): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(test.date)) return "Enter the test's date.";
  if (!finite(test.durationMin) || test.durationMin < 20)
    return "Duration must be at least 20 minutes.";
  if (!finite(test.tempC) || test.tempC < -30 || test.tempC > 55)
    return "Enter the average temperature.";
  if (
    !finite(test.weightBeforeKg) ||
    test.weightBeforeKg <= 0 ||
    !finite(test.weightAfterKg) ||
    test.weightAfterKg <= 0
  ) {
    return "Enter your weight before and after.";
  }
  if (!finite(test.fluidInMl) || test.fluidInMl < 0)
    return "Enter the fluid you drank (0 if none).";
  // Optional, but checked here too: the form's min/max aren't enforced on
  // save, and a value normalizeSweatTests would drop on reload must not be
  // accepted now (negative urine would raise the sweat rate until then).
  if (!optionalOk(test.urineMl))
    return "Urine must be 0 or more, or left blank.";
  if (!optionalOk(test.sweatSodiumMgL))
    return "Sweat sodium must be 0 or more, or left blank.";
  if (!optionalOk(test.humidityPct, 0, 100))
    return "Humidity must be 0–100%, or left blank.";
  if (!optionalOk(test.avgPowerW))
    return "Average power must be 0 or more, or left blank.";
  if (sweatRateLph(test) == null)
    return "These numbers give a negative sweat loss. Check the weights, fluid and urine.";
  return null;
}

/** Keep the tests that parse; drop anything else (stored data is untrusted). */
export function normalizeSweatTests(value: unknown): SweatTest[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tests: SweatTest[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const test: SweatTest = {
      id: typeof r.id === "string" && r.id ? r.id : `sweat-${tests.length + 1}`,
      date: typeof r.date === "string" ? r.date : "",
      durationMin: r.durationMin as number,
      tempC: r.tempC as number,
      humidityPct: optionalNumber(r.humidityPct, 0, 100),
      avgPowerW: optionalNumber(r.avgPowerW),
      effort: SWEAT_EFFORTS.includes(r.effort as SweatEffort)
        ? (r.effort as SweatEffort)
        : null,
      weightBeforeKg: r.weightBeforeKg as number,
      weightAfterKg: r.weightAfterKg as number,
      fluidInMl: r.fluidInMl as number,
      urineMl: optionalNumber(r.urineMl),
      sweatSodiumMgL: optionalNumber(r.sweatSodiumMgL),
      notes: typeof r.notes === "string" ? r.notes.slice(0, 500) : undefined,
      excluded: r.excluded === true,
    };
    if (sweatTestProblem(test) == null) tests.push(test);
  }
  return tests;
}

/** Tests newest first. */
export function sortSweatTests(tests: SweatTest[]): SweatTest[] {
  return [...tests].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
  );
}

export function nextSweatTestId(tests: SweatTest[]): string {
  const used = new Set(tests.map((test) => test.id));
  let n = tests.length + 1;
  while (used.has(`sweat-${n}`)) n += 1;
  return `sweat-${n}`;
}

/* ---------- the fit ---------- */

/** Tests must span this many °C before the log fits its own slope. */
export const MIN_FIT_SPAN_C = 5;
/** Power more than this far from the weighted average gets a warning. */
const POWER_SPREAD = 0.15;

export interface SweatModel {
  /** Temperature the line is anchored at: the weighted average of the tests. */
  refTempC: number;
  rateAtRefLph: number;
  /** L/h per °C. From the tests when `fitted`, else the rider's setting or 0. */
  slopeLphPerC: number;
  /** True when the slope comes from the tests themselves. */
  fitted: boolean;
  minTempC: number;
  maxTempC: number;
  testCount: number;
  /** Typical distance of a test from the line (weighted RMS), from 3 tests up. */
  spreadLph: number | null;
  /** Weighted average of the tests' sweat sodium, if any recorded one. */
  sodiumMgL: number | null;
  warnings: string[];
}

export interface SweatFitOptions {
  /** Today, YYYY-MM-DD, for recency weighting. */
  today: string;
  /** A test this many days old counts half; null weights all tests equally. */
  halfLifeDays: number | null;
  /** The rider's own slope (L/h per °C); replaces the fitted one when set. */
  slopeOverride: number | null;
}

function daysBetween(from: string, to: string): number {
  return Math.max(
    0,
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

/** The weight each included test carries in the fit. */
export function sweatTestWeight(
  test: SweatTest,
  options: Pick<SweatFitOptions, "today" | "halfLifeDays">,
): number {
  if (!options.halfLifeDays || options.halfLifeDays <= 0) return 1;
  return 0.5 ** (daysBetween(test.date, options.today) / options.halfLifeDays);
}

/**
 * Weighted least-squares line through the included tests. With one test, or
 * tests too close in temperature, the line is flat at their weighted average
 * unless the rider set a slope. Returns null with no usable tests.
 */
export function fitSweatModel(
  tests: SweatTest[],
  options: SweatFitOptions,
): SweatModel | null {
  const points = tests
    .filter((test) => !test.excluded)
    .map((test) => ({
      test,
      rate: sweatRateLph(test),
      weight: sweatTestWeight(test, options),
    }))
    .filter(
      (point): point is { test: SweatTest; rate: number; weight: number } =>
        point.rate != null && point.weight > 0,
    );
  if (!points.length) return null;

  const total = points.reduce((sum, p) => sum + p.weight, 0);
  const mean = (value: (p: (typeof points)[number]) => number) =>
    points.reduce((sum, p) => sum + p.weight * value(p), 0) / total;
  const refTempC = mean((p) => p.test.tempC);
  const rateAtRefLph = mean((p) => p.rate);
  const temps = points.map((p) => p.test.tempC);
  const minTempC = Math.min(...temps);
  const maxTempC = Math.max(...temps);
  const warnings: string[] = [];

  let slope = 0;
  let fitted = false;
  if (points.length >= 2 && maxTempC - minTempC >= MIN_FIT_SPAN_C) {
    const sxx = points.reduce(
      (sum, p) => sum + p.weight * (p.test.tempC - refTempC) ** 2,
      0,
    );
    const sxy = points.reduce(
      (sum, p) =>
        sum + p.weight * (p.test.tempC - refTempC) * (p.rate - rateAtRefLph),
      0,
    );
    slope = sxy / sxx;
    fitted = true;
    if (slope < 0) {
      warnings.push(
        "Your tests show less sweat in the heat, which is unlikely; check for an odd test. The line is held flat.",
      );
      slope = 0;
    }
  } else if (points.length >= 2) {
    warnings.push(
      `Your tests are within ${MIN_FIT_SPAN_C} °C of each other, too close to show how heat changes your sweat rate. Add a test on a hotter or cooler day.`,
    );
  }
  if (options.slopeOverride != null) {
    slope = options.slopeOverride;
    fitted = false;
  }

  let spreadLph: number | null = null;
  if (points.length >= 3) {
    const residual = mean(
      (p) => (p.rate - (rateAtRefLph + slope * (p.test.tempC - refTempC))) ** 2,
    );
    spreadLph = Math.sqrt(residual);
  }

  const powered = points.filter(
    (p) => finite(p.test.avgPowerW) && (p.test.avgPowerW as number) > 0,
  );
  if (powered.length >= 2) {
    const powerTotal = powered.reduce((sum, p) => sum + p.weight, 0);
    const avgPower =
      powered.reduce(
        (sum, p) => sum + p.weight * (p.test.avgPowerW as number),
        0,
      ) / powerTotal;
    if (
      powered.some(
        (p) =>
          Math.abs((p.test.avgPowerW as number) - avgPower) / avgPower >
          POWER_SPREAD,
      )
    ) {
      warnings.push(
        "Some tests were ridden much harder or easier than others. Effort changes sweat rate as much as heat does, so the line may be off.",
      );
    }
  }

  const withSodium = points.filter((p) => finite(p.test.sweatSodiumMgL));
  const sodiumWeight = withSodium.reduce((sum, p) => sum + p.weight, 0);
  const sodiumMgL = withSodium.length
    ? withSodium.reduce(
        (sum, p) => sum + p.weight * (p.test.sweatSodiumMgL as number),
        0,
      ) / sodiumWeight
    : null;

  return {
    refTempC,
    rateAtRefLph,
    slopeLphPerC: slope,
    fitted,
    minTempC,
    maxTempC,
    testCount: points.length,
    spreadLph,
    sodiumMgL,
    warnings,
  };
}

/**
 * The model's sweat rate at a temperature. Outside the tested range the line
 * is held at its nearest end rather than extended, unless the rider set the
 * slope themselves.
 */
export function sweatRateAt(
  model: SweatModel,
  tempC: number,
): { rateLph: number; outsideRange: boolean } {
  const outsideRange = tempC < model.minTempC || tempC > model.maxTempC;
  const useTemp = model.fitted
    ? Math.min(model.maxTempC, Math.max(model.minTempC, tempC))
    : tempC;
  return {
    rateLph: Math.max(
      0,
      model.rateAtRefLph + model.slopeLphPerC * (useTemp - model.refTempC),
    ),
    outsideRange,
  };
}

/* ---------- display units ---------- */

export const cToF = (c: number) => (c * 9) / 5 + 32;
export const fToC = (f: number) => ((f - 32) * 5) / 9;
export const KG_PER_LB = 0.45359237;
export const ML_PER_FLOZ = 29.5735;

/* ---------- what new plans use ---------- */

export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export interface PlanSweat {
  rateLph: number | null;
  sodiumMgL: number | null;
  /** Where the rate came from: typed in Settings, the log, or nowhere. */
  rateSource: "settings" | "log" | null;
  sodiumSource: "settings" | "log" | null;
  /** Temperature the log was read at, when the rate came from it. */
  atTempC: number | null;
  outsideRange: boolean;
}

/**
 * The sweat rate and sodium a new plan starts from. A value typed in
 * Settings always wins; otherwise the log's line is read at the planning
 * temperature (or the log's own average temperature).
 */
export function planSweat(
  settings: Pick<
    NutritionSettings,
    | "sweatRateLph"
    | "sweatSodiumMgL"
    | "sweatPlanTempC"
    | "sweatHeatSlopeLphPerC"
    | "sweatLogHalfLifeDays"
  >,
  tests: SweatTest[] | undefined,
  today = todayIso(),
): PlanSweat {
  const model = tests?.length
    ? fitSweatModel(tests, {
        today,
        halfLifeDays: settings.sweatLogHalfLifeDays,
        slopeOverride: settings.sweatHeatSlopeLphPerC,
      })
    : null;
  const result: PlanSweat = {
    rateLph: settings.sweatRateLph,
    sodiumMgL: settings.sweatSodiumMgL,
    rateSource: settings.sweatRateLph != null ? "settings" : null,
    sodiumSource: settings.sweatSodiumMgL != null ? "settings" : null,
    atTempC: null,
    outsideRange: false,
  };
  if (model && result.rateLph == null) {
    const atTempC = settings.sweatPlanTempC ?? model.refTempC;
    const { rateLph, outsideRange } = sweatRateAt(model, atTempC);
    Object.assign(result, {
      rateLph: Math.round(rateLph * 100) / 100,
      rateSource: "log",
      atTempC,
      outsideRange,
    });
  }
  if (model?.sodiumMgL != null && result.sodiumMgL == null) {
    Object.assign(result, {
      sodiumMgL: Math.round(model.sodiumMgL),
      sodiumSource: "log",
    });
  }
  return result;
}
