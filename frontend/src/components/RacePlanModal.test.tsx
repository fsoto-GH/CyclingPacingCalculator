// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RacePlanSummary } from "../api";
import { ride } from "./realtime/testRide";

const api = vi.hoisted(() => ({
  listAllRacePlans: vi.fn(),
  createRacePlan: vi.fn(),
  updateRacePlan: vi.fn(),
  deleteRacePlan: vi.fn(async () => {}),
  getRacePlan: vi.fn(),
}));
vi.mock("../api", () => api);
const store = vi.hoisted(() => ({ droppedRide: vi.fn() }));
vi.mock("../realtime/rideStore", () => store);
vi.mock("../gpxStore", () => ({ listGpxNames: async () => new Set(["here"]) }));

import RacePlanModal from "./RacePlanModal";

const plan = (over: Partial<RacePlanSummary> = {}): RacePlanSummary => ({
  id: "p1",
  user_id: "u1",
  name: "Mishigami",
  is_public: false,
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
  ride: null,
  ...over,
});
const course = (gpx: string | null, rwgps: number | null = null) => ({
  start_time: "2026-06-14T07:00",
  timezone: "America/Chicago",
  unit_system: "imperial" as const,
  distance: 100,
  split_count: 2,
  gpx_file_name: gpx,
  rwgps_route_id: rwgps,
});

let host: HTMLDivElement;
let root: Root;
const on = {
  onClose: vi.fn(),
  onSaveOpenPlan: vi.fn(async () => {}),
  onLoad: vi.fn(),
  onChanged: vi.fn(),
  onDeleted: vi.fn(),
  onSaveCourse: vi.fn(),
  onBrowseExamples: vi.fn(),
};
const writeText = vi.fn<[string], Promise<void>>(async () => {});
type Props = Partial<Parameters<typeof RacePlanModal>[0]>;

const text = () => document.body.textContent!.replace(/\s+/g, " ");
const click = (el: Element) => act(async () => (el as HTMLElement).click());
const rows = () =>
  [...document.querySelectorAll(".plan-row")].map((r) => r.textContent!);
