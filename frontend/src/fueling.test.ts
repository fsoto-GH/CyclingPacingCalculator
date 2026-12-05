import { describe, expect, it } from "vitest";
import type { NutritionPlanDocument } from "fuel-hydration-scheduler";
import {
  formatDurationMin,
  formatElapsedMin,
  fuelingPlanStatus,
  planCues,
  planTotals,
  splitDurationMin,
} from "./fueling";

function makeDocument(durationMin = 90): NutritionPlanDocument {
  return {
    schemaVersion: 1,
    solverVersion: "highs-js-1.16.0",
    solveMs: 12,
    config: {
      durationMin,
      slotMin: 10,
      offsetMin: 5,
      solidGapMin: 30,
      bottles: [{ volumeMl: 710 }],
      carbsPerBottle: 105,
      sodiumPerBottle: 1200,
      sipsPerBottle: 12,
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
          greedy: true,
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
    const broken = { ...makeDocument(90), schemaVersion: 2 };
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
    expect(planCues(makeDocument(), true)[0]).toEqual({
      tMin: 0,
      items: ["Bottle 1 sip"],
    });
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
