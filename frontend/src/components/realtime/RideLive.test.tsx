// @vitest-environment happy-dom
import { act, forwardRef, useImperativeHandle } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeAdvice } from "../../calculator/realtimeRide";
import type { StrayTime } from "../../realtime/rideStore";
import type {
  Checkins,
  RideDto,
  RideStatus,
  SyncState,
} from "../../realtime/types";
import { at, evaluation, ref, ride, snapshot, statusOf } from "./testRide";

const calc = vi.hoisted(() => ({
  computeRideStatus: vi.fn(),
  hasPlannedStop: vi.fn(() => true),
  checkinProblem: vi.fn((): string | null => null),
  inferCheckinInstant: vi.fn(),
  leftBeforeArriving: vi.fn(() => false),
  timeAdvice: vi.fn((): TimeAdvice | null => null),
}));
vi.mock("../../calculator/realtimeRide", () => calc);
const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../../realtime/useRide", () => ({ useRide: () => store.current }));

// Leaflet needs a real layout; what is drawn is covered by rideMapLeg.test.ts.
const setView = vi.hoisted(() => vi.fn());
vi.mock("react-leaflet", () => {
  const Nothing = () => null;
  return {
    MapContainer: forwardRef(function MapContainer(_props, ref) {
      useImperativeHandle(ref, () => ({ setView }));
      return <div data-testid="map" />;
    }),
    Marker: Nothing,
    Pane: Nothing,
    Polyline: Nothing,
    Popup: Nothing,
    TileLayer: Nothing,
    AttributionControl: Nothing,
    Circle: Nothing,
    useMap: Nothing,
    useMapEvents: Nothing,
  };
});

import RideLive from "./RideLive";

let host: HTMLDivElement;
let root: Root;
const setCheckin = vi.fn();
const clearCheckin = vi.fn();
const takeStray = vi.fn();
const discardStray = vi.fn();
const retry = vi.fn();
const setFinished = vi.fn(async () => {});
const onBack = vi.fn();
const onDelete = vi.fn(async () => {});

function show(
  status: RideStatus,
  opts: {
    checkins?: Checkins;
    ride?: RideDto | null;
    strays?: StrayTime[];
    sync?: SyncState;
    error?: string | null;
    /** The ride of another plan than the one that is loaded. */
    apart?: boolean;
  } = {},
) {
  calc.computeRideStatus.mockReturnValue(status);
  store.current = {
    ride: opts.ride === undefined ? ride() : opts.ride,
    checkins: opts.checkins ?? {},
    strays: opts.strays ?? [],
    loading: false,
    error: opts.error ?? null,
    sync: opts.sync ?? { kind: "synced" },
    setCheckin,
    clearCheckin,
    takeStray,
    discardStray,
    retry,
    setFinished,
  };
  act(() =>
    root.render(
      <RideLive
        userId="u1"
        rideId="r1"
        etaMarginOpen={15}
        etaMarginClose={7}
        gpxTrack={null}
        onBack={opts.apart ? onBack : undefined}
        onDelete={onDelete}
      />,
    ),
  );
}

const text = () => document.body.textContent!.replace(/\s+/g, " ");
const main = () => host.querySelector<HTMLButtonElement>(".ride-main-btn")!;
const button = (label: string, selector = "button") =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((b) =>
    b.textContent!.replace(/\s+/g, " ").includes(label),
  )!;
const click = (el: Element) => act(() => (el as HTMLElement).click());
const texts = (selector: string) =>
  [...host.querySelectorAll(selector)].map((el) =>
    el.textContent!.replace(/\s+/g, " ").trim(),
  );
const rows = () => texts(".ride-leg");

