// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NutritionPlanDocument } from "fuel-hydration-scheduler";
import { EXAMPLES } from "../examples";
import { serializeCourse } from "../serialization";
import { processCourse } from "../calculator/courseProcessor";
import { splitDurationMin } from "../fueling";
import { USER_SETTINGS_DEFAULTS } from "../userSettings";
import type { CourseDetail, CourseForm } from "../types";
import FuelingView from "./FuelingView";
import FuelingPlannerModal, {
  type FuelingPlannerTarget,
} from "./FuelingPlannerModal";

function makeDocument(durationMin: number): NutritionPlanDocument {
  const targets = [];
  for (let start = 0; start < durationMin; start += 60) {
    targets.push({
      startMin: start,
      endMin: Math.min(start + 60, durationMin),
      carbsGph: 60,
      sodiumMgph: 600,
      fluidMlph: 500,
    });
  }
  return {
    schemaVersion: 2,
    solverVersion: "highs-js-1.16.0",
    solveMs: 1,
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
      targets,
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
        tMin: 15,
        itemId: "gel",
        label: "Gel",
        kind: "solid",
        qty: 1,
        carbs: 45,
        sodium: 0,
        fluid: 0,
      },
    ],
  };
}

function withPlans(
  form: CourseForm,
  plans: Record<string, NutritionPlanDocument>,
): CourseForm {
  return {
    ...form,
    segments: form.segments.map((seg, i) => ({
      ...seg,
      splits: seg.splits.map((split, j) => {
        const plan = plans[`${i}:${j}`];
        return plan ? { ...split, nutrition: plan } : split;
      }),
    })),
  };
}

