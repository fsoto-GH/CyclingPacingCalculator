import { describe, expect, it } from "vitest";
import { NUTRITION_DEFAULTS } from "./nutritionSettings";
import { plannerDefaults } from "./fueling";
import {
  fitSweatModel,
  normalizeSweatTests,
  planSweat,
  sweatRateAt,
  sweatRateLph,
  sweatTestProblem,
  sweatTestWeight,
  type SweatTest,
} from "./sweatLog";

const TODAY = "2026-07-01";

/** A test whose sweat rate is `rateLph` over 2 hours with nothing drunk. */
function test(
  id: string,
  tempC: number,
  rateLph: number,
  extra: Partial<SweatTest> = {},
): SweatTest {
  return {
    id,
    date: TODAY,
    durationMin: 120,
    tempC,
    weightBeforeKg: 70,
    weightAfterKg: 70 - rateLph * 2,
    fluidInMl: 0,
    ...extra,
  };
}

const flatOptions = { today: TODAY, halfLifeDays: null, slopeOverride: null };

describe("sweat rate of a test", () => {
  it("adds fluid drunk to weight lost and takes off urine", () => {
    expect(
      sweatRateLph({
        durationMin: 90,
        weightBeforeKg: 70,
        weightAfterKg: 69.2,
        fluidInMl: 750,
        urineMl: 200,
      }),
    ).toBeCloseTo((0.8 + 0.75 - 0.2) / 1.5);
    expect(
      sweatRateLph({
        durationMin: 60,
        weightBeforeKg: 70,
        weightAfterKg: 71,
        fluidInMl: 0,
      }),
    ).toBeNull();
  });

  it("rejects optional measurements that are negative, not numbers or out of range", () => {
    const ok = test("a", 20, 1);
    expect(sweatTestProblem({ ...ok, urineMl: -500 })).toMatch(/Urine/);
    expect(sweatTestProblem({ ...ok, urineMl: NaN })).toMatch(/Urine/);
    expect(sweatTestProblem({ ...ok, sweatSodiumMgL: -10 })).toMatch(/sodium/);
    expect(sweatTestProblem({ ...ok, humidityPct: 120 })).toMatch(/Humidity/);
    expect(sweatTestProblem({ ...ok, avgPowerW: -1 })).toMatch(/power/);
    // Blank or zero is fine, and an accepted test survives a reload unchanged.
    const full = {
      ...ok,
      urineMl: 0,
      sweatSodiumMgL: 900,
      humidityPct: 0,
      avgPowerW: 180,
    };
    expect(
      sweatTestProblem({ ...ok, urineMl: null, sweatSodiumMgL: undefined }),
    ).toBeNull();
    expect(sweatTestProblem(full)).toBeNull();
    expect(normalizeSweatTests([full])?.[0]).toMatchObject({
      urineMl: 0,
      sweatSodiumMgL: 900,
      humidityPct: 0,
      avgPowerW: 180,
    });
  });

  it("names what is missing and keeps only valid stored tests", () => {
    expect(sweatTestProblem(test("a", 20, 1))).toBeNull();
    expect(sweatTestProblem({ ...test("a", 20, 1), durationMin: 10 })).toMatch(
      /20 minutes/,
    );
    expect(
      sweatTestProblem({ ...test("a", 20, 1), weightAfterKg: 75 }),
    ).toMatch(/negative/);
    expect(
      normalizeSweatTests([test("a", 20, 1), { id: "bad" }, "nope"])?.map(
        (t) => t.id,
      ),
    ).toEqual(["a"]);
    expect(normalizeSweatTests(undefined)).toBeUndefined();
  });
});