const LATE: Checkins = { 1: { arrivedAt: at("19:38"), departedAt: null } };
const late = (over: Partial<RideStatus> = {}, r = {}) =>
  statusOf({ latestIdx: 1, delaySec: 18 * 60, pace: "behind", ...over }, LATE, {
    2: { arrival: at("22:53") },
    ...r,
  });

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.useFakeTimers();
  vi.setSystemTime(new Date(at("20:00")));
  vi.clearAllMocks();
  calc.checkinProblem.mockReturnValue(null);
  calc.timeAdvice.mockReturnValue(null);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("phases", () => {
  it("not started: the button logs the start's departure", () => {
    vi.setSystemTime(new Date(at("06:30")));
    show(statusOf({ phase: "not-started" }));
    expect(text()).toContain("Not started");
    expect(texts(".ride-figures > div")).toEqual(["7:00 AM CDT planned start"]);
    expect(texts(".ride-today")).toEqual(["Sun, Jun 14 · Day 1 6:30 AM CDT"]);
    expect(main().textContent).toBe("I've started");
    vi.setSystemTime(new Date("2026-06-14T12:04:31.250Z"));
    click(main());
    expect(setCheckin).toHaveBeenCalledWith(0, {
      arrivedAt: null,
      departedAt: "2026-06-14T12:04:31.250Z",
    });
  });

  it("riding: status, next checkpoint, planned and new time, and its stop", () => {
    show(
      late(
        {},
        {
          2: {
            arrival: at("22:53"),
            stop: evaluation({ state: "closing-soon", spareSec: 420 }),
          },
        },
      ),
      { checkins: LATE },
    );
    expect(host.querySelector(".ride-headline")!.textContent).toContain(
      "18 min behind",
    );
    expect(text()).toContain("arrived Manitowoc 7:38 PM");
    expect(text()).toContain("Next · 2 of 4");
    expect(texts(".ride-figures > div")).toEqual([
      "10:53 PM CDT plan 10:35 PM",
      "42 mi from Manitowoc",
    ]);
    expect(texts(".ride-main-stop")).toEqual([
      "Kwik TripNear closecloses 11:00 PM, 7 min to spare",
    ]);
    expect(main().textContent).toBe("I'm at Green Bay");
    vi.setSystemTime(new Date(at("22:50")));
    click(main());
    expect(setCheckin).toHaveBeenCalledWith(2, {
      arrivedAt: at("22:50"),
      departedAt: null,
    });
  });

  it("stopped: when to leave, and both ways on", () => {
    vi.setSystemTime(new Date(at("19:39")));
    show(late({ phase: "stopped" }), { checkins: LATE });
    expect(text()).toContain("Stopped · 20 min planned");
    expect(texts(".ride-figures > div")).toEqual([
      "7:40 PM CDT leave by, to be on plan",
      "7:58 PM CDT to stay 18 min behind",
    ]);
    expect(main().textContent).toBe("I'm leaving");
    click(main());
    // The arrival is kept.
    expect(setCheckin).toHaveBeenLastCalledWith(1, {
      arrivedAt: at("19:38"),
      departedAt: at("19:39"),
    });
    vi.setSystemTime(new Date(at("22:50")));
    click(button("Skip, I've reached Green Bay"));
    expect(setCheckin.mock.lastCall![0]).toBe(2);
    expect(setCheckin.mock.lastCall![1].departedAt).toBeNull();
  });

  it("stopped past the plan's time, then past both: says what can still be done", () => {
    vi.setSystemTime(new Date(at("19:50")));
    show(late({ phase: "stopped" }), { checkins: LATE });
    expect(texts(".ride-figures > div")).toEqual([
      "7:58 PM CDT leave by, to stay 18 min behind",
      "7:40 PM CDT was the plan",
    ]);
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(texts(".ride-figures > div")).toEqual([
      "20 min behind if you leave now",
      "7:40 PM CDT was the plan",
    ]);
  });

  it("dates the next checkpoint when it's on another day", () => {
    show(statusOf({ latestIdx: 2, pace: "on-time", delaySec: 0 }), {
      checkins: { 2: { arrivedAt: at("22:35"), departedAt: null } },
    });
    expect(texts(".ride-today")).toEqual(["Sun, Jun 14 · Day 1 8:00 PM CDT"]);
    expect(texts(".ride-figures > div")[0]).toBe(
      "Mon, Jun 15 · Day 2 12:50 AM CDT on plan",
    );
    // Its own stop first, then the smaller one on the way.
    expect(
      texts(".ride-card > .ride-main-stop, .ride-card > .ride-way-stop"),
    ).toEqual([
      "ShellOpenuntil 11:00 PM",
      "On the way: Oconto BarOpen28 mi in, ~Sun 10:53 PMuntil 11:00 PM",
    ]);
  });

  it("overdue: asks for the time, or whether they are still at the last stop", () => {
    vi.setSystemTime(new Date(at("23:00")));
    show(late({ overdue: true }), { checkins: LATE });
    expect(main().textContent).toBe("I'm at Green Bay");
    click(button("Still at Manitowoc? Log leaving now"));
    expect(setCheckin).toHaveBeenCalledWith(1, {
      arrivedAt: at("19:38"),
      departedAt: at("23:00"),
    });
    expect(text()).toContain("Not logged yet. Already there? Enter the time.");
    click(
      [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "Enter the time",
      )!,
    );
    expect(document.querySelector("dialog[open] h2")!.textContent).toBe(
      "Green Bay",
    );
  });

  it("doesn't ask 'still at' after a departure or without a planned stop", () => {
    show(late({ overdue: true }), {
      checkins: { 1: { ...LATE[1], departedAt: at("19:45") } },
    });
    expect(text()).not.toContain("Still at");
    calc.hasPlannedStop.mockReturnValueOnce(false);
    show(late({ overdue: true }), { checkins: LATE });
    expect(text()).not.toContain("Still at");
  });

  it("names each time's own zone when the clocks change between them", () => {
    const now = at("20:00", 14).replace("2026-06", "2026-12");
    vi.setSystemTime(new Date(now));
    show(late({ overdue: true }, { 2: { arrival: now } }), { checkins: LATE });
    expect(text()).toContain("7:00 PM CST plan Sun, Jun 14, 10:35 PM CDT");
  });

  it("arrived: offers Finish, with no second Finish button", async () => {
    const checkins = { 4: { arrivedAt: at("06:58", 15), departedAt: null } };
    show(
      statusOf(
        { phase: "arrived", latestIdx: 4, nextIdx: null, pace: "behind" },
        checkins,
      ),
      {
        checkins,
      },
    );
    expect(main().textContent).toBe("Finish ride");
    expect(host.querySelector(".ride-finish-btn")).toBeNull();
    await act(async () => main().click());
    expect(setFinished).toHaveBeenCalledWith(true);
  });

  it("finished: result, biggest gain and loss, Reopen and Delete", async () => {
    const checkins: Checkins = {
      0: { arrivedAt: null, departedAt: at("07:04") },
      1: { arrivedAt: at("19:08"), departedAt: null },
      4: { arrivedAt: at("06:58", 15), departedAt: null },
    };
    show(
      statusOf(
        { phase: "arrived", latestIdx: 4, nextIdx: null, pace: "behind" },
        checkins,
      ),
      { checkins, ride: ride({ finished_at: at("07:00", 15) }) },
    );
    expect(host.querySelector(".ride-headline")!.textContent).toBe(
      "18 min behind",
    );
    expect(text()).toContain("Finished Mon 6:58 AM CDT");
    expect(text()).toContain("23 h 54 min (plan 23 h 40 min)");
    expect(text()).toContain("Biggest gain16 min, Start to Manitowoc");
    expect(text()).toContain("Biggest loss30 min, Manitowoc to Finish");
    expect(host.querySelector(".ride-main-btn")).toBeNull();
    // Nothing is "next" any more, and no expected times are shown.
    expect(host.querySelector("[aria-current]")).toBeNull();
    expect(rows().join()).not.toContain("~");
    await act(async () => button("Reopen").click());
    expect(setFinished).toHaveBeenCalledWith(false);
    click(button("Delete"));
    expect(text()).toContain(
      "The ride and its times at 3 checkpoints will be deleted for good. The plan stays",
    );
    await act(async () =>
      document
        .querySelector<HTMLElement>("dialog[open] .confirm-modal__confirm-btn")!
        .click(),
    );
    expect(onDelete).toHaveBeenCalledWith("r1");
  });

  it("finishing early asks first, and shows the store's message when it fails", async () => {
    show(late(), { checkins: LATE });
    setFinished.mockRejectedValueOnce(
      new Error("Couldn't finish the ride. Check your connection."),
    );
    click(host.querySelector(".ride-finish-btn")!);
    expect(setFinished).not.toHaveBeenCalled();
    await act(async () =>
      document
        .querySelector<HTMLElement>(
          "dialog[open] .confirm-modal__actions .ghost-btn--primary",
        )!
        .click(),
    );
    expect(host.querySelector("[role=alert]")!.textContent).toContain(
      "Couldn't finish the ride",
    );
  });
});