describe("Fueling tab", () => {
  let host: HTMLDivElement;
  let root: Root;
  const baseForm = EXAMPLES[0].form;
  const result: CourseDetail = processCourse(serializeCourse(baseForm));
  const firstDuration = splitDurationMin(
    result.segment_details[0].split_details[0],
  );

  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  it("asks for a finished course when there is no result", () => {
    act(() =>
      root.render(
        <FuelingView
          result={null}
          form={baseForm}
          onEditPlan={() => {}}
          onRemovePlan={() => {}}
        />,
      ),
    );
    expect(host.textContent).toContain("Finish the course on the Course tab");
  });

  const clickButton = (label: string) => {
    const button = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(label),
    );
    act(() => button?.click());
  };
  const splitHeaders = () => [
    ...host.querySelectorAll<HTMLElement>(
      "article.fueling-split .split-header",
    ),
  ];

  it("opens segments and splits like the Course tab's accordions", () => {
    act(() =>
      root.render(
        <FuelingView
          result={result}
          form={withPlans(baseForm, { "0:0": makeDocument(firstDuration) })}
          onEditPlan={() => {}}
          onRemovePlan={() => {}}
        />,
      ),
    );
    const segmentHeader = host.querySelector<HTMLElement>(".segment-header");
    expect(segmentHeader?.getAttribute("aria-expanded")).toBe("false");
    expect(segmentHeader?.textContent).toContain("1 of 2 planned");
    expect(splitHeaders()).toHaveLength(0);

    act(() => segmentHeader?.click());
    expect(segmentHeader?.getAttribute("aria-expanded")).toBe("true");
    const [first] = splitHeaders();
    expect(first.getAttribute("aria-expanded")).toBe("false");
    // A collapsed split header still shows its status and coverage.
    expect(first.textContent).toContain("Planned");
    expect(first.textContent).toMatch(/C \d+%/);
    expect(host.textContent).not.toContain("Cue list");

    act(() =>
      first.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Cue list");
    expect(host.querySelector(".fueling-summary")?.textContent).toMatch(
      /\d\.\d\d L/,
    );
    expect(host.querySelector(".fueling-leftovers")?.textContent).toMatch(
      /^Left over at the end: |^Everything packed gets used\.$/,
    );
    // The cue list starts simple; "Every event" lists each sip too.
    const cueCount = () => host.querySelectorAll(".fueling-cue-list li").length;
    const simple = cueCount();
    const [simpleButton, everyButton] =
      host.querySelectorAll<HTMLButtonElement>(".fueling-cue-mode");
    expect(simpleButton.getAttribute("aria-pressed")).toBe("true");
    act(() => everyButton.click());
    expect(everyButton.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector(".fueling-cues summary")?.textContent).toContain(
      "every event",
    );
    expect(cueCount()).toBeGreaterThanOrEqual(simple);
    act(() => simpleButton.click());
    expect(cueCount()).toBe(simple);

    act(() =>
      root.render(
        <FuelingView
          result={result}
          form={withPlans(baseForm, { "0:0": makeDocument(firstDuration) })}
          fluidUnits="floz"
          onEditPlan={() => {}}
          onRemovePlan={() => {}}
        />,
      ),
    );
    expect(host.querySelector(".fueling-summary")?.textContent).toMatch(
      /\d fl oz \/ [\d,]+ fl oz/,
    );
    expect(host.querySelector(".fueling-summary")?.textContent).not.toMatch(
      /\d L\b/,
    );

    clickButton("Collapse");
    expect(splitHeaders()).toHaveLength(0);
    clickButton("Expand");
    expect(splitHeaders()).toHaveLength(2);
    expect(splitHeaders()[0].getAttribute("aria-expanded")).toBe("false");
  });

  it("shows planned, stale, and unplanned splits and opens the planner for one", () => {
    const onEditPlan = vi.fn();
    const render = (form: CourseForm) =>
      act(() =>
        root.render(
          <FuelingView
            result={result}
            form={form}
            onEditPlan={onEditPlan}
            onRemovePlan={() => {}}
          />,
        ),
      );
    const openAll = () => {
      clickButton("Expand");
      for (const header of splitHeaders()) {
        if (header.getAttribute("aria-expanded") === "false") {
          act(() => header.click());
        }
      }
    };

    render(withPlans(baseForm, { "0:0": makeDocument(firstDuration) }));
    openAll();
    let cards = [...host.querySelectorAll("article.fueling-split")];
    expect(cards.length).toBe(2);
    expect(cards[0].className).toContain("fueling-split--current");
    expect(cards[0].textContent).toContain("Cue list");
    expect(cards[1].className).toContain("fueling-split--none");
    expect(host.querySelector(".fueling-summary")?.textContent).toContain(
      "1 of 2 splits planned",
    );

    const form = withPlans(baseForm, {
      "0:0": makeDocument(firstDuration),
      "0:1": makeDocument(firstDuration + 7),
    });
    render(form);
    cards = [...host.querySelectorAll("article.fueling-split")];
    expect(cards[1].className).toContain("fueling-split--stale");
    expect(cards[1].textContent).toContain("optimize again");
    expect(host.querySelector(".segment-header")?.textContent).toContain(
      "1 to re-optimize",
    );
    expect(host.querySelector(".fueling-summary")?.textContent).toContain(
      "1 plan needs re-optimizing",
    );
    // The pack list sums both plans, the stale one included.
    const pack = host.querySelector(".fueling-pack");
    expect(pack?.querySelector("summary")?.textContent).toBe("Pack list");
    const packRows = [
      ...(pack?.querySelectorAll(".fueling-pack-list li") ?? []),
    ].map(
      (li) =>
        `${li.querySelector(".fueling-pack-count")?.textContent} ${li.querySelector("strong")?.textContent}`,
    );
    expect(packRows).toEqual([
      "×2 Bottle mix",
      "×6 Gel",
      "×2 Chew",
      "×4 Salt tab",
    ]);
    expect(pack?.textContent).not.toContain("Bought on the route");

    const button = [...cards[1].querySelectorAll(".split-body button")].find(
      (b) => b.textContent?.includes("Re-optimize"),
    ) as HTMLButtonElement | undefined;
    act(() => button?.click());
    expect(onEditPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        segIdx: 0,
        splitIdx: 1,
        durationMin: splitDurationMin(
          result.segment_details[0].split_details[1],
        ),
        document: form.segments[0].splits[1].nutrition,
      }),
    );
  });

  it("saves a still-current plan from the planner modal", async () => {
    const document = makeDocument(90);
    const target: FuelingPlannerTarget = {
      segIdx: 0,
      splitIdx: 0,
      title: "Split 1",
      subtitle: "1h 30m",
      durationMin: 90,
      document,
    };
    const onSave = vi.fn();
    await act(async () => {
      root.render(
        <FuelingPlannerModal
          target={target}
          settings={USER_SETTINGS_DEFAULTS.nutrition}
          units="ml"
          savedItems={[]}
          onUnitsChange={() => {}}
          onSavedItemsChange={() => {}}
          onSave={onSave}
          onClose={() => {}}
        />,
      );
    });
    await act(() =>
      vi.waitFor(() => {
        expect(
          host.querySelector(".fueling-planner-host")?.shadowRoot
            ?.childElementCount,
        ).toBeGreaterThan(0);
      }),
    );
    const save = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Save plan",
    );
    await vi.waitFor(() => expect(save?.disabled).toBe(false));
    act(() => save?.click());
    expect(onSave).toHaveBeenCalledWith(target, document);
  });

  it("keeps save disabled for a plan solved for a different split time", async () => {
    const target: FuelingPlannerTarget = {
      segIdx: 0,
      splitIdx: 0,
      title: "Split 1",
      subtitle: "",
      durationMin: 120,
      document: makeDocument(90),
    };
    await act(async () => {
      root.render(
        <FuelingPlannerModal
          target={target}
          settings={USER_SETTINGS_DEFAULTS.nutrition}
          units="ml"
          savedItems={[]}
          onUnitsChange={() => {}}
          onSavedItemsChange={() => {}}
          onSave={() => {}}
          onClose={() => {}}
        />,
      );
    });
    const plannerHost = host.querySelector(".fueling-planner-host");
    await act(() =>
      vi.waitFor(() =>
        expect(plannerHost?.shadowRoot?.childElementCount).toBeGreaterThan(0),
      ),
    );
    expect(
      plannerHost?.shadowRoot?.querySelector<HTMLInputElement>("#duration")
        ?.value,
    ).toBe("120");
    const save = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Save plan",
    );
    expect(save?.disabled).toBe(true);
  });

  it("rejects a newly optimized plan with a fractional duration mismatch", async () => {
    const planner = await import("fuel-hydration-scheduler");
    vi.spyOn(planner, "mountPlanner").mockReturnValue({
      getDocument: () => makeDocument(90.4),
      destroy: () => {},
    });
    const onSave = vi.fn();
    const target: FuelingPlannerTarget = {
      segIdx: 0,
      splitIdx: 0,
      title: "Split 1",
      subtitle: "",
      durationMin: 90,
    };
    await act(async () => {
      root.render(
        <FuelingPlannerModal
          target={target}
          settings={USER_SETTINGS_DEFAULTS.nutrition}
          units="ml"
          savedItems={[]}
          onUnitsChange={() => {}}
          onSavedItemsChange={() => {}}
          onSave={onSave}
          onClose={() => {}}
        />,
      );
    });
    const save = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Save plan",
    );
    await vi.waitFor(() => expect(save?.disabled).toBe(false));
    act(() => save?.click());
    expect(onSave).not.toHaveBeenCalled();
    expect(host.querySelector(".fueling-planner-hint")?.textContent).toContain(
      "90.4 minutes",
    );
  });

  it("opens in the given units and reports units and saved-item changes without remounting", async () => {
    const onUnitsChange = vi.fn();
    const onSavedItemsChange = vi.fn();
    const target: FuelingPlannerTarget = {
      segIdx: 0,
      splitIdx: 0,
      title: "Split 1",
      subtitle: "",
      durationMin: 90,
    };
    const savedItems = [
      {
        id: "saved-1",
        kind: "solid" as const,
        label: "Gel",
        carbs: 45,
        sodium: 100,
        portion: 1 as const,
        minGapMin: 0,
      },
    ];
    const render = (units: "ml" | "floz", items = savedItems) =>
      root.render(
        <FuelingPlannerModal
          target={target}
          settings={USER_SETTINGS_DEFAULTS.nutrition}
          units={units}
          savedItems={items}
          onUnitsChange={onUnitsChange}
          onSavedItemsChange={onSavedItemsChange}
          onSave={() => {}}
          onClose={() => {}}
        />,
      );
    await act(async () => render("floz"));
    const plannerHost = host.querySelector(".fueling-planner-host");
    await act(() =>
      vi.waitFor(() =>
        expect(plannerHost?.shadowRoot?.childElementCount).toBeGreaterThan(0),
      ),
    );
    const shadow = plannerHost!.shadowRoot!;
    expect(
      shadow.querySelector('[data-units="floz"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    const tile = shadow.querySelector<HTMLButtonElement>(
      '[data-action="add-saved"]',
    );
    expect(tile?.textContent).toContain("Gel · 45 g · 100 mg");
    act(() => tile?.click());
    // A remount would replace the planner's UI and empty section 02.
    const shell = shadow.querySelector(".app-shell");
    const packed = () =>
      shadow.querySelectorAll('#inventory [data-list="solids"] .pack-row')
        .length;
    expect(packed()).toBe(1);

    act(() =>
      shadow.querySelector<HTMLButtonElement>('[data-units="ml"]')?.click(),
    );
    expect(onUnitsChange).toHaveBeenCalledWith("ml");
    // The host stores the choice and re-renders with it: the planner stays mounted.
    await act(async () => render("ml"));
    expect(shadow.querySelector(".app-shell")).toBe(shell);
    expect(packed()).toBe(1);

    act(() =>
      shadow
        .querySelector<HTMLButtonElement>('[data-action="forget-saved"]')
        ?.click(),
    );
    expect(onSavedItemsChange).toHaveBeenCalledWith([]);
    await act(async () => render("ml", []));
    expect(shadow.querySelector(".app-shell")).toBe(shell);
    expect(packed()).toBe(1);
  });
});
