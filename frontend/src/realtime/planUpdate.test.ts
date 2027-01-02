// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RideChange } from "../api";
import { rideNoteText } from "../components/realtime/rideFormat";
import type { PlanUpdate } from "./planUpdate";
import type { RideCheckpoint, RideDto, RideSnapshot } from "./types";

const server = vi.hoisted(() => ({ ride: null as unknown, plan: 0 }));
const api = vi.hoisted(() => ({
  updateRacePlan: vi.fn(),
  listRides: vi.fn(),
  getRide: vi.fn(),
  putCheckin: vi.fn(),
}));
vi.mock("../api", () => api);

const http = (status: number, detail?: unknown) =>
  Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: { detail } },
  });
const OFFLINE = new Error("Network Error");

const T0 = Date.parse("2026-06-14T12:00:00Z");
const hour = (h: number) => new Date(T0 + h * 3_600_000).toISOString();

/** Checkpoints as [km, planned hour], after a start at `start`. */
function plan(stops: [number, number][], start = 0): RideSnapshot {
  const cps = [[0, start], ...stops].map(
    ([courseDistance, h], i): Partial<RideCheckpoint> => ({
      kind: i === 0 ? "start" : "ride",
      name: i === 0 ? "Start" : `Km ${courseDistance}`,
      courseDistance,
      plannedArrival: i === 0 ? null : hour(h),
      plannedDeparture: i === stops.length ? null : hour(h),
      stop: null,
      intermediateStop: null,
    }),
  );
  return {
    schemaVersion: 1,
    unitSystem: "metric",
    courseTimezone: "America/Chicago",
    checkpoints: cps as RideCheckpoint[],
  };
}
const PLAN = plan([
  [50, 2],
  [100, 4],
  [150, 6],
]);

const theRide = () => server.ride as RideDto;
const makeRide = (over: Partial<RideDto> = {}): RideDto => ({
  id: "r1",
  name: "Mishigami",
  plan_id: "p1",
  revision: 1,
  checkpoint_count: 4,
  logged_count: 0,
  created_at: hour(-1),
  updated_at: hour(-1),
  finished_at: null,
  snapshot: PLAN,
  checkins: [],
  ...over,
});
const loggedAt = (...idxs: number[]) =>
  idxs.map((idx) => ({
    checkpoint_idx: idx,
    arrived_at: idx ? hour(idx * 2) : null,
    departed_at: idx ? null : hour(0),
    updated_at: hour(-1),
  }));

/** A fresh page for each test: the store remembers erased rides. */
let store: typeof import("./rideStore");
let updates: typeof import("./planUpdate");
const save = (over: Partial<PlanUpdate> = {}) =>
  updates.updatePlanWithRide({
    planId: "p1",
    patch: { name: "Mishigami", description: null, payload: {} },
    userId: "u1",
    snapshot: PLAN,
    sameCheckpoints: false,
    routeLoading: false,
    ...over,
  });
/** What the last save asked for. */
const asked = (): RideChange | undefined => {
  const calls = api.updateRacePlan.mock.calls;
  return calls[calls.length - 1][1].ride;
};
const flush = () => vi.advanceTimersByTimeAsync(0);

let release: () => void;
beforeEach(async () => {
  vi.useFakeTimers({ now: T0 });
  localStorage.clear();
  server.ride = makeRide();
  api.listRides.mockReset().mockImplementation(async () => {
    if (!server.ride) return [];
    const { snapshot: _s, checkins, ...rest } = theRide();
    void _s;
    return [{ ...rest, logged_count: checkins.length }];
  });
  api.getRide.mockReset().mockImplementation(async (id: string) => {
    if (theRide()?.id !== id) throw http(404, "Ride not found");
    return theRide();
  });
  api.putCheckin.mockReset().mockRejectedValue(OFFLINE);
  api.updateRacePlan
    .mockReset()
    .mockImplementation(async (id: string, { ride: change }) => {
      if (server.ride && change?.id !== theRide().id)
        throw http(409, { code: "ride_exists" });
      if (change?.action === "erase") server.ride = null;
      if (change?.action === "update") {
        server.ride = {
          ...theRide(),
          snapshot: change.snapshot,
          revision: theRide().revision + 1,
          checkpoint_count: change.snapshot.checkpoints.length,
          updated_at: new Date().toISOString(),
        };
      }
      return { plan: { id, name: "Mishigami" }, ride: server.ride };
    });
  vi.resetModules();
  store = await import("./rideStore");
  updates = await import("./planUpdate");
  release = store.keepRidesSynced("u1");
});
afterEach(() => {
  release();
  vi.useRealTimers();
});

