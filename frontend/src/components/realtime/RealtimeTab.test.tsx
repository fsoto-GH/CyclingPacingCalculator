// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RideSummaryDto } from "../../realtime/types";
import { CalcError } from "../../calculator/courseProcessor";
import { at, ride, snapshot } from "./testRide";

const planRide = vi.hoisted(() => ({
  ride: null as RideSummaryDto | null,
  known: true,
  others: [] as RideSummaryDto[],
  loading: false,
  error: null as string | null,
  refresh: vi.fn(),
}));
vi.mock("../../realtime/usePlanRide", () => ({ usePlanRide: () => planRide }));
const store = vi.hoisted(() => ({
  startRide: vi.fn(async () => {}),
  removeRide: vi.fn(async () => {}),
}));
vi.mock("../../realtime/rideStore", () => store);
vi.mock("./RideLive", () => ({
  default: ({ rideId, onBack, onDelete }: RideLiveProps) => (
    <div>
      live {rideId}
      {onBack && <button onClick={onBack}>Back</button>}
      <button onClick={() => void onDelete(rideId)}>Delete ride</button>
    </div>
  ),
}));

import RealtimeTab, { type RealtimeTabProps } from "./RealtimeTab";
import RideConflictDialog from "./RideConflictDialog";
import type { RideLiveProps } from "./RideLive";
import StartRideDialog from "./StartRideDialog";
import { RideConflictError } from "../../realtime/planUpdate";

let host: HTMLDivElement;
let root: Root;
const onStart = vi.fn();
const onOpenPlan = vi.fn<[string], Promise<void>>(async () => {});
const text = () => document.body.textContent!.replace(/\s+/g, " ");
const button = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (b) =>
      b.textContent!.includes(label) ||
      b.getAttribute("aria-label")?.includes(label),
  )!;
