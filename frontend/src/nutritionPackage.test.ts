// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { mountPlanner } from "fuel-hydration-scheduler";

describe("nutrition planner package", () => {
  it("mounts with a split duration and removes its UI on cleanup", () => {
    const host = document.createElement("div");
    const planner = mountPlanner(host, { embedded: true, durationMin: 361 });

    expect(host.shadowRoot?.querySelector<HTMLInputElement>("#duration")?.value).toBe("361");
    expect(host.shadowRoot?.querySelector(".topbar")).toBeNull();
    expect(host.shadowRoot?.querySelector(".setup-panel")?.textContent).toContain("YOUR SPLIT");
    expect(() => planner.getDocument()).toThrow(/optimize/i);

    planner.destroy();
    expect(host.shadowRoot?.childElementCount).toBe(0);
  });
});