describe("fitting the line", () => {
  it("returns nothing without usable tests and stays flat with one", () => {
    expect(fitSweatModel([], flatOptions)).toBeNull();
    expect(
      fitSweatModel([test("a", 20, 1, { excluded: true })], flatOptions),
    ).toBeNull();
    const one = fitSweatModel([test("a", 20, 0.8)], flatOptions)!;
    expect(one).toMatchObject({
      fitted: false,
      slopeLphPerC: 0,
      testCount: 1,
      refTempC: 20,
    });
    expect(sweatRateAt(one, 30).rateLph).toBeCloseTo(0.8);
  });

  it("fits a slope once tests are far enough apart in temperature", () => {
    const close = fitSweatModel(
      [test("a", 20, 0.8), test("b", 23, 1)],
      flatOptions,
    )!;
    expect(close.fitted).toBe(false);
    expect(close.warnings.join()).toMatch(/too close/);

    const model = fitSweatModel(
      [test("a", 10, 0.6), test("b", 20, 0.9), test("c", 30, 1.2)],
      flatOptions,
    )!;
    expect(model.fitted).toBe(true);
    expect(model.slopeLphPerC).toBeCloseTo(0.03);
    expect(model.spreadLph).toBeCloseTo(0);
    expect(sweatRateAt(model, 25).rateLph).toBeCloseTo(1.05);
    // Past the tested range the line is held at its end, and says so.
    expect(sweatRateAt(model, 40)).toEqual({
      rateLph: expect.closeTo(1.2),
      outsideRange: true,
    });
  });

  it("weights recent tests more and holds a falling line flat", () => {
    const old = test("old", 10, 0.6, { date: "2026-05-20" });
    expect(
      sweatTestWeight(old, { today: TODAY, halfLifeDays: 42 }),
    ).toBeCloseTo(0.5);
    const weighted = fitSweatModel([old, test("new", 10, 1.2)], {
      ...flatOptions,
      halfLifeDays: 42,
    })!;
    expect(weighted.rateAtRefLph).toBeCloseTo((0.6 * 0.5 + 1.2) / 1.5);

    const falling = fitSweatModel(
      [test("a", 10, 1.2), test("b", 30, 0.6)],
      flatOptions,
    )!;
    expect(falling.slopeLphPerC).toBe(0);
    expect(falling.warnings.join()).toMatch(/less sweat in the heat/);
  });

  it("uses the rider's heat sensitivity in place of the fitted slope", () => {
    const model = fitSweatModel([test("a", 20, 0.8)], {
      ...flatOptions,
      slopeOverride: 0.02,
    })!;
    expect(sweatRateAt(model, 30).rateLph).toBeCloseTo(1.0);
  });

  it("averages sweat sodium and warns when efforts differ a lot", () => {
    const model = fitSweatModel(
      [
        test("a", 20, 0.8, { sweatSodiumMgL: 600, avgPowerW: 150 }),
        test("b", 20, 0.8, { sweatSodiumMgL: 800, avgPowerW: 250 }),
      ],
      flatOptions,
    )!;
    expect(model.sodiumMgL).toBeCloseTo(700);
    expect(model.warnings.join()).toMatch(/harder or easier/);
  });
});

describe("what new plans use", () => {
  const log = [test("a", 10, 0.6, { sweatSodiumMgL: 900 }), test("b", 30, 1.2)];

  it("prefers values typed in Settings, else reads the log at the planning temperature", () => {
    expect(
      planSweat(
        {
          ...NUTRITION_DEFAULTS,
          sweatLogHalfLifeDays: null,
          sweatPlanTempC: 25,
        },
        log,
        TODAY,
      ),
    ).toMatchObject({
      rateLph: 1.05,
      rateSource: "log",
      atTempC: 25,
      sodiumMgL: 900,
      sodiumSource: "log",
    });
    expect(
      planSweat(
        { ...NUTRITION_DEFAULTS, sweatLogHalfLifeDays: null },
        log,
        TODAY,
      ),
    ).toMatchObject({ rateLph: 0.9, atTempC: 20 });
    expect(
      planSweat(
        { ...NUTRITION_DEFAULTS, sweatRateLph: 0.7, sweatSodiumMgL: 500 },
        log,
        TODAY,
      ),
    ).toMatchObject({
      rateLph: 0.7,
      rateSource: "settings",
      sodiumMgL: 500,
      sodiumSource: "settings",
    });
    expect(planSweat(NUTRITION_DEFAULTS, [], TODAY)).toMatchObject({
      rateLph: null,
      rateSource: null,
    });
  });

  it("hands the log's rate to the planner in ml", () => {
    const defaults = plannerDefaults(
      { ...NUTRITION_DEFAULTS, sweatLogHalfLifeDays: null, sweatPlanTempC: 25 },
      log,
      TODAY,
    );
    expect(defaults).toMatchObject({
      sweatRateMlph: 1050,
      sweatSodiumMgL: 900,
    });
  });
});