/** The button with this text or label, in the dialog that is on top. */
function button(name: string): HTMLButtonElement {
  const top = [...document.querySelectorAll("dialog[open]")].pop()!;
  const found = [...top.querySelectorAll("button")].find(
    (b) =>
      b.getAttribute("aria-label") === name || b.textContent!.trim() === name,
  );
  if (!found) throw new Error(`No button "${name}" in: ${top.textContent}`);
  return found;
}
async function choose(name: string, item: string) {
  await click(button(`More actions for ${name}`));
  await click(button(item));
}
async function render(props: Props = {}) {
  await act(async () =>
    root.render(
      <RacePlanModal
        open
        savedVersion={0}
        openPlanId={null}
        unsaved={null}
        rideUserId="u1"
        {...on}
        {...props}
      />,
    ),
  );
}
async function show(plans: RacePlanSummary[], props: Props = {}) {
  api.listAllRacePlans.mockResolvedValue(plans);
  await render(props);
}

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  api.updateRacePlan.mockImplementation(async (id, patch) => ({
    plan: plan({ id, ...patch }),
    ride: null,
  }));
  api.getRacePlan.mockImplementation(async (id) => ({
    ...plan({ id, description: "Notes" }),
    payload: { name: "Mishigami", segments: [] },
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the list", () => {
  it("shows each plan's ride, counted as on the ride's own card", async () => {
    await show([
      plan({ ride: ride({ logged_count: 3 }) }),
      plan({
        id: "p2",
        name: "Dagger",
        ride: ride({ finished_at: "2026-06-02T00:00:00Z" }),
      }),
      plan({ id: "p3", name: "Third" }),
    ]);
    expect(rows()[0]).toContain("Ride in progress · 2 of 4");
    expect(rows()[1]).toContain("Ride finished");
    expect(rows()[2]).not.toContain("Ride");
  });

  it("doesn't mention rides when Realtime is off", async () => {
    await show([plan({ ride: ride({ logged_count: 3 }) })], {
      rideUserId: null,
    });
    expect(text()).not.toContain("Ride in progress");
    expect(text()).not.toContain("Riding now");
  });

  it("is fetched again each time it opens", async () => {
    await show([plan()]);
    await render({ open: false });
    await show([plan({ name: "Renamed elsewhere" })]);
    expect(api.listAllRacePlans).toHaveBeenCalledTimes(2);
    expect(rows()[0]).toContain("Renamed elsewhere");
  });

  it("marks the open plan, and only offers to open the others", async () => {
    await show([plan(), plan({ id: "p2", name: "Dagger" })], {
      openPlanId: "p1",
      unsaved: { name: "Mishigami", canSave: true },
    });
    const row = rows().find((r) => r.includes("Mishigami"));
    expect(row).toContain("Open now");
    expect(row).toContain("Unsaved changes");
    expect(() => button("Open Mishigami")).toThrow();
    button("Open Dagger");
  });

  it("warns about a GPX file that isn't here, unless the route comes from RideWithGPS", async () => {
    await show([
      plan({ summary: course("gone") }),
      plan({ id: "p2", name: "Here", summary: course("here") }),
      plan({ id: "p3", name: "Online", summary: course("gone", 7) }),
    ]);
    const warned = rows().filter((r) => r.includes("GPX not on this device"));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("Mishigami");
  });

  it("filters, says how many are left, and starts afresh next time", async () => {
    const pick = (label: string, value: string) =>
      act(async () => {
        const el = document.querySelector<HTMLSelectElement>(
          `select[aria-label="${label}"]`,
        )!;
        el.value = value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    const plans = [
      plan({ summary: course("here"), is_public: true }),
      plan({ id: "p2", name: "Dagger", summary: course("here") }),
      plan({ id: "p3", name: "Undated" }),
    ];
    await show(plans);
    await pick("Year", "2026");
    expect(rows()).toHaveLength(2);
    await pick("Who can open it", "public");
    expect(rows()).toHaveLength(1);
    expect(text()).toContain("1 of 3 plans");
    await pick("Status", "upcoming");
    expect(text()).toContain("No plans match these filters.");
    await click(button("Show all plans"));
    expect(rows()).toHaveLength(3);
    await pick("Year", "2026");
    await render({ open: false });
    await show(plans);
    expect(rows()).toHaveLength(3);
  });

  it("doesn't offer to filter by ride when Realtime is off", async () => {
    await show([plan()], { rideUserId: null });
    expect(document.querySelector("optgroup")).toBeNull();
  });

  it("offers a way on when there are no plans, and when they can't be loaded", async () => {
    await show([]);
    await click(button("Save this course"));
    expect(on.onSaveCourse).toHaveBeenCalled();
    await render({ open: false });
    api.listAllRacePlans.mockRejectedValue(new Error("offline"));
    await render();
    expect(text()).toContain("Could not refresh your plans.");
    api.listAllRacePlans.mockResolvedValue([plan()]);
    await click(button("Try again"));
    expect(rows()).toHaveLength(1);
  });
});

describe("opening a plan", () => {
  it("opens at once when nothing would be lost", async () => {
    await show([plan()]);
    await click(button("Open Mishigami"));
    const [form, opened] = on.onLoad.mock.calls[0];
    expect(form).toEqual({ name: "Mishigami", segments: [] });
    expect(opened).toMatchObject({ id: "p1", user_id: "u1" });
    expect(opened).not.toHaveProperty("payload");
    expect(on.onClose).toHaveBeenCalled();
  });

  it("asks first when the open plan has unsaved changes, and can save them", async () => {
    await show([plan()], {
      openPlanId: "p2",
      unsaved: { name: "Dagger", canSave: true },
    });
    await click(button("Open Mishigami"));
    expect(on.onLoad).not.toHaveBeenCalled();
    expect(text()).toContain('"Dagger" has unsaved changes');
    await click(button("Save and open"));
    expect(on.onSaveOpenPlan).toHaveBeenCalled();
    expect(on.onLoad).toHaveBeenCalled();
  });

  it("stays when those changes can't be saved", async () => {
    on.onSaveOpenPlan.mockRejectedValueOnce(new Error("Too large."));
    await show([plan()], {
      openPlanId: "p2",
      unsaved: { name: "Dagger", canSave: true },
    });
    await click(button("Open Mishigami"));
    await click(button("Save and open"));
    expect(text()).toContain("Too large.");
    expect(on.onLoad).not.toHaveBeenCalled();
  });

  it("can drop the changes, or leave things as they are", async () => {
    await show([plan()], {
      openPlanId: "p2",
      unsaved: { name: "Dagger", canSave: true },
    });
    await click(button("Open Mishigami"));
    await click(button("Cancel"));
    expect(on.onLoad).not.toHaveBeenCalled();
    await click(button("Open Mishigami"));
    await click(button("Discard"));
    expect(on.onSaveOpenPlan).not.toHaveBeenCalled();
    expect(on.onLoad).toHaveBeenCalled();
  });

  it("doesn't offer to save a course that isn't one of the rider's plans", async () => {
    await show([plan()], { unsaved: { name: "Course", canSave: false } });
    await click(button("Open Mishigami"));
    expect(() => button("Save and open")).toThrow();
    await click(button("Open anyway"));
    expect(on.onLoad).toHaveBeenCalled();
  });
});

describe("a plan's menu", () => {
  it("renames, and keeps the ride shown", async () => {
    await show([plan({ ride: ride({ logged_count: 3 }) })]);
    await choose("Mishigami", "Rename");
    const input =
      document.querySelector<HTMLInputElement>(".plan-rename input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, " Loop ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Save"));
    expect(api.updateRacePlan).toHaveBeenCalledWith("p1", { name: "Loop" });
    expect(on.onChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p1", name: "Loop" }),
    );
    expect(rows()[0]).toContain("Loop");
    expect(rows()[0]).toContain("Ride in progress");
  });

  it("leaves only the name field, or the menu, on Escape", async () => {
    await show([plan()]);
    const escape = async (el: Element) => {
      const key = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      await act(async () => void el.dispatchEvent(key));
      return key.defaultPrevented; // else the browser closes the dialog
    };
    await click(button("More actions for Mishigami"));
    expect(await escape(button("Rename"))).toBe(true);
    expect(document.querySelector(".plan-menu")).toBeNull();
    await choose("Mishigami", "Rename");
    expect(await escape(document.querySelector(".plan-rename input")!)).toBe(
      true,
    );
    expect(document.querySelector(".plan-rename")).toBeNull();
    expect(api.updateRacePlan).not.toHaveBeenCalled();
  });

  it("pins to the top, and unpins", async () => {
    api.updateRacePlan.mockImplementation(async (id, patch) => ({
      plan: plan({ id, name: "Dagger", ...patch }),
      ride: null,
    }));
    await show([
      plan({ summary: course("here") }),
      plan({ id: "p2", name: "Dagger" }),
    ]);
    expect(rows()[0]).toContain("Mishigami");
    await choose("Dagger", "Pin to top");
    expect(api.updateRacePlan).toHaveBeenCalledWith("p2", { is_pinned: true });
    expect(rows()[0]).toContain("Dagger");
    expect(document.querySelector(".plan-group-title")!.textContent).toBe(
      "Pinned",
    );
    await choose("Dagger", "Unpin");
    expect(api.updateRacePlan).toHaveBeenLastCalledWith("p2", {
      is_pinned: false,
    });
    expect(rows()[1]).toContain("Dagger");
  });

  it("duplicates as a private plan whose course has the new name too", async () => {
    api.createRacePlan.mockImplementation(async (name) =>
      plan({ id: "p9", name }),
    );
    await show([plan({ is_public: true })]);
    await choose("Mishigami", "Duplicate");
    expect(api.createRacePlan).toHaveBeenCalledWith(
      "Mishigami (copy)",
      false,
      "Notes",
      {
        name: "Mishigami (copy)",
        segments: [],
      },
    );
    expect(rows()).toHaveLength(2);
  });

  it("asks before making a plan public, then copies its link", async () => {
    await show([plan({ summary: course("here") })]);
    await choose("Mishigami", "Make public…");
    expect(api.updateRacePlan).not.toHaveBeenCalled();
    expect(text()).toContain("They won't get the map");
    await click(button("Make public & copy link"));
    expect(api.updateRacePlan).toHaveBeenCalledWith("p1", { is_public: true });
    expect(writeText.mock.calls[0][0]).toContain("race_plan=p1");
    expect(on.onChanged).toHaveBeenCalledWith(
      expect.objectContaining({ is_public: true }),
    );
    expect(rows()[0]).toContain("Public");
  });

  it("says that the ride's times go with the plan, and forgets them here", async () => {
    await show([plan({ ride: ride({ logged_count: 5 }) })]);
    await choose("Mishigami", "Delete…");
    expect(text()).toContain(
      "Its ride, with times logged at 5 checkpoints, will be deleted too.",
    );
    await click(button("Keep plan"));
    expect(api.deleteRacePlan).not.toHaveBeenCalled();
    await choose("Mishigami", "Delete…");
    await click(button("Delete plan"));
    expect(api.deleteRacePlan).toHaveBeenCalledWith("p1");
    expect(store.droppedRide).toHaveBeenCalledWith("u1", "r1");
    expect(on.onDeleted).toHaveBeenCalledWith("p1");
    expect(text()).toContain("No saved plans yet");
  });

  it("deletes a plan without a ride, leaving the rest", async () => {
    await show([plan(), plan({ id: "p2", name: "Dagger" })]);
    await choose("Mishigami", "Delete…");
    expect(text()).not.toContain("Its ride");
    await click(button("Delete plan"));
    expect(store.droppedRide).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
  });
});