describe("updatePlanWithRide", () => {
  it("finds a ride that this page didn't know of, and brings it along", async () => {
    const next = plan([
      [50, 2],
      [120, 5],
      [150, 7],
    ]);
    const { plan: saved, notes } = await save({ snapshot: next });
    expect(saved.id).toBe("p1");
    expect(notes).toEqual([]);
    expect(api.updateRacePlan).toHaveBeenCalledTimes(2);
    expect(asked()).toEqual({ id: "r1", action: "update", snapshot: next });
    expect(store.rideView("u1", "r1").ride).toMatchObject({ revision: 2 });
  });

  it("leaves the ride alone when the checkpoints didn't change", async () => {
    server.ride = makeRide({
      finished_at: hour(7),
      checkins: loggedAt(0, 1, 2, 3),
    });
    // As calculated here, without the route, the plan isn't quite the ride's.
    await save({
      sameCheckpoints: true,
      routeLoading: true,
      snapshot: plan([
        [50, 3],
        [100, 5],
        [150, 8],
      ]),
    });
    expect(asked()).toEqual({ id: "r1", action: "keep" });
  });

  it("without Realtime it only saves the plan", async () => {
    server.ride = null;
    await save({ userId: null });
    expect(api.updateRacePlan).toHaveBeenCalledWith(
      "p1",
      expect.not.objectContaining({ ride: expect.anything() }),
    );
    expect(api.listRides).not.toHaveBeenCalled();
  });

  it("asks the rider when logged times wouldn't fit, and saves nothing", async () => {
    server.ride = makeRide({ checkins: loggedAt(0, 1) });
    const conflict = save({
      snapshot: plan(
        [
          [50, 3],
          [100, 5],
          [150, 7],
        ],
        1,
      ),
    });
    await expect(conflict).rejects.toMatchObject({
      reason: "start",
      rideId: "r1",
      loggedCount: 2,
    });
    await expect(conflict).rejects.toBeInstanceOf(updates.RideConflictError);
    await expect(
      save({
        snapshot: plan([
          [80, 3],
          [150, 6],
        ]),
      }),
    ).rejects.toMatchObject({ reason: "places" });
    expect(theRide().revision).toBe(1);
  });

  it("counts a time that hasn't been sent yet", async () => {
    await save({ sameCheckpoints: true });
    store.logCheckin("u1", "r1", 2, { arrivedAt: hour(4), departedAt: null });
    await flush();
    await expect(
      save({
        snapshot: plan([
          [50, 2],
          [150, 6],
        ]),
      }),
    ).rejects.toMatchObject({
      reason: "places",
      loggedCount: 1,
    });
  });

  it("counts a time logged on another device meanwhile", async () => {
    await save({ sameCheckpoints: true });
    server.ride = {
      ...makeRide({ checkins: loggedAt(0, 1, 2) }),
      updated_at: hour(1),
    };
    await expect(
      save({
        snapshot: plan([
          [50, 2],
          [150, 6],
        ]),
      }),
    ).rejects.toMatchObject({ reason: "places" });
    // And the one that comes in between the look and the save.
    server.ride = makeRide();
    api.updateRacePlan.mockImplementationOnce(async () => {
      server.ride = makeRide({
        checkins: loggedAt(0, 1, 2),
        updated_at: hour(2),
      });
      throw http(409, { code: "ride_conflict", reason: "places" });
    });
    await expect(
      save({
        snapshot: plan([
          [50, 2],
          [150, 6],
        ]),
      }),
    ).rejects.toMatchObject({ reason: "places" });
  });

  it("erases the ride that the rider agreed to, with every trace of it here", async () => {
    server.ride = makeRide({ checkins: loggedAt(0) });
    await expect(save({ snapshot: plan([[50, 3]], 1) })).rejects.toBeInstanceOf(
      updates.RideConflictError,
    );
    await save({ snapshot: plan([[50, 3]], 1), eraseRideId: "r1" });
    expect(asked()).toEqual({ id: "r1", action: "erase" });
    expect(store.planRideView("u1", "p1").ride).toBeNull();
    expect(
      Object.keys(localStorage).filter((key) => key.includes(":ride:")),
    ).toEqual([]);
  });

  it("doesn't erase another ride than that one", async () => {
    server.ride = makeRide({ id: "r2", checkins: loggedAt(0) });
    await expect(
      save({ snapshot: plan([[50, 3]], 1), eraseRideId: "r1" }),
    ).rejects.toMatchObject({
      rideId: "r2",
    });
  });

  it("goes on without a ride that was deleted elsewhere", async () => {
    await save({ sameCheckpoints: true });
    server.ride = null;
    await save();
    expect(asked()).toBeUndefined();
  });

  it("waits for the route, but only if the ride needs it", async () => {
    await expect(save({ routeLoading: true })).rejects.toBeInstanceOf(
      updates.RouteLoadingError,
    );
    server.ride = null;
    await flush();
    await save({ routeLoading: true });
  });

  it("gives up when the ride keeps changing", async () => {
    api.updateRacePlan.mockRejectedValue(http(409, { code: "ride_exists" }));
    await expect(save()).rejects.toMatchObject({ response: { status: 409 } });
    expect(api.updateRacePlan).toHaveBeenCalledTimes(3);
  });

  it("passes on a failure, and says nothing was saved", async () => {
    api.updateRacePlan.mockRejectedValueOnce(http(413, "Too large."));
    await expect(save()).rejects.toMatchObject({ response: { status: 413 } });
    expect(api.updateRacePlan).toHaveBeenCalledTimes(1);
  });
});

