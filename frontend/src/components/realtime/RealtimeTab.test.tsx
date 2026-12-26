// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RideSummaryDto } from "../../realtime/types";
import { CalcError } from "../../calculator/courseProcessor";
import { at, ride, snapshot } from "./testRide";

const rides = vi.hoisted(() => ({
  rides: null as RideSummaryDto[] | null,
  loading: false,
  error: null as string | null,
  refresh: vi.fn(),
  startRide: vi.fn(),
  renameRide: vi.fn(async () => {}),
  setFinished: vi.fn(async () => {}),
  deleteRide: vi.fn(async () => {}),
}));
vi.mock("../../realtime/useRides", () => ({ useRides: () => rides }));
const store = vi.hoisted(() => ({
  lastOpenRide: vi.fn((): string | null => null),
  rememberOpenRide: vi.fn(),
}));
vi.mock("../../realtime/rideStore", () => store);
vi.mock("./RideLive", () => ({
  default: ({ rideId, onBack }: { rideId: string; onBack: () => void }) => (
    <button onClick={onBack}>live {rideId}</button>
  ),
}));

import RealtimeTab from "./RealtimeTab";
import StartRideDialog from "./StartRideDialog";

let host: HTMLDivElement;
let root: Root;
const onGoToRaceSheet = vi.fn();
const text = () => document.body.textContent!.replace(/\s+/g, " ");
const button = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent!.includes(label) || b.getAttribute("aria-label")?.includes(label),
  )!;
const click = (el: Element) => act(async () => (el as HTMLElement).click());
const showTab = () =>
  act(() =>
    root.render(
      <RealtimeTab
        userId="u1"
        etaMarginOpen={15}
        etaMarginClose={7}
        onGoToRaceSheet={onGoToRaceSheet}
      />,
    ),
  );

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.clearAllMocks();
  store.lastOpenRide.mockReturnValue(null);
  Object.assign(rides, { rides: [ride()], loading: false, error: null });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("RealtimeTab", () => {
  it("reopens the last ride, and goes back to a refreshed list", async () => {
    store.lastOpenRide.mockReturnValue("r9");
    showTab();
    expect(text()).toContain("live r9");
    await click(button("live"));
    expect(store.rememberOpenRide).toHaveBeenCalledWith("u1", null);
    expect(rides.refresh).toHaveBeenCalled();
    expect(text()).toContain("Mishigami 2026");
  });

  it("opens a ride and remembers it", async () => {
    showTab();
    await click(button("Open Mishigami"));
    expect(store.rememberOpenRide).toHaveBeenCalledWith("u1", "r1");
    expect(text()).toContain("live r1");
  });

  it("counts logged checkpoints without the start, as the card does", () => {
    rides.rides = [ride({ logged_count: 3 }), ride({ id: "r2", logged_count: 0 })];
    showTab();
    expect(text()).toContain("2 of 4 logged");
    expect(text()).toContain("0 of 4 logged");
  });

  it("with no rides, points to the Race Sheet", async () => {
    rides.rides = [];
    showTab();
    expect(text()).toContain("No rides yet");
    await click(button("Go to Race Sheet"));
    expect(onGoToRaceSheet).toHaveBeenCalled();
  });

  it("loading, and an error with a retry instead of the empty text", async () => {
    rides.rides = null;
    showTab();
    expect(text()).toContain("Loading rides");
    rides.error = "Couldn't load your rides.";
    showTab();
    expect(text()).not.toContain("Loading rides");
    expect(text()).not.toContain("No rides yet");
    await click(button("Try again"));
    expect(rides.refresh).toHaveBeenCalled();
  });

  it("asks before deleting and shows why it failed", async () => {
    rides.deleteRide.mockRejectedValueOnce(new Error("Couldn't delete the ride."));
    showTab();
    await click(button("Delete Mishigami"));
    expect(rides.deleteRide).not.toHaveBeenCalled();
    await click(document.querySelector("dialog[open] .confirm-modal__confirm-btn")!);
    expect(rides.deleteRide).toHaveBeenCalledWith("r1");
    expect(host.querySelector("[role=alert]")!.textContent).toContain("Couldn't delete the ride.");
  });

  it("renames, keeping the dialog open on an error", async () => {
    rides.renameRide.mockRejectedValueOnce(new Error("No connection."));
    showTab();
    await click(button("Rename Mishigami"));
    await click(button("Save"));
    expect(text()).toContain("No connection.");
    await click(button("Save"));
    expect(rides.renameRide).toHaveBeenLastCalledWith("r1", "Mishigami 2026");
    expect(document.querySelector("dialog.ride-dialog")).toBeNull();
  });
});

describe("StartRideDialog", () => {
  const onStarted = vi.fn();
  const onClose = vi.fn();
  const showDialog = (buildSnapshot: () => typeof snapshot) =>
    act(() =>
      root.render(
        <StartRideDialog
          open
          userId="u1"
          defaultName="Mishigami"
          buildSnapshot={buildSnapshot}
          sourcePlanId="p1"
          onClose={onClose}
          onStarted={onStarted}
        />,
      ),
    );

  it("shows the start and checkpoints, and freezes the plan on Start", async () => {
    rides.startRide.mockResolvedValue(ride({ id: "new" }));
    const build = vi.fn(() => snapshot);
    showDialog(build);
    expect(text()).toContain("Sun, Jun 14, 2026, 7:00 AM CDT");
    expect(text()).toContain("Checkpoints4");
    expect(text()).toContain("Later edits to the plan won't change it.");
    build.mockClear();
    await click(document.querySelector("button[type=submit]")!);
    expect(build).toHaveBeenCalledOnce();
    expect(rides.startRide).toHaveBeenCalledWith({
      name: "Mishigami",
      sourcePlanId: "p1",
      snapshot,
    });
    expect(onStarted).toHaveBeenCalledWith("new");
  });

  it("can't be closed while the request runs", async () => {
    let done!: (r: ReturnType<typeof ride>) => void;
    rides.startRide.mockReturnValue(new Promise((resolve) => (done = resolve)));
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
    await act(async () => done(ride({ id: "new" })));
    expect(onStarted).toHaveBeenCalledWith("new");
  });

  it("warns about a plan that started over 12 hours ago, but allows it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(at("20:00", 24)));
    showDialog(() => snapshot);
    expect(text()).toContain("This plan started 10 days ago, so everything will show as overdue.");
    expect(document.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(false);
    act(() => root.render(null));
    vi.setSystemTime(new Date(at("18:00")));
    showDialog(() => snapshot);
    expect(text()).not.toContain("This plan started");
    vi.useRealTimers();
  });

  it("shows why starting failed and can be tried again", async () => {
    rides.startRide.mockRejectedValue(new Error("Couldn't start the ride. Check your connection."));
    showDialog(() => snapshot);
    await click(document.querySelector("button[type=submit]")!);
    expect(text()).toContain("Couldn't start the ride.");
    expect(document.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(false);
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("can't start from a plan that doesn't calculate", () => {
    showDialog(() => {
      throw new CalcError("bad", ["Speed too low."]);
    });
    expect(text()).toContain("Speed too low.");
    expect(document.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(true);
  });
});
