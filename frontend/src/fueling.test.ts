import { describe, expect, it } from "vitest";
import { NUTRITION_DEFAULTS } from "./nutritionSettings";
import type { NutritionPlanDocument } from "fuel-hydration-scheduler";
import {
  formatDurationMin,
  formatElapsedMin,
  formatFluid,
  formatFluidTotal,
  fuelingPlanStatus,
  planCues,
  planTotals,
  plannerDefaults,
  splitDurationMin,
} from "./fueling";

function makeDocument(durationMin = 90): NutritionPlanDocument {
  return {
    schemaVersion: 2,
    solverVersion: "highs-js-1.16.0",
    solveMs: 12,
    config: {
      durationMin,
      slotMin: 10,
      offsetMin: 5,
      solidGapMin: 30,
      bottles: [
        { id: "bottle-1", volumeMl: 710, carbs: 105, sodium: 1200, sips: 12 },
      ],
      vestVolumeMl: 2000,
      vestSipMl: 30,
      concentrationCapPct: 12,
      rollingWindowMin: 60,
      targets: [
        {
          startMin: 0,
          endMin: 60,
          carbsGph: 60,
          sodiumMgph: 600,
          fluidMlph: 500,
        },
        {
          startMin: 60,
          endMin: durationMin,
          carbsGph: 60,
          sodiumMgph: 600,
          fluidMlph: 500,
        },
      ],
      solids: [
        {
          id: "gel",
          label: "Gel",
          type: "solid",
          carbs: 45,
          sodium: 0,
          stock: 3,
          portion: 1,
          waterNeededMl: 375,
          minGapMin: 30,
        },
        {
          id: "chew",
          label: "Chew",
          type: "solid",
          carbs: 60,
          sodium: 0,
          stock: 1,
          portion: 0.5,
          waterNeededMl: 500,
          minGapMin: 30,
        },
        {
          id: "salt",
          label: "Salt tab",
          type: "salt",
          carbs: 0,
          sodium: 250,
          stock: 2,
          portion: 1,
          waterNeededMl: 0,
          minGapMin: 0,
        },
      ],
    },
    events: [
      {
        tMin: 0,
        itemId: "bottle-1",
        label: "Bottle 1",
        kind: "sip",
        qty: 2,
        carbs: 8.75,
        sodium: 100,
        fluid: 59,
        bottleNumber: 1,
      },
      {
        tMin: 15,
        itemId: "gel",
        label: "Gel",
        kind: "solid",
        qty: 1,
        carbs: 45,
        sodium: 0,
        fluid: 0,
      },
      {
        tMin: 15,
        itemId: "vest",
        label: "Vest water",
        kind: "water",
        qty: 4,
        carbs: 0,
        sodium: 0,
        fluid: 30,
      },
      {
        tMin: 45,
        itemId: "salt",
        label: "Salt tab",
        kind: "salt",
        qty: 2,
        carbs: 0,
        sodium: 250,
        fluid: 0,
      },
    ],
  };
}

describe("splitDurationMin", () => {
  it("rounds the split's active time to whole minutes", () => {
    expect(splitDurationMin({ active_time_hours: 5.9 })).toBe(354);
    expect(splitDurationMin({ active_time_hours: 1.0049 })).toBe(60);
  });
});

describe("planTotals", () => {
  it("sums events by quantity and targets by interval length", () => {
    const { planned, target } = planTotals(makeDocument(90));
    expect(planned).toEqual({ carbs: 62.5, sodium: 700, fluid: 238 });
    expect(target).toEqual({ carbs: 90, sodium: 900, fluid: 750 });
  });
});

describe("fuelingPlanStatus", () => {
  it("reports no plan, a current plan, and a stale plan", () => {
    expect(fuelingPlanStatus(undefined, 90)).toEqual({ kind: "none" });
    expect(fuelingPlanStatus(makeDocument(90), 90).kind).toBe("current");
    const stale = fuelingPlanStatus(makeDocument(90), 95);
    expect(stale).toMatchObject({ kind: "stale", savedDurationMin: 90 });
  });

  it("flags splits the planner can't solve", () => {
    expect(fuelingPlanStatus(undefined, 0).kind).toBe("unplannable");
    expect(fuelingPlanStatus(makeDocument(90), 1441).kind).toBe("unplannable");
  });

  it("reports an unreadable saved plan instead of throwing", () => {
    const broken = { ...makeDocument(90), schemaVersion: 1 };
    expect(fuelingPlanStatus(broken, 90)).toMatchObject({ kind: "invalid" });
    expect(fuelingPlanStatus({ nope: true }, 90).kind).toBe("invalid");
  });
});

describe("planCues", () => {
  it("groups non-sip events by minute", () => {
    expect(planCues(makeDocument())).toEqual([
      { tMin: 15, items: ["Gel", "Vest water 120 ml"] },
      { tMin: 45, items: ["Salt tab ×2"] },
    ]);
    expect(planCues(makeDocument(), false, "floz")[0].items).toEqual([
      "Gel",
      "Vest water 4.1 fl oz",
    ]);
    const named = makeDocument();
    named.events = named.events.map((event) =>
      event.kind === "sip" ? { ...event, label: "Bottle 1 · Sprite" } : event,
    );
    expect(planCues(named, true)[0].items).toEqual(["Bottle 1 · Sprite sip"]);
    expect(planCues(makeDocument(), true)[0]).toEqual({
      tMin: 0,
      items: ["Bottle 1 sip"],
    });
  });
});

describe("plannerDefaults", () => {
  it("passes cadence, absorption limits and the sweat test in planner units", () => {
    expect(plannerDefaults(NUTRITION_DEFAULTS)).toEqual({
      targets: undefined,
      slotMin: 10,
      offsetMin: 5,
      solidGapMin: 30,
      concentrationCapPct: 12,
      rollingWindowMin: 60,
      sweatRateMlph: undefined,
      sweatSodiumMgL: undefined,
      allowedDeficitMl: undefined,
      sodiumSharePct: 100,
    });
    expect(
      plannerDefaults({ ...NUTRITION_DEFAULTS, sweatRateLph: 0.9, sweatSodiumMgL: 700, allowedDeficitL: 0 }),
    ).toMatchObject({ sweatRateMlph: 900, sweatSodiumMgL: 700, allowedDeficitMl: 0 });
  });

  it("passes only the hourly targets the rider set, so the sweat test fills the rest", () => {
    expect(plannerDefaults({ ...NUTRITION_DEFAULTS, targetCarbsGph: 80, sodiumSharePct: 60 }))
      .toMatchObject({ targets: { carbsGph: 80 }, sodiumSharePct: 60 });
    expect(plannerDefaults({ ...NUTRITION_DEFAULTS, targetCarbsGph: 0, targetFluidMlph: 750 }).targets)
      .toEqual({ carbsGph: 0, fluidMlph: 750 });
  });
});

describe("fluid formatting", () => {
  it("writes small volumes and totals in either unit", () => {
    expect(formatFluid(120, "ml")).toBe("120 ml");
    expect(formatFluid(621, "floz")).toBe("21 fl oz");
    expect(formatFluidTotal(2621, "ml")).toBe("2.62 L");
    expect(formatFluidTotal(2621, "floz")).toBe("89 fl oz");
  });
});

describe("formatting", () => {
  it("formats durations and elapsed times", () => {
    expect(formatDurationMin(354)).toBe("5h 54m");
    expect(formatDurationMin(45)).toBe("45m");
    expect(formatDurationMin(60)).toBe("1h 00m");
    expect(formatElapsedMin(75.5)).toBe("1:15");
  });
});