describe("notes after saving", () => {
  const texts = async (over: Partial<PlanUpdate>) =>
    (await save(over)).notes.map((note) =>
      rideNoteText(note, T0 + 7 * 3_600_000),
    );

  it("says that ahead and behind have moved with the plan", async () => {
    server.ride = makeRide({ checkins: loggedAt(0, 1) });
    expect(
      await texts({
        snapshot: plan([
          [50, 3],
          [100, 5],
          [150, 7],
        ]),
      }),
    ).toEqual([expect.stringContaining("measured against the updated plan")]);
  });

  it("says when a phone last sent a time, if a checkpoint ahead is gone", async () => {
    server.ride = makeRide({ checkins: loggedAt(0, 1) });
    expect(
      await texts({
        snapshot: plan([
          [50, 2],
          [150, 6],
        ]),
      }),
    ).toEqual([
      "A checkpoint ahead is gone from the ride too. The last time logged was at Km 50, 5 h ago. A phone with no signal may have newer ones to send.",
    ]);
  });

  it("says that a plan which can't be calculated left the ride as it was", async () => {
    expect(await texts({ snapshot: null })).toEqual([
      expect.stringContaining("its ride wasn't changed"),
    ]);
    expect(asked()).toEqual({ id: "r1", action: "keep" });
  });

  it("says when stops can't be timed any more, and takes them back when they can", async () => {
    const timed = structuredClone(PLAN);
    const via = {
      courseDistance: 70,
      plannedEta: hour(3),
    } as RideCheckpoint["intermediateStop"];
    timed.checkpoints[2].intermediateStop = via;
    const untimed = structuredClone(timed);
    untimed.checkpoints[2].intermediateStop = {
      ...via!,
      courseDistance: null,
      plannedEta: null,
    };
    server.ride = makeRide({ snapshot: timed });
    expect(await texts({ snapshot: untimed })).toEqual([
      expect.stringContaining("1 stop along the way can't be timed"),
    ]);
    // Loading the route is no change to the plan, but it is news for the ride.
    expect(await texts({ snapshot: timed, sameCheckpoints: true })).toEqual([]);
    expect(theRide().snapshot).toEqual(timed);
  });
});