describe("warning", () => {
  const closed = ref(3, "Shell", {
    state: "closed",
    closedForSec: 480,
    changedByDelay: true,
  });
  const base = {
    kind: "stock-up" as const,
    stockUpAt: ref(2, "Kwik Trip"),
    atStockUpNow: false,
    closed: [closed],
    nextOpen: ref(4, "Casey's"),
    distance: 110,
    durationSec: 8 * 3600,
    assumesLeavingNow: false,
  };
  const warn = (
    w: Partial<NonNullable<RideStatus["warning"]>>,
    moreAffected = 0,
  ) => {
    show(late({ warning: { ...base, ...w }, moreAffected }), {
      checkins: LATE,
    });
    return host.querySelector(".ride-warning")!.textContent!;
  };

  it("sits between the status and the card", () => {
    warn({});
    expect(
      [...host.querySelector(".ride-main")!.children].map(
        (c) => c.className.split(" ")[0],
      ),
    ).toEqual(["ride-status", "ride-warning", "ride-card"]);
  });

  it("is below the line on where to win time back, which isn't read out", () => {
    calc.timeAdvice.mockReturnValue({
      behindMin: 18,
      ifLeavingNow: false,
      stops: [{ idx: 3, minutes: 30 }],
    });
    warn({});
    expect(
      host.querySelector(".ride-status")!.lastElementChild!.textContent,
    ).toBe("Cut 18 min at Marinette to get back on plan.");
    expect(texts('[role="status"], [aria-live]').join()).not.toContain(
      "Cut 18 min",
    );
    calc.timeAdvice.mockReturnValue(null);
    warn({});
    expect(host.querySelector(".ride-status-advice")).toBeNull();
  });

  it("names the place to stock up, the closed stop and the next open one", () => {
    const t = warn({}, 2);
    expect(t).toContain("Stock up at Green Bay");
    expect(t).toContain(
      "Marinette closes 8 min before you arrive. Next open stop: Finish, 110 mi, about 8 h.",
    );
    expect(t).toContain("+2 more later");
  });

  it("without a warning, the link says what is wrong with the later stops", () => {
    show(late({ moreAffected: 2 }), { checkins: LATE });
    expect(text()).toContain("+2 later stops closed or closing soon");
    show(late({ moreAffected: 1 }), { checkins: { ...LATE } });
    expect(text()).toContain("+1 later stop closed or closing soon");
  });

  it("at the stop: before you leave", () => {
    const t = warn({ atStockUpNow: true });
    expect(t).toContain("Stock up before you leave");
    expect(t).toContain("Marinette will be closed.");
  });

  it("several closed, and none open before the finish", () => {
    const t = warn({
      closed: [ref(3, "Oconto Bar", {}, "intermediate"), closed],
      nextOpen: null,
    });
    expect(t).toContain("Oconto Bar and Marinette will be closed.");
    expect(t).toContain("No open stop before the finish, 110 mi, about 8 h.");
  });

  it("next stop closed", () => {
    const t = warn({
      kind: "next-closed",
      stockUpAt: null,
      closed: [ref(2, "Kwik Trip")],
      nextOpen: ref(3, "Shell"),
      distance: 52,
    });
    expect(t).toContain("Next stop will be closed");
    expect(t).toContain(
      "Green Bay will be closed. Next open stop: Marinette, 52 mi after Manitowoc.",
    );
  });

  it("says when the hours were last checked, if long ago", () => {
    const old = ride();
    old.snapshot = structuredClone(old.snapshot);
    old.snapshot.checkpoints[3].stop!.hoursCheckedAt = "2026-01-01T00:00:00Z";
    show(late({ warning: base }), { checkins: LATE, ride: old });
    expect(host.querySelector(".ride-warning")!.textContent).toContain(
      "Hours last checked 5 mo ago",
    );
  });
});

