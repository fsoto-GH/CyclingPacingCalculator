// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RacePlanSummary } from "../api";
import { ride } from "./realtime/testRide";

const api = vi.hoisted(() => ({
  listRacePlans: vi.fn(),
  updateRacePlan: vi.fn(),
  deleteRacePlan: vi.fn(async () => {}),
  getRacePlan: vi.fn(),
}));
vi.mock("../api", () => api);
const store = vi.hoisted(() => ({ droppedRide: vi.fn() }));
vi.mock("../realtime/rideStore", () => store);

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

let host: HTMLDivElement;
let root: Root;
const onDeleted = vi.fn();
const text = () => document.body.textContent!.replace(/\s+/g, " ");
const click = (el: Element) => act(async () => (el as HTMLElement).click());
async function show(plans: RacePlanSummary[], rideUserId: string | null = "u1") {
  api.listRacePlans.mockResolvedValue({ items: plans, total: plans.length, page: 1, per_page: 10 });
  await act(async () =>
    root.render(
      <RacePlanModal
        open
        onClose={() => {}}
        savedVersion={0}
        onLoad={() => {}}
        onDeleted={onDeleted}
        rideUserId={rideUserId}
      />,
    ),
  );
}

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("RacePlanModal", () => {
  it("shows each plan's ride, counted as on the ride's own card", async () => {
    await show([
      plan({ ride: ride({ logged_count: 3 }) }),
      plan({ id: "p2", name: "Dagger", ride: ride({ finished_at: "2026-06-02T00:00:00Z" }) }),
      plan({ id: "p3", name: "Third" }),
    ]);
    const cards = [...document.querySelectorAll(".example-card")].map((c) => c.textContent);
    expect(cards[0]).toContain("Ride in progress · 2 of 4");
    expect(cards[1]).toContain("Ride finished");
    expect(cards[2]).not.toContain("Ride");
  });

  it("doesn't mention rides when Realtime is off", async () => {
    await show([plan({ ride: ride() })], null);
    expect(text()).not.toContain("Ride in progress");
  });

  it("says that the ride's times go with the plan, and forgets them here", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await show([plan({ ride: ride({ logged_count: 5 }) })]);
    const remove = document.querySelector(".race-plan-delete-btn")!;
    await click(remove);
    expect(confirm).toHaveBeenCalledWith(
      'Delete "Mishigami"? Its ride, with times logged at 5 checkpoints, will be deleted too.',
    );
    expect(api.deleteRacePlan).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await click(remove);
    expect(api.deleteRacePlan).toHaveBeenCalledWith("p1");
    expect(store.droppedRide).toHaveBeenCalledWith("u1", "r1");
    expect(onDeleted).toHaveBeenCalledWith("p1");
  });

  it("deletes a plan without a ride as before", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    await show([plan()]);
    await click(document.querySelector(".race-plan-delete-btn")!);
    expect(confirm).toHaveBeenCalledWith('Delete "Mishigami"?');
    expect(store.droppedRide).not.toHaveBeenCalled();
  });
});
