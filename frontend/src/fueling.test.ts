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
  packList,
  planLeftovers,
  planMakeUp,
  planSchedule,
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
      { tMin: 15, items: ["Gel", "Vest water 4 sips (120 ml)"] },
      { tMin: 45, items: ["Salt tab ×2"] },
      {
        tMin: 90,
        items: ["At the stop · make up 28 g carbs, 200 mg sodium, 512 ml"],
      },
    ]);
    expect(planCues(makeDocument(), false, "floz")[0].items).toEqual([
      "Gel",
      "Vest water 4 sips (4.1 fl oz)",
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

describe("packList", () => {
  it("sums carried items over the course and lists what's bought on the route", () => {
    const first = makeDocument();
    const second = makeDocument();
    second.config.bottles.push(
      {
        id: "soda",
        label: "Soda",
        volumeMl: 591,
        carbs: 65,
        sodium: 70,
        sips: 12,
        bought: true,
      },
      {
        id: "water",
        label: "Water",
        volumeMl: 621,
        carbs: 0,
        sodium: 0,
        sips: 12,
      },
    );
    second.config.solids = second.config.solids.map((item) =>
      item.id === "chew" ? { ...item, bought: true } : item,
    );
    const list = packList([
      { name: "Split 1", document: first },
      { name: "Split 2", document: second },
    ]);
    expect(list.carried).toEqual([
      {
        name: "Bottle mix",
        count: "×2",
        detail: "for 2 bottles · 105 g carbs, 1,200 mg sodium per 710 ml",
        note: "",
        status: "ok",
        splits: ["Split 1", "Split 2"],
      },
      {
        name: "Gel",
        count: "×6",
        detail: "45 g · 0 mg each",
        note: "2 planned",
        status: "ok",
        splits: ["Split 1", "Split 2"],
      },
      {
        name: "Chew",
        count: "×1",
        detail: "60 g · 0 mg each",
        note: "not used · leave home?",
        status: "unused",
        splits: ["Split 1"],
      },
      {
        name: "Salt tab",
        count: "×4",
        detail: "250 mg each",
        note: "",
        status: "ok",
        splits: ["Split 1", "Split 2"],
      },
    ]);
    expect(list.bought).toEqual([
      {
        name: "Soda",
        count: "×1",
        detail: "65 g carbs, 70 mg sodium per 591 ml",
        note: "not used",
        status: "unused",
        splits: ["Split 2"],
      },
      {
        name: "Chew",
        count: "×1",
        detail: "60 g · 0 mg each",
        note: "not used",
        status: "unused",
        splits: ["Split 2"],
      },
    ]);
    expect(
      packList([{ name: "Split 1", document: first }], "floz").carried[0]
        .detail,
    ).toBe("for 1 bottle · 105 g carbs, 1,200 mg sodium per 24 fl oz");
    // A mix bottle that one split never drinks is flagged, not dimmed.
    const dry = makeDocument();
    dry.events = dry.events.filter((event) => event.kind !== "sip");
    const mix = packList([
      { name: "Split 1", document: first },
      { name: "Split 2", document: dry },
    ]).carried[0];
    expect([mix.note, mix.status]).toEqual(["1 not drunk", "undrunk"]);
    expect(packList([])).toEqual({ carried: [], bought: [] });
  });
});

describe("planMakeUp", () => {
  it("says how far short the plan ends, ignoring rounding", () => {
    expect(planMakeUp(makeDocument())).toBe(
      "28 g carbs, 200 mg sodium, 512 ml",
    );
    expect(planMakeUp(makeDocument(), "floz")).toBe(
      "28 g carbs, 200 mg sodium, 17.3 fl oz",
    );
    const onTarget = makeDocument();
    onTarget.events.push({
      tMin: 60,
      itemId: "top-up",
      label: "Top-up",
      kind: "solid",
      qty: 1,
      carbs: 25,
      sodium: 160,
      fluid: 500,
    });
    expect(planMakeUp(onTarget)).toBeNull();
  });
});

describe("planLeftovers", () => {
  it("lists vest water, undrunk sips and untaken food", () => {
    // 2 of 12 sips drunk, 120 ml of a 2 L vest, 1 of 3 gels, no chew, both salt tabs.
    expect(planLeftovers(makeDocument())).toEqual([
      "1,880 ml vest water",
      "10 of 12 sips of Bottle 1 (592 ml)",
      "Gel ×2",
      "Chew ×1",
    ]);
    expect(planLeftovers(makeDocument(), "floz")[0]).toBe(
      "63.6 fl oz vest water",
    );
  });

  it("names a labelled bottle and is empty when everything is used", () => {
    const document = makeDocument();
    document.config.bottles = [
      { ...document.config.bottles[0], label: "Sprite", sips: 2 },
    ];
    document.config.vestVolumeMl = 120;
    document.config.solids = document.config.solids.filter(
      (item) => item.id === "salt",
    );
    expect(planLeftovers(document)).toEqual([]);
    document.config.bottles[0].sips = 3;
    expect(planLeftovers(document)).toEqual([
      "1 of 3 sips of Bottle 1 · Sprite (237 ml)",
    ]);
  });
});

describe("planSchedule", () => {
  /** Two bottles of spread sips, a half gel, a salt tab and vest water over 150 min. */
  function spreadDocument(): NutritionPlanDocument {
    const document = makeDocument(150);
    const sip = (tMin: number, bottleNumber: number, label: string) => ({
      tMin,
      itemId: "bottle",
      label,
      kind: "sip" as const,
      qty: 1,
      carbs: 10,
      sodium: 100,
      fluid: 60,
      bottleNumber,
    });
    const water = (tMin: number, ml: number) => ({
      tMin,
      itemId: "vest",
      label: "Vest water",
      kind: "water" as const,
      qty: ml,
      carbs: 0,
      sodium: 0,
      fluid: 1,
    });
    document.events = [
      ...[10, 20, 40, 50].map((t) => sip(t, 1, "Bottle 1 · Fanta")),
      ...[70, 90, 110].map((t) => sip(t, 2, "Bottle 2")),
      {
        tMin: 35,
        itemId: "gel",
        label: "Gel ½",
        kind: "solid",
        qty: 1,
        carbs: 22.5,
        sodium: 0,
        fluid: 0,
      },
      {
        tMin: 70,
        itemId: "salt",
        label: "Salt tab",
        kind: "salt",
        qty: 2,
        carbs: 0,
        sodium: 250,
        fluid: 0,
      },
      water(30, 90),
      water(40, 60),
      water(130, 150),
    ];
    return document;
  }

  it("says when each bottle starts and ends, with food and hourly vest water", () => {
    expect(planSchedule(spreadDocument())).toEqual([
      { tMin: 0, items: ["Vest water 5 sips (150 ml) before 1:00"] },
      {
        tMin: 10,
        items: ["Start Bottle 1 · Fanta · 4 sips, about every 13 min"],
      },
      { tMin: 35, items: ["Gel ½"] },
      {
        tMin: 70,
        items: [
          "Finish Bottle 1 · Fanta · start Bottle 2 · 3 sips, about every 20 min",
          "Salt tab ×2",
        ],
      },
      { tMin: 110, items: ["Finish Bottle 2"] },
      { tMin: 120, items: ["Vest water 5 sips (150 ml) before 2:30"] },
      {
        tMin: 150,
        items: ["At the stop · make up 58 g carbs, 300 mg sodium, 530 ml"],
      },
    ]);
    expect(planSchedule(spreadDocument(), "floz")[0].items).toEqual([
      "Vest water 5 sips (5.1 fl oz) before 1:00",
    ]);
    const offGrid = spreadDocument();
    offGrid.events = offGrid.events.map((event) =>
      event.kind === "water" && event.tMin === 30
        ? { ...event, qty: 92 }
        : event,
    );
    expect(planSchedule(offGrid)[0].items).toEqual([
      "Vest water 152 ml before 1:00",
    ]);
  });

  it("handles a legacy single sip event and a plan without bottles", () => {
    expect(planSchedule(makeDocument())[0]).toEqual({
      tMin: 0,
      items: [
        "Start Bottle 1 · 2 sips",
        "Vest water 4 sips (120 ml) before 1:00",
      ],
    });
    const noBottles = spreadDocument();
    noBottles.events = noBottles.events.filter((event) => event.kind !== "sip");
    expect(planSchedule(noBottles).map((cue) => cue.items.join(" | "))).toEqual(
      [
        "Vest water 5 sips (150 ml) before 1:00",
        "Gel ½",
        "Salt tab ×2",
        "Vest water 5 sips (150 ml) before 2:30",
        "At the stop · make up 128 g carbs, 1,000 mg sodium, 950 ml",
      ],
    );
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
      plannerDefaults({
        ...NUTRITION_DEFAULTS,
        sweatRateLph: 0.9,
        sweatSodiumMgL: 700,
        allowedDeficitL: 0,
      }),
    ).toMatchObject({
      sweatRateMlph: 900,
      sweatSodiumMgL: 700,
      allowedDeficitMl: 0,
    });
  });

  it("passes only the hourly targets the rider set, so the sweat test fills the rest", () => {
    expect(
      plannerDefaults({
        ...NUTRITION_DEFAULTS,
        targetCarbsGph: 80,
        sodiumSharePct: 60,
      }),
    ).toMatchObject({ targets: { carbsGph: 80 }, sodiumSharePct: 60 });
    expect(
      plannerDefaults({
        ...NUTRITION_DEFAULTS,
        targetCarbsGph: 0,
        targetFluidMlph: 750,
      }).targets,
    ).toEqual({ carbsGph: 0, fluidMlph: 750 });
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