describe("one-tap logging", () => {
  beforeEach(() => void vi.setSystemTime(new Date(at("22:50"))));

  it("asks before logging an arrival far too soon, and keeps the tap's time", () => {
    vi.setSystemTime(new Date(at("19:40")));
    show(late(), { checkins: LATE });
    click(main());
    expect(setCheckin).not.toHaveBeenCalled();
    expect(text()).toContain("Already at Green Bay?");
    expect(text()).toContain(
      "The plan has 3 h 15 min from Manitowoc, and you logged arriving there 2 min ago.",
    );
    act(() => vi.advanceTimersByTime(5000));
    click(button("Yes, I'm there"));
    expect(setCheckin).toHaveBeenCalledWith(2, {
      arrivedAt: at("19:40"),
      departedAt: null,
    });
  });

  it("clears an old error on the next action", async () => {
    setFinished.mockRejectedValueOnce(new Error("Couldn't finish the ride."));
    show(late(), { checkins: LATE });
    click(host.querySelector(".ride-finish-btn")!);
    await act(async () => button("Finish ride", "dialog[open] button").click());
    expect(host.querySelector("[role=alert]")).not.toBeNull();
    act(() => vi.advanceTimersByTime(1500));
    click(main());
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("ignores a second tap within a second", () => {
    show(late(), { checkins: LATE });
    click(main());
    act(() => vi.advanceTimersByTime(600));
    click(main());
    expect(setCheckin).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(600));
    click(main());
    expect(setCheckin).toHaveBeenCalledTimes(2);
  });

  it("undo clears a new entry, and restores one it replaced", () => {
    show(late(), { checkins: LATE });
    click(main());
    expect(document.querySelector(".an-toast")!.textContent).toContain(
      "Arrived Green Bay, 10:50 PM",
    );
    click(document.querySelector(".ride-undo-btn")!);
    expect(clearCheckin).toHaveBeenCalledWith(2);
    expect(document.querySelector(".an-toast")).toBeNull();

    act(() => vi.advanceTimersByTime(1500));
    show(late({ phase: "stopped" }), { checkins: { ...LATE } });
    click(main());
    click(document.querySelector(".ride-undo-btn")!);
    expect(setCheckin).toHaveBeenLastCalledWith(1, LATE[1]);
  });

  it("undo goes away after about 10 seconds", () => {
    show(late(), { checkins: LATE });
    click(main());
    act(() => vi.advanceTimersByTime(9_900));
    expect(document.querySelector(".an-toast")).not.toBeNull();
    act(() => vi.advanceTimersByTime(200));
    act(() => vi.advanceTimersByTime(300));
    expect(document.querySelector(".an-toast")).toBeNull();
  });
});

describe("clock", () => {
  it("recalculates each minute and on becoming visible, and stops on unmount", () => {
    show(late(), { checkins: LATE });
    const now = () => calc.computeRideStatus.mock.lastCall![2];
    act(() => vi.advanceTimersByTime(60_000));
    expect(now()).toBe(Date.parse(at("20:01")));
    vi.setSystemTime(new Date(at("20:30")));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(now()).toBe(Date.parse(at("20:30")));
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    root = createRoot(host);
  });

  it("the live region doesn't change as the minutes pass", () => {
    show(late(), { checkins: LATE });
    const live = host.querySelector("[aria-live=polite]")!;
    const before = live.textContent;
    act(() => vi.advanceTimersByTime(180_000));
    expect(before).toContain("18 min behind");
    expect(live.textContent).toBe(before);
  });
});

describe("checkpoint list", () => {
  it("puts checkpoints under their day, names the zone once, and states in words", () => {
    const checkins = { ...LATE };
    show(
      late(
        {},
        {
          3: {
            stop: evaluation({
              state: "closed",
              eta: at("01:08", 15),
              closedForSec: 7680,
              changedByDelay: false,
              plannedState: "closed",
            }),
          },
        },
      ),
      { checkins },
    );
    const [start, manitowoc, greenBay, marinette, finish] = rows();
    expect(start).toMatch(/Not logged: Start, plan 7:00 AMCDT ?not logged/);
    expect(manitowoc).toContain(
      "Logged: Manitowoc, plan 7:20 PM, logged 7:38 PM",
    );
    expect(manitowoc).toContain("18 min behind");
    expect(greenBay).toContain("Next: Green Bay");
    expect(greenBay).toContain("~10:53 PM");
    expect(greenBay).not.toContain("CDT");
    expect(marinette).toContain("~12:50 AM");
    expect(marinette + finish).not.toContain("Mon");
    expect(texts(".ride-date")).toEqual([
      "Sun, Jun 14 Day 1",
      "Mon, Jun 15 Day 2",
    ]);
    expect(
      [...host.querySelectorAll(".ride-list ol")].map(
        (ol) => ol.children.length,
      ),
    ).toEqual([3, 2]);
    // The checkpoint's own stop comes first, named in its badge.
    expect(texts(".ride-leg-stop")).toEqual([
      "Kwik Trip—Openuntil 11:00 PM",
      "Shell—Closedcloses Sun 11:00 PM, 2 h 8 min before you arrive, closed on plan too",
      "On the way: Oconto BarOpenSun ~10:53 PM",
    ]);
  });

  it("holds an arrival against the planned arrival, and leaving against leaving", () => {
    const checkins: Checkins = {
      1: { arrivedAt: at("19:24"), departedAt: at("19:45") },
    };
    show(statusOf({ latestIdx: 1, pace: "on-time", delaySec: 300 }, checkins), {
      checkins,
    });
    expect(texts(".ride-leg")[1]).toMatch(
      /logged 7:24 PMleft 7:45 PM\+4, 4 min behind\+5, 5 min behind$/,
    );
    expect(texts(".ride-status-detail")).toEqual([
      "5 min behind left Manitowoc 7:45 PM",
    ]);
  });

  it("names the plan's day when a delay has pushed it past midnight", () => {
    show(late({}, { 2: { arrival: at("00:10", 15) } }), { checkins: LATE });
    expect(texts(".ride-date")).toEqual([
      "Sun, Jun 14 Day 1",
      "Mon, Jun 15 Day 2",
    ]);
    expect(rows()[2]).toContain("plan 10:35 PMSun, expected ~12:10 AM");
  });

  it("marks hours that are due a recheck, as the Race Sheet does", () => {
    const old = ride();
    old.snapshot = structuredClone(old.snapshot);
    old.snapshot.checkpoints[2].stop!.hoursCheckedAt = "2026-01-01T00:00:00Z";
    old.snapshot.checkpoints[3].stop!.googlePlaceId = "g1";
    show(late(), { checkins: LATE, ride: old });
    const stale = [...host.querySelectorAll(".eta-badge--unverified")];
    expect(stale.map((b) => b.textContent)).toEqual([
      "Open",
      "Kwik Trip—Open",
      "Shell—Open",
    ]);
    expect(stale[0].getAttribute("title")).toContain("Hours checked 5 mo ago");
  });

  it("has no stops under checkpoints that are done", () => {
    const checkins: Checkins = {
      3: { arrivedAt: at("00:50", 15), departedAt: null },
    };
    show(statusOf({ latestIdx: 3 }, checkins), { checkins });
    expect(host.querySelectorAll(".ride-leg-stop")).toHaveLength(0);
  });
});

it("leaving before the logged arrival opens the editor instead of logging it", () => {
  calc.leftBeforeArriving.mockReturnValueOnce(true);
  vi.setSystemTime(new Date(at("19:30")));
  show(late({ phase: "stopped" }), { checkins: LATE });
  click(main());
  expect(setCheckin).not.toHaveBeenCalled();
  expect(host.querySelector("[role=alert]")!.textContent).toContain(
    "You can't leave Manitowoc yet: its arrival is set to 7:38 PM.",
  );
  expect(document.querySelector("dialog[open] h2")!.textContent).toBe(
    "Manitowoc",
  );
});

describe("editor", () => {
  beforeEach(() => void vi.setSystemTime(new Date(at("00:30", 15))));
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  const type = (el: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  const openRow = (name: string) =>
    click(
      [...host.querySelectorAll(".ride-list button")].find((b) =>
        b.textContent!.includes(name),
      )!,
    );
  const submit = () =>
    click(document.querySelector("dialog[open] button[type=submit]")!);

  it("reads a typed time in the checkpoint's zone and shows its date", () => {
    calc.inferCheckinInstant.mockReturnValue(at("00:10", 15));
    show(late(), { checkins: LATE });
    openRow("Green Bay");
    expect(text()).toContain("Time (CDT)");
    type(field("ride-arrivedAt"), "00:10");
    expect(calc.inferCheckinInstant).toHaveBeenLastCalledWith(
      "00:10",
      "America/Chicago",
      at("22:53"),
    );
    expect(field("ride-arrivedAt-date").value).toBe("2026-06-15");
    submit();
    expect(setCheckin).toHaveBeenCalledWith(2, {
      arrivedAt: at("00:10", 15),
      departedAt: null,
    });
    expect(document.querySelector("dialog.ride-dialog")).toBeNull();
  });

  it("a date the rider picks wins over the inferred one", () => {
    calc.inferCheckinInstant.mockReturnValue(at("00:10", 15));
    show(late(), { checkins: LATE });
    openRow("Green Bay");
    type(field("ride-arrivedAt"), "00:10");
    type(field("ride-arrivedAt-date"), "2026-06-16");
    submit();
    expect(setCheckin.mock.lastCall![1].arrivedAt).toBe(at("00:10", 16));
  });

  it("warns but still saves", () => {
    calc.checkinProblem.mockReturnValue("This time is in the future.");
    show(late(), { checkins: LATE });
    openRow("Manitowoc");
    expect(text()).toContain("This time is in the future.");
    submit();
    // Untouched, so the stored instant is kept exactly.
    expect(setCheckin).toHaveBeenCalledWith(1, LATE[1]);
  });

  it("clears a logged checkpoint", () => {
    show(late(), { checkins: LATE });
    openRow("Manitowoc");
    click(document.querySelector(".ride-dialog-clear")!);
    expect(clearCheckin).toHaveBeenCalledWith(1);
  });

  it("the start has no arrival and the finish no departure", () => {
    show(late(), { checkins: LATE });
    openRow("Start");
    expect(field("ride-arrivedAt")).toBeNull();
    expect(field("ride-departedAt")).not.toBeNull();
    click(button("Cancel"));
    openRow("Finish");
    expect(field("ride-arrivedAt")).not.toBeNull();
    expect(field("ride-departedAt")).toBeNull();
  });
});

it("names checkpoints by where the split ends", () => {
  const auto = ride();
  auto.snapshot = structuredClone(auto.snapshot);
  auto.snapshot.checkpoints[1].name = "Chicago to Manitowoc";
  auto.snapshot.checkpoints[2].name = "D1.S2 Manitowoc → Green Bay";
  vi.setSystemTime(new Date(at("19:39")));
  show(late({ phase: "stopped" }), { checkins: LATE, ride: auto });
  expect(text()).toContain("arrived Manitowoc 7:38 PM");
  expect(text()).toContain("Skip, I've reached Green Bay");
});

describe("loading, errors and sync", () => {
  it("warns when the device can't keep the times", () => {
    const sync: SyncState = { kind: "pending", count: 1, memoryOnly: true };
    show(late(), { checkins: LATE, sync });
    expect(host.querySelector("[role=alert]")!.textContent).toContain(
      "This device can't save your times. Keep this page open until they're sent.",
    );
  });

  it("loading, then an error with a retry and a way back", () => {
    show(late(), { ride: null });
    expect(text()).toContain("Loading ride");
    expect(button("Back")).toBeUndefined();
    show(late(), { ride: null, error: "Couldn't load the ride.", apart: true });
    expect(host.querySelector("[role=alert]")!.textContent).toContain(
      "Couldn't load the ride.",
    );
    click(button("Try again"));
    expect(retry).toHaveBeenCalled();
    click(button("Back"));
    expect(onBack).toHaveBeenCalled();
  });

  it("shows what is waiting or refused, with a retry", () => {
    show(late(), { checkins: LATE, sync: { kind: "pending", count: 3 } });
    expect(text()).toContain("3 times waiting to send");
    show(late(), {
      checkins: LATE,
      sync: { kind: "error", count: 1, message: "Refused." },
    });
    expect(text()).toContain("1 time not sent: Refused.");
    click(button("Try again"));
    expect(retry).toHaveBeenCalled();
    show(late(), { checkins: LATE });
    expect(host.querySelector(".ride-sync")!.textContent).toContain("Synced");
  });
});

describe("a plan that changed on the way", () => {
  const stray: StrayTime = {
    key: "k1",
    place: { kind: "ride", km: 230 * 1.609344, name: "Oconto" },
    arrivedAt: at("23:41"),
    departedAt: at("23:55"),
    nearIdx: 3,
  };

  it("shows a time whose checkpoint is gone, without holding up the ride", () => {
    show(late(), { checkins: LATE, strays: [stray] });
    expect(text()).toContain("Oconto: arrived 11:41 PM, left 11:55 PM");
    expect(text()).toContain("this checkpoint isn't in it any more");
    expect(main()).not.toBeNull();
    click(button("Use for Marinette"));
    expect(takeStray).toHaveBeenCalledWith("k1", 3);
  });

  it("asks before discarding it, and offers no checkpoint that is far off", () => {
    show(late(), { checkins: LATE, strays: [{ ...stray, nearIdx: null }] });
    expect(button("Use for")).toBeUndefined();
    click(button("Discard"));
    expect(discardStray).not.toHaveBeenCalled();
    click(document.querySelector("dialog[open] .confirm-modal__confirm-btn")!);
    expect(discardStray).toHaveBeenCalledWith("k1");
  });

  it("says when the time is from an earlier ride of the plan", () => {
    const place = {
      kind: "ride" as const,
      km: 202 * 1.609344,
      name: "Green Bay",
    };
    show(late(), { checkins: LATE, strays: [{ ...stray, place, nearIdx: 2 }] });
    expect(text()).toContain("in the plan's earlier ride, which was deleted");
  });

  /** The plan as saved elsewhere: a checkpoint more, or one less, before Green Bay. */
  const changed = (checkpoints: RideDto["snapshot"]["checkpoints"]) =>
    ride({ revision: 2, snapshot: { ...snapshot, checkpoints } });
  const [start, manitowoc, greenBay, ...rest] = snapshot.checkpoints;
  const extra = { ...greenBay, name: "Denmark", courseDistance: 185 };

  it("keeps Undo and the editor on their checkpoint", () => {
    show(late(), { checkins: LATE });
    vi.setSystemTime(new Date(at("22:50")));
    click(main());
    setCheckin.mockClear();
    const more = changed([start, manitowoc, extra, greenBay, ...rest]);
    show(late(), { checkins: LATE, ride: more });
    click(button("Undo"));
    expect(clearCheckin).toHaveBeenCalledWith(3);

    click(host.querySelectorAll("button.ride-row")[3]);
    expect(document.querySelector("dialog[open]")!.textContent).toContain(
      "Green Bay",
    );
    show(late(), { checkins: LATE, ride: { ...ride(), revision: 3 } });
    expect(document.querySelector("dialog[open]")!.textContent).toContain(
      "Green Bay",
    );
  });

  it("closes them when their checkpoint is gone", () => {
    show(late(), { checkins: LATE });
    vi.setSystemTime(new Date(at("22:50")));
    click(main());
    expect(button("Undo")).toBeDefined();
    click(host.querySelectorAll("button.ride-row")[2]);
    expect(document.querySelector("dialog[open]")).not.toBeNull();
    const shorter = { ...late(), checkpoints: late().checkpoints.slice(0, 4) };
    show(shorter, {
      checkins: LATE,
      ride: changed([start, manitowoc, ...rest]),
    });
    expect(button("Undo")).toBeUndefined();
    expect(document.querySelector("dialog[open]")).toBeNull();
  });
});

describe("the map", () => {
  const placed = ride({
    snapshot: {
      ...snapshot,
      checkpoints: snapshot.checkpoints.map((cp, i) => ({
        ...cp,
        lat: 43 + i,
        lon: -87,
      })),
    },
  });
  const map = () => host.querySelector("[data-testid=map]");
  const toggle = () => host.querySelector(".ride-map-toggle");

  it("names the next checkpoint and can be closed", () => {
    show(late(), { ride: placed, checkins: LATE });
    expect(toggle()!.textContent).toContain("Map to Green Bay");
    expect(map()).not.toBeNull();
    expect(text()).toContain("once this plan's route is loaded");
    click(toggle()!);
    expect(map()).toBeNull();
  });

  it("zooms to each place on the leg, and only to those", () => {
    const withStops = structuredClone(placed);
    Object.assign(withStops.snapshot.checkpoints[3].stop!, {
      lat: 46.1,
      lon: -87.1,
    });
    const labels = () =>
      [...host.querySelectorAll('[aria-label^="Zoom to"]')].map((b) =>
        b.getAttribute("aria-label"),
      );
    const zoom = (name: string) =>
      click(host.querySelector(`[aria-label="Zoom to ${name}"]`)!);

    // Kwik Trip has no place of its own.
    show(late(), { ride: withStops, checkins: LATE });
    expect(labels()).toEqual(["Zoom to Green Bay"]);
    const there = { 2: { arrivedAt: at("22:53"), departedAt: null } };
    show(statusOf({ latestIdx: 2 }, there), {
      ride: withStops,
      checkins: there,
    });
    expect(labels()).toEqual(["Zoom to Marinette", "Zoom to Shell"]);
    zoom("Shell");
    expect(setView).toHaveBeenLastCalledWith([46.1, -87.1], 17);
    zoom("Marinette");
    expect(setView).toHaveBeenLastCalledWith([46, -87], 16);
  });

  it("keeps the map style picked while it was closed", () => {
    show(late(), { ride: placed, checkins: LATE });
    const style = () =>
      host.querySelector<HTMLSelectElement>(".map-controls-stack select")!;
    expect([...style().options].map((o) => o.value)).not.toContain(
      "googleRoadmap",
    );
    act(() => {
      style().value = "topo";
      style().dispatchEvent(new Event("change", { bubbles: true }));
    });
    click(toggle()!);
    click(toggle()!);
    expect(style().value).toBe("topo");
  });

  it("starts closed on a phone", () => {
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width: 599px"),
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      show(late(), { ride: placed, checkins: LATE });
      expect(map()).toBeNull();
      click(toggle()!);
      expect(map()).not.toBeNull();
    } finally {
      window.matchMedia = wide;
    }
  });

  it("is left out of a finished ride, and of a plan without a route", () => {
    show(late(), {
      ride: { ...placed, finished_at: at("20:00") },
      checkins: LATE,
    });
    expect(toggle()).toBeNull();
    show(late(), { checkins: LATE });
    expect(toggle()).toBeNull();
  });
});
