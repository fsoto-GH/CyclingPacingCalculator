// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  isPlanStale,
  mountPlanner,
  rebaseConfig,
  rebaseTargets,
} from "fuel-hydration-scheduler";

describe("nutrition planner package", () => {
  it("mounts with a split duration and removes its UI on cleanup", () => {
    const host = document.createElement("div");
    const planner = mountPlanner(host, { embedded: true, durationMin: 361 });

    expect(
      host.shadowRoot?.querySelector<HTMLInputElement>("#duration")?.value,
    ).toBe("361");
    expect(host.shadowRoot?.querySelector(".topbar")).toBeNull();
    expect(
      host.shadowRoot?.querySelector(".setup-panel")?.textContent,
    ).toContain("YOUR SPLIT");
    expect(() => planner.getDocument()).toThrow(/optimize/i);

    planner.destroy();
    expect(host.shadowRoot?.childElementCount).toBe(0);
  });

  it("exports the duration re-fit helpers", () => {
    expect(typeof isPlanStale).toBe("function");
    expect(typeof rebaseConfig).toBe("function");
    const targets = rebaseTargets(
      [{ carbsGph: 80, sodiumMgph: 600, fluidMlph: 500 }],
      90,
    );
    expect(targets.map((t) => [t.startMin, t.endMin, t.carbsGph])).toEqual([
      [0, 60, 80],
      [60, 90, 80],
    ]);
  });
});