const click = (el: Element) => act(async () => (el as HTMLElement).click());
const mine = { id: "p1", name: "Mishigami", isMine: true };
const dagger = ride({ id: "r2", plan_id: "p2", name: "Dagger" });
const showTab = (props: Partial<RealtimeTabProps> = {}) =>
  act(() =>
    root.render(
      <RealtimeTab
        userId="u1"
        etaMarginOpen={15}
        etaMarginClose={7}
        gpxTrack={null}
        plan={mine}
        startBlocked={null}
        hasUnsavedChanges={false}
        onStart={onStart}
        onOpenPlan={onOpenPlan}
        {...props}
      />,
    ),
  );

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.clearAllMocks();
  Object.assign(planRide, {
    ride: null,
    known: true,
    others: [],
    loading: false,
    error: null,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("RealtimeTab", () => {
  it("shows the loaded plan's ride, with nowhere to go back to", async () => {
    planRide.ride = ride();
    planRide.others = [dagger];
    showTab();
    expect(text()).toContain("live r1");
    expect(button("Back")).toBeUndefined();
    // Another ride would only distract from the one under way.
    expect(text()).not.toContain("Dagger");
    await click(button("Delete ride"));
    expect(store.removeRide).toHaveBeenCalledWith("u1", "r1");
  });

  it("without a ride, offers to start one", async () => {
    showTab();
    expect(text()).toContain("Mishigami has no ride yet.");
    expect(text()).not.toContain("saved first");
    await click(button("Start ride"));
    expect(onStart).toHaveBeenCalled();
  });

  it("says when the plan has to be saved or copied first, or can't be started", () => {
    showTab({ plan: null });
    expect(text()).toContain("The plan has to be saved first.");
    showTab({ plan: { ...mine, isMine: false } });
    expect(text()).toContain("someone else's plan");
    showTab({ startBlocked: "The route is still loading" });
    expect(text()).toContain("The route is still loading");
    expect(button("Start ride").disabled).toBe(true);
  });

  it("doesn't say that there is no ride before it knows", async () => {
    planRide.known = false;
    planRide.loading = true;
    showTab();
    expect(text()).toContain("Loading ride");
    Object.assign(planRide, {
      loading: false,
      error: "Couldn't load your rides.",
    });
    showTab();
    expect(text()).not.toContain("has no ride yet");
    await click(button("Try again"));
    expect(planRide.refresh).toHaveBeenCalled();
    // An unsaved plan can't have one, so there is nothing to wait for.
    showTab({ plan: null });
    expect(text()).toContain("has no ride yet");
  });

  it("links to another plan's ride, which loads that plan", async () => {
    planRide.others = [dagger];
    showTab();
    await click(button("Dagger: ride in progress"));
    expect(onOpenPlan).toHaveBeenCalledWith("p2");
    expect(text()).not.toContain("live r2");
  });

  it("asks before that loses unsaved changes", async () => {
    planRide.others = [dagger];
    showTab({ hasUnsavedChanges: true });
    await click(button("Dagger: ride in progress"));
    expect(onOpenPlan).not.toHaveBeenCalled();
    expect(text()).toContain("Unsaved changes to Mishigami will be lost.");
    await click(
      document.querySelector("dialog[open] .confirm-modal__confirm-btn")!,
    );
    expect(onOpenPlan).toHaveBeenCalledWith("p2");
  });

  it("with no signal, shows that ride on its own, and a way back", async () => {
    planRide.others = [dagger];
    onOpenPlan.mockRejectedValueOnce(new Error("Offline"));
    showTab();
    await click(button("Dagger: ride in progress"));
    expect(text()).toContain("live r2");
    expect(text()).toContain("only its ride is shown");
    await click(button("Back"));
    expect(text()).toContain("Mishigami has no ride yet.");
  });

  it("leaves that ride when a plan is loaded", async () => {
    planRide.others = [dagger];
    onOpenPlan.mockRejectedValueOnce(new Error("Offline"));
    showTab();
    await click(button("Dagger: ride in progress"));
    showTab({ plan: { id: "p3", name: "Third", isMine: true } });
    expect(text()).toContain("Third has no ride yet.");
  });
});

describe("RideConflictDialog", () => {
  it("names the reason and what each choice does", async () => {
    const [onSaveCopy, onErase, onClose] = [vi.fn(), vi.fn(), vi.fn()];
    const show = (
      reason: "start" | "places" | "finished",
      logged = 5,
      busy = false,
    ) =>
      act(() =>
        root.render(
          <RideConflictDialog
            conflict={new RideConflictError(reason, "r1", logged)}
            planName="Mishigami"
            busy={busy}
            {...{ onSaveCopy, onErase, onClose }}
          />,
        ),
      );
    show("start");
    expect(text()).toContain("You changed the start time.");
    expect(text()).toContain("already has a ride, with times at 5 checkpoints");
    expect(text()).toContain("The ride stays with the original plan.");
    await click(button("Save as a copy"));
    expect(onSaveCopy).toHaveBeenCalled();
    await click(button("Erase ride and update"));
    expect(onErase).toHaveBeenCalled();
    show("places", 1);
    expect(text()).toContain("a checkpoint you've already passed");
    expect(text()).toContain("times at 1 checkpoint,");
    show("finished", 0, true);
    expect(text()).toContain("a finished ride");
    expect(text()).not.toContain("with times");
    expect(button("Save as a copy").disabled).toBe(true);
  });
});

describe("StartRideDialog", () => {
  const onStarted = vi.fn();
  const onClose = vi.fn();
  const showDialog = (
    buildSnapshot: () => typeof snapshot,
    onSave: (() => Promise<void>) | null = null,
  ) =>
    act(() =>
      root.render(
        <StartRideDialog
          userId="u1"
          planId="p1"
          planName="Mishigami"
          buildSnapshot={buildSnapshot}
          onSave={onSave}
          onClose={onClose}
          onStarted={onStarted}
        />,
      ),
    );

  it("shows the start and checkpoints, and takes the plan as it is on Start", async () => {
    const build = vi.fn(() => snapshot);
    showDialog(build);
    expect(text()).toContain("Sun, Jun 14, 2026, 7:00 AM CDT");
    expect(text()).toContain("Checkpoints4");
    expect(text()).toContain("The ride follows this plan.");
    expect(text()).not.toContain("Save and start");
    build.mockClear();
    await click(document.querySelector("button[type=submit]")!);
    expect(build).toHaveBeenCalledOnce();
    expect(store.startRide).toHaveBeenCalledWith("u1", "p1", snapshot);
    expect(onStarted).toHaveBeenCalled();
  });

  it("saves unsaved changes first, and doesn't start if that fails", async () => {
    const onSave = vi.fn(async () => {});
    onSave.mockRejectedValueOnce(new Error("Failed to update plan."));
    showDialog(() => snapshot, onSave);
    expect(text()).toContain("Your unsaved changes are saved first.");
    await click(button("Save and start"));
    expect(text()).toContain("Failed to update plan.");
    expect(store.startRide).not.toHaveBeenCalled();
    await click(button("Save and start"));
    expect(store.startRide).toHaveBeenCalledOnce();
    expect(onStarted).toHaveBeenCalled();
  });

  it("can't be closed while the request runs", async () => {
    let done!: () => void;
    store.startRide.mockReturnValueOnce(
      new Promise((resolve) => (done = resolve)),
    );
    showDialog(() => snapshot);
    const dialog = document.querySelector("dialog")!;
    await click(document.querySelector("button[type=submit]")!);
    const escape = new Event("cancel", { cancelable: true });
    act(() => void dialog.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    // A browser that closes it anyway gets it back.
    act(() => dialog.close());
    expect(dialog.open).toBe(true);
    await click(button("Cancel"));
    await click(button("Close"));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => done());
    expect(onStarted).toHaveBeenCalled();
  });

  it("warns about a plan that started over 12 hours ago, but allows it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(at("20:00", 24)));
    showDialog(() => snapshot);
    expect(text()).toContain(
      "This plan started 10 days ago, so everything will show as overdue.",
    );
    expect(
      document.querySelector<HTMLButtonElement>("button[type=submit]")!
        .disabled,
    ).toBe(false);
    act(() => root.render(null));
    vi.setSystemTime(new Date(at("18:00")));
    showDialog(() => snapshot);
    expect(text()).not.toContain("This plan started");
    vi.useRealTimers();
  });

  it("shows why starting failed and can be tried again", async () => {
    store.startRide.mockRejectedValueOnce(
      new Error("Couldn't start the ride. Check your connection."),
    );
    showDialog(() => snapshot);
    await click(document.querySelector("button[type=submit]")!);
    expect(text()).toContain("Couldn't start the ride.");
    expect(
      document.querySelector<HTMLButtonElement>("button[type=submit]")!
        .disabled,
    ).toBe(false);
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("can't start from a plan that doesn't calculate", () => {
    showDialog(() => {
      throw new CalcError("bad", ["Speed too low."]);
    });
    expect(text()).toContain("Speed too low.");
    expect(
      document.querySelector<HTMLButtonElement>("button[type=submit]")!
        .disabled,
    ).toBe(true);
  });
});
