// @vitest-environment happy-dom
import { act, StrictMode, useEffect, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckinEdit } from "../api";
import type {
  CheckinDto,
  RideDto,
  RideSnapshot,
  RideSummaryDto,
} from "./types";
import type { UseRide } from "./useRide";
import type { UsePlanRide } from "./usePlanRide";

/** A stand-in for the backend: rides by id, and how it answers right now. */
const server = vi.hoisted(() => ({
  rides: new Map<string, unknown>(),
  /** Thrown by every request while set. */
  failure: null as unknown,
  /** When each field was last edited, by "ride:idx:field". */
  edited: new Map<string, number>(),
}));
const api = vi.hoisted(() => ({
  listRides: vi.fn(),
  createRide: vi.fn(),
  getRide: vi.fn(),
  patchRide: vi.fn(),
  deleteRide: vi.fn(),
  putCheckin: vi.fn(),
}));
vi.mock("../api", () => api);

const T0 = Date.parse("2026-06-01T12:00:00Z");
const NOON = "2026-06-01T12:00:00.000Z";
const ONE = "2026-06-01T13:00:00.000Z";
const P = "ultra-cycling-planner-ride-";
const OFFLINE = Object.assign(new Error("Network Error"), {
  code: "ERR_NETWORK",
});
const http = (status: number, detail?: unknown) =>
  Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: { detail } },
  });

const GONE = http(404, "Ride not found");

/** A start, and a checkpoint at each of these distances. */
const snapshotAt = (...km: number[]) =>
  ({
    schemaVersion: 1,
    unitSystem: "metric",
    courseTimezone: "America/Chicago",
    checkpoints: [0, ...km].map((courseDistance, i) => ({
      kind: i === 0 ? "start" : "ride",
      name: i === 0 ? "Start" : `Km ${courseDistance}`,
      courseDistance,
    })),
  }) as unknown as RideSnapshot;
const snapshot = snapshotAt(50, 100, 150);
/** What a request says about a checkpoint of that snapshot. */
const at = (idx: number) => ({
  revision: 1,
  place: { kind: idx ? "ride" : "start", km: idx * 50 },
});

function makeRide(id: string, extra: Partial<RideDto> = {}): RideDto {
  return {
    id,
    name: `Ride ${id}`,
    plan_id: `plan-${id}`,
    revision: 1,
    checkpoint_count: 4,
    logged_count: 0,
    created_at: "2026-05-31T00:00:00.123456+00:00",
    updated_at: "2026-05-31T00:00:00.123456+00:00",
    finished_at: null,
    snapshot,
    checkins: [],
    ...extra,
  };
}

const onServer = (id: string) => server.rides.get(id) as RideDto;
const row = (
  idx: number,
  arrived: string | null,
  departed: string | null = null,
): CheckinDto => ({
  checkpoint_idx: idx,
  arrived_at: arrived,
  departed_at: departed,
  updated_at: "2026-06-01T12:00:00+00:00",
});

function summary(ride: RideDto): RideSummaryDto {
  const { snapshot: _s, checkins, ...rest } = ride;
  void _s;
  return { ...rest, logged_count: checkins.length };
}

function find(id: string): RideDto {
  if (server.failure) throw server.failure;
  const ride = onServer(id);
  if (!ride) throw GONE;
  return ride;
}

const serverNow = () => new Date().toISOString().replace("Z", "000+00:00");

/** What is needed to log a time without a page. */
type Edit = Omit<CheckinEdit, "revision" | "place"> & Partial<CheckinEdit>;

/** A field changes unless it has a later edit, or the number is another place now. */
function saveEdit(id: string, idx: number, edit: Edit): CheckinDto {
  const ride = find(id);
  const { revision = ride.revision, place } = edit;
  const there = ride.snapshot.checkpoints[idx];
  if (
    revision !== ride.revision &&
    !(
      there?.kind === place?.kind &&
      Math.abs(there?.courseDistance - place!.km) <= 1
    )
  ) {
    throw http(409, { code: "ride_changed", revision: ride.revision });
  }
  const before =
    ride.checkins.find((c) => c.checkpoint_idx === idx) ?? row(idx, null);
  const after = { ...before };
  const at = Math.min(Date.parse(edit.at), Date.now());
  for (const field of ["arrived_at", "departed_at"] as const) {
    const value = edit[field];
    const key = `${id}:${idx}:${field}`;
    if (value === undefined || at < (server.edited.get(key) ?? 0)) continue;
    server.edited.set(key, at);
    if (value !== before[field]) after.updated_at = serverNow();
    after[field] = value;
  }
  const rows = [
    ...ride.checkins.filter((c) => c.checkpoint_idx !== idx),
    after,
  ];
  server.rides.set(id, {
    ...ride,
    updated_at:
      after.updated_at > ride.updated_at ? after.updated_at : ride.updated_at,
    checkins: rows.filter((c) => c.arrived_at || c.departed_at),
  });
  return after;
}

/** The plan was saved on another device, and took its ride along. */
function changePlan(id: string, ...km: number[]) {
  const ride = onServer(id);
  server.rides.set(id, {
    ...ride,
    snapshot: snapshotAt(...km),
    checkpoint_count: km.length + 1,
    revision: ride.revision + 1,
    updated_at: serverNow(),
  });
}

function resetServer() {
  server.rides.clear();
  server.failure = null;
  server.edited.clear();
  api.listRides.mockReset().mockImplementation(async () => {
    if (server.failure) throw server.failure;
    return [...server.rides.values()].map((ride) => summary(ride as RideDto));
  });
  api.createRide.mockReset().mockImplementation(async (body) => {
    if (server.failure) throw server.failure;
    const ride = makeRide("new", body);
    server.rides.set("new", ride);
    return ride;
  });
  api.getRide.mockReset().mockImplementation(async (id: string) => find(id));
  api.patchRide.mockReset().mockImplementation(async (id: string, patch) => {
    const ride = find(id);
    const next = {
      ...ride,
      finished_at:
        patch.finished === undefined
          ? ride.finished_at
          : patch.finished
            ? "2026-06-01T12:00:00+00:00"
            : null,
      updated_at: serverNow(),
    };
    server.rides.set(id, next);
    return summary(next);
  });
  api.deleteRide.mockReset().mockImplementation(async (id: string) => {
    find(id);
    server.rides.delete(id);
  });
  api.putCheckin
    .mockReset()
    .mockImplementation(async (id: string, idx: number, edit) =>
      saveEdit(id, idx, edit),
    );
}

/** Settles promises (and no timers). */
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const roots: Root[] = [];

/** A fresh copy of the store and hooks, as after a reload or in another tab. */
async function openPage() {
  vi.resetModules();
  const store = await import("./rideStore");
  const { useRide } = await import("./useRide");
  const { usePlanRide } = await import("./usePlanRide");

  /** Every ride, as My Plans and the hook below get to see them. */
  function useRideList(userId: string | null) {
    useSyncExternalStore(store.subscribe, store.storeVersion);
    useEffect(
      () => (userId ? store.watchRideList(userId) : undefined),
      [userId],
    );
    return {
      ...store.rideListView(userId ?? ""),
      refresh: () => void store.refreshRides(userId!),
      startRide: (planId: string) => store.startRide(userId!, planId, snapshot),
      setFinished: (id: string, done: boolean) =>
        store.setRideFinished(userId!, id, done),
      deleteRide: (id: string) => store.removeRide(userId!, id),
    };
  }

  function mount<T>(
    useHook: (...args: (string | null)[]) => T,
    strict = false,
  ) {
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    const seen = { current: undefined as T };
    function Probe({ args }: { args: (string | null)[] }) {
      seen.current = useHook(...args);
      return null;
    }
    return {
      get now() {
        return seen.current;
      },
      async show(...args: (string | null)[]) {
        await act(async () => {
          root.render(
            strict ? (
              <StrictMode>
                <Probe args={args} />
              </StrictMode>
            ) : (
              <Probe args={args} />
            ),
          );
        });
        await settle();
      },
      close() {
        act(() => root.unmount());
        roots.splice(roots.indexOf(root), 1);
      },
    };
  }

  return {
    store,
    async ride(userId: string | null, rideId: string | null, strict = false) {
      const hook = mount<UseRide>((u, r) => useRide(u, r), strict);
      await hook.show(userId, rideId);
      return hook;
    },
    async rides(userId: string | null, strict = false) {
      const hook = mount((u) => useRideList(u), strict);
      await hook.show(userId);
      return hook;
    },
    async plan(userId: string | null, planId: string | null) {
      const hook = mount<UsePlanRide>((u, p) => usePlanRide(u, p));
      await hook.show(userId, planId);
      return hook;
    },
  };
}

function closeAll() {
  for (const root of roots.splice(0)) act(() => root.unmount());
}

/** Everything stored for a user, so not the device's own counters. */
const userKeys = () => Object.keys(localStorage).filter((k) => k.includes(":"));
const unsentKeys = () =>
  Object.keys(localStorage).filter((k) => k.includes(":unsent:"));

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.useFakeTimers({ now: T0 });
  localStorage.clear();
  resetServer();
  server.rides.set("r1", makeRide("r1"));
  server.rides.set("r2", makeRide("r2"));
});

afterEach(() => {
  closeAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
});

describe("logging", () => {
  it("is in localStorage before any request, then is sent and leaves the outbox", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    let storedAtSend: string[] = [];
    api.putCheckin.mockImplementationOnce(async (_id, idx, t) => {
      storedAtSend = unsentKeys();
      return row(idx, t.arrived_at, t.departed_at);
    });
    act(() => {
      ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null });
      expect(unsentKeys()).toEqual([`${P}u1:unsent:r1:1:arrivedAt`]);
    });
    expect(ride.now.checkins[1]).toEqual({ arrivedAt: NOON, departedAt: null });
    expect(ride.now.sync).toEqual({ kind: "sending", count: 1 });
    await settle();
    expect(storedAtSend).toEqual([`${P}u1:unsent:r1:1:arrivedAt`]);
    expect(api.putCheckin).toHaveBeenCalledWith(
      "r1",
      1,
      { at: NOON, ...at(1), arrived_at: NOON },
      { userId: "u1" },
    );
    expect(ride.now.sync).toEqual({ kind: "synced" });
    expect(ride.now.checkins[1]).toEqual({ arrivedAt: NOON, departedAt: null });
    expect(unsentKeys()).toEqual([]);
  });

  it("clears a checkpoint, also when both times are null", async () => {
    server.rides.set(
      "r1",
      makeRide("r1", { checkins: [row(1, NOON), row(2, ONE)] }),
    );
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    act(() => ride.now.clearCheckin(1));
    act(() => ride.now.setCheckin(2, { arrivedAt: null, departedAt: null }));
    expect(ride.now.checkins).toEqual({});
    await settle();
    expect(
      api.putCheckin.mock.calls.map((c) => [c[1], c[2].arrived_at]),
    ).toEqual([
      [1, null],
      [2, null],
    ]);
    expect(api.putCheckin.mock.calls[0][2]).not.toHaveProperty("departed_at");
    expect(ride.now.checkins).toEqual({});
    expect(onServer("r1").checkins).toEqual([]);
  });

  it("sends one request at a time", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    let running = 0;
    let most = 0;
    api.putCheckin.mockImplementation(async (_id, idx, t) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 100));
      running--;
      return row(idx, t.arrived_at, t.departed_at);
    });
    act(() => {
      for (const idx of [1, 2, 3])
        ride.now.setCheckin(idx, { arrivedAt: NOON, departedAt: null });
    });
    await wait(1000);
    expect(most).toBe(1);
    expect(api.putCheckin.mock.calls.map((c) => c[1])).toEqual([1, 2, 3]);
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("sends again an edit made while the first version was on its way", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    let answer = () => {};
    api.putCheckin.mockImplementationOnce(
      (_id, idx, t) =>
        new Promise((resolve) => {
          answer = () => resolve(row(idx, t.arrived_at, t.departed_at));
        }),
    );
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    act(() => ride.now.setCheckin(1, { arrivedAt: ONE, departedAt: null }));
    await act(async () => answer());
    await settle();
    expect(api.putCheckin.mock.calls.map((c) => c[2].arrived_at)).toEqual([
      NOON,
      ONE,
    ]);
    expect(onServer("r1").checkins[0].arrived_at).toBe(ONE);
    expect(ride.now.checkins[1].arrivedAt).toBe(ONE);
    expect(unsentKeys()).toEqual([]);
  });

  it("does not lose a time to an older copy of the ride that arrives late", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    let answer = () => {};
    api.getRide.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(makeRide("r1"));
        }),
    );
    act(() => ride.now.retry());
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    await act(async () => answer());
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
  });

  it("keeps a time when a 200 comes from something other than the server", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.putCheckin.mockResolvedValueOnce("<html>Sign in to the Wi-Fi</html>");
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });
  });
});

describe("fields and edit times", () => {
  it("queues only the field that changed, so another device's half stays", async () => {
    const page = await openPage();
    server.rides.set(
      "r1",
      makeRide("r1", {
        checkins: [row(1, NOON.replace(".000Z", ".000000+00:00"))],
      }),
    );
    const ride = await page.ride("u1", "r1");
    // Meanwhile the arrival is corrected elsewhere.
    await wait(1000);
    saveEdit("r1", 1, {
      at: new Date().toISOString(),
      arrived_at: "2026-06-01T11:58:00.000Z",
    });
    await wait(1000);
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: ONE }));
    await settle();
    expect(api.putCheckin.mock.calls.map((c) => c[2])).toEqual([
      { at: "2026-06-01T12:00:02.000Z", ...at(1), departed_at: ONE },
    ]);
    // The answer brings the other device's value along.
    expect(ride.now.checkins[1]).toEqual({
      arrivedAt: "2026-06-01T11:58:00.000Z",
      departedAt: ONE,
    });
  });

  it("sends nothing when nothing changed", async () => {
    server.rides.set("r1", makeRide("r1", { checkins: [row(1, NOON)] }));
    const ride = await (await openPage()).ride("u1", "r1");
    act(() => {
      ride.now.setCheckin(1, {
        arrivedAt: "2026-06-01T12:00:00+00:00",
        departedAt: null,
      });
      ride.now.clearCheckin(2);
    });
    await settle();
    expect(api.putCheckin).not.toHaveBeenCalled();
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("keeps a later edit from another device, but not over one waiting here", async () => {
    const ride = await (await openPage()).ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await wait(1000);
    server.failure = null;
    const later = "2026-06-01T12:30:00.000Z";
    saveEdit("r1", 1, { at: new Date().toISOString(), arrived_at: later });
    let answer = () => {};
    api.putCheckin.mockImplementationOnce(async (id, idx, edit) => {
      const saved = saveEdit(id, idx, edit);
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return saved;
    });
    await wait(2_000);
    act(() => ride.now.setCheckin(1, { arrivedAt: ONE, departedAt: null }));
    api.putCheckin.mockRejectedValueOnce(http(503));
    await act(async () => answer());
    await settle();
    expect(ride.now.checkins[1].arrivedAt).toBe(ONE);
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });
    await wait(3_000);
    expect(onServer("r1").checkins[0].arrived_at).toBe(ONE);

    // And an old edit loses.
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await wait(1000);
    server.failure = null;
    saveEdit("r1", 1, { at: new Date().toISOString(), arrived_at: later });
    await wait(2_000);
    expect(ride.now.checkins[1].arrivedAt).toBe(later);
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("doesn't let a slow answer replace a newer row that a load brought in", async () => {
    const ride = await (await openPage()).ride("u1", "r1");
    let answer = () => {};
    api.putCheckin.mockImplementationOnce(async (id, idx, edit) => {
      const saved = saveEdit(id, idx, edit);
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return saved;
    });
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await wait(1000);
    // Another device changes it, and a load gets here before the answer does.
    saveEdit("r1", 1, { at: new Date().toISOString(), arrived_at: ONE });
    act(() => ride.now.retry());
    await settle();
    await act(async () => answer());
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
    expect(ride.now.checkins[1].arrivedAt).toBe(ONE);
  });

  it("gives every edit a later time, even if the clock goes back", async () => {
    const first = await openPage();
    const ride = await first.ride("u1", "r1");
    const log = (value: string) =>
      act(() => ride.now.setCheckin(1, { arrivedAt: value, departedAt: null }));
    log(NOON);
    log(ONE);
    await settle();
    vi.setSystemTime(T0 - 3_600_000);
    log("2026-06-01T13:30:00.000Z");
    await settle();
    closeAll();
    const again = await (await openPage()).ride("u1", "r1");
    act(() => again.now.clearCheckin(1));
    await settle();
    expect(
      api.putCheckin.mock.calls.map((c) => Date.parse(c[2].at) - T0),
    ).toEqual([0, 1, 2, 3]);
  });

  it("doesn't bring a cleared time back from an older copy of the ride", async () => {
    server.rides.set("r1", makeRide("r1", { checkins: [row(1, NOON)] }));
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    await wait(1000);
    const old = onServer("r1");
    let answer = () => {};
    api.getRide.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(old);
        }),
    );
    act(() => ride.now.retry());
    act(() => ride.now.clearCheckin(1));
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
    await act(async () => answer());
    await settle();
    expect(ride.now.checkins).toEqual({});
    // But a clear on another device does get here.
    act(() => ride.now.setCheckin(2, { arrivedAt: NOON, departedAt: null }));
    await wait(1000);
    saveEdit("r1", 2, { at: new Date().toISOString(), arrived_at: null });
    act(() => ride.now.retry());
    await settle();
    expect(ride.now.checkins).toEqual({});
  });

  it("sends while a slow load of the same ride is under way", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.getRide.mockImplementationOnce(() => new Promise(() => {}));
    act(() => ride.now.retry());
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(onServer("r1").checkins).toHaveLength(1);
    expect(ride.now.sync.kind).toBe("synced");
  });
});

describe("failed sends", () => {
  const auth = Object.assign(new Error("No session"), {
    name: "RideAuthError",
  });
  const timeout = Object.assign(new Error("timeout"), { code: "ECONNABORTED" });

  it.each([
    ["network error", OFFLINE],
    ["timeout", timeout],
    ["no token", auth],
    ["401", http(401)],
    ["408", http(408)],
    ["429", http(429)],
    ["500", http(500)],
    ["503", http(503)],
  ])("stays queued as pending after: %s", async (_name, failure) => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = failure;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    expect(unsentKeys()).toHaveLength(1);
    server.failure = null;
    await wait(3_000);
    expect(ride.now.sync).toEqual({ kind: "synced" });
  });

  it("backs off while the page stays open", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    const counts = [];
    for (const ms of [3_000, 10_000, 30_000, 60_000, 120_000, 120_000]) {
      await wait(ms - 1);
      counts.push(api.putCheckin.mock.calls.length);
      await wait(1);
    }
    expect(counts).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it.each([
    ["online", () => window.dispatchEvent(new Event("online"))],
    ["visible", () => document.dispatchEvent(new Event("visibilitychange"))],
  ])("retries at once on becoming %s", async (_name, fire) => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    server.failure = null;
    act(() => void fire());
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("does not retry on being hidden", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(api.putCheckin).toHaveBeenCalledTimes(1);
  });

  it("retries on the next log and on mount", async () => {
    const page = await openPage();
    let ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    act(() => ride.now.setCheckin(2, { arrivedAt: ONE, departedAt: null }));
    await settle();
    expect(ride.now.sync).toEqual({ kind: "pending", count: 2 });
    expect(api.putCheckin).toHaveBeenCalledTimes(2);
    ride.close();
    await wait(600_000);
    expect(api.putCheckin).toHaveBeenCalledTimes(2);
    server.failure = null;
    ride = await page.ride("u1", "r1");
    expect(ride.now.sync.kind).toBe("synced");
    expect(onServer("r1").checkins).toHaveLength(2);
  });

  it("shows a refusal in plain text and waits for retry()", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.putCheckin.mockRejectedValueOnce(
      http(422, "The start has only a departure time."),
    );
    act(() => ride.now.setCheckin(0, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync).toEqual({
      kind: "error",
      count: 1,
      message:
        "The server didn't accept a logged time: The start has only a departure time.",
    });
    await act(async () => void window.dispatchEvent(new Event("online")));
    await wait(600_000);
    expect(api.putCheckin).toHaveBeenCalledTimes(1);
    expect(ride.now.checkins[0].arrivedAt).toBe(NOON);
    act(() => ride.now.retry());
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("reads FastAPI's list of problems, and a new edit replaces the refused one", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.putCheckin.mockRejectedValueOnce(
      http(422, [
        { loc: ["body", "arrived_at"], msg: "Input should have timezone info" },
        {
          loc: ["body", "departed_at"],
          msg: "Value error, Time is out of range",
        },
      ]),
    );
    act(() => ride.now.setCheckin(1, { arrivedAt: "x", departedAt: "y" }));
    await settle();
    expect(ride.now.sync).toMatchObject({
      count: 2,
      message:
        "The server didn't accept a logged time: Input should have timezone info; Time is out of range",
    });
    // Another checkpoint still gets through.
    act(() => ride.now.setCheckin(2, { arrivedAt: ONE, departedAt: null }));
    await settle();
    expect(ride.now.sync).toMatchObject({ kind: "error", count: 2 });
    expect(onServer("r1").checkins.map((c) => c.checkpoint_idx)).toEqual([2]);
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("tries the other checkpoints when one keeps failing, then waits", async () => {
    const ride = await (await openPage()).ride("u1", "r1");
    api.putCheckin.mockImplementation(async (id, idx, edit) => {
      if (idx === 1) throw http(500);
      return saveEdit(id, idx, edit);
    });
    act(() => {
      for (const idx of [1, 2, 3])
        ride.now.setCheckin(idx, { arrivedAt: NOON, departedAt: null });
    });
    await settle();
    expect(api.putCheckin.mock.calls.map((c) => c[1])).toEqual([1, 2, 3]);
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });
    await wait(2_999);
    expect(api.putCheckin).toHaveBeenCalledTimes(3);
    await wait(1);
    expect(api.putCheckin).toHaveBeenCalledTimes(4);
  });

  it("tries a refused time once more after a page reload, and after a load", async () => {
    let ride = await (await openPage()).ride("u1", "r1");
    api.putCheckin
      .mockRejectedValueOnce(http(422, "No."))
      .mockRejectedValueOnce(http(422, "No."));
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync.kind).toBe("error");
    closeAll();
    server.failure = OFFLINE;
    ride = await (await openPage()).ride("u1", "r1");
    expect(api.putCheckin).toHaveBeenCalledTimes(2);
    expect(ride.now.sync.kind).toBe("error");
    server.failure = null;
    await wait(3_000);
    expect(api.putCheckin).toHaveBeenCalledTimes(3);
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("tries a 403 again once access is confirmed", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = http(
      403,
      "Realtime view access is not enabled for your account.",
    );
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await wait(600_000);
    expect(api.putCheckin).toHaveBeenCalledTimes(1);
    expect(ride.now.sync).toMatchObject({
      message: expect.stringContaining("isn't turned on"),
    });
    server.failure = null;
    act(() => page.store.wakeRides("u1"));
    await settle();
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("doesn't take just any 404 for a deleted ride", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = http(404, "Not Found");
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });
    await expect(page.store.removeRide("u1", "r1")).rejects.toThrow(
      "isn't responding properly",
    );
    expect(page.store.unsentCount("u1")).toBe(1);
  });

  it("retries a bad time apart from a good one logged later", async () => {
    const ride = await (await openPage()).ride("u1", "r1");
    api.putCheckin.mockImplementation(async (id, idx, edit) => {
      if (edit.arrived_at) throw http(422, "No.");
      return saveEdit(id, idx, edit);
    });
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    await wait(1);
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: ONE }));
    await settle();
    expect(onServer("r1").checkins[0].departed_at).toBe(ONE);
    expect(ride.now.sync).toMatchObject({ kind: "error", count: 1 });
  });

  it("says when the ride is gone, and keeps the local copy", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => {
      ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null });
      ride.now.setCheckin(2, { arrivedAt: ONE, departedAt: null });
    });
    await settle();
    server.failure = null;
    server.rides.delete("r1");
    api.putCheckin.mockClear();
    await wait(3_000);
    expect(api.putCheckin).toHaveBeenCalledTimes(1);
    expect(ride.now.sync).toMatchObject({ kind: "error", count: 2 });
    expect(ride.now.sync).toMatchObject({
      message: expect.stringContaining("no longer on the server"),
    });
    act(() => ride.now.retry());
    await settle();
    expect(ride.now.error).toContain("no longer on the server");
    expect(ride.now.ride?.id).toBe("r1");
    expect(Object.keys(ride.now.checkins)).toEqual(["1", "2"]);
    expect(page.store.unsentCount("u1")).toBe(2);
    // Still reachable from the list, because of the unsent times.
    const list = await page.rides("u1");
    expect(list.now.rides?.map((r) => r.id).sort()).toEqual(["r1", "r2"]);
    await act(async () => list.now.deleteRide("r1"));
    expect(page.store.unsentCount("u1")).toBe(0);
  });
});

describe("loading", () => {
  it("shows the local copy after a reload, unsent times over the server's", async () => {
    server.rides.set("r1", makeRide("r1", { checkins: [row(2, ONE)] }));
    const first = await openPage();
    const before = await first.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => {
      before.now.setCheckin(1, { arrivedAt: NOON, departedAt: null });
      before.now.clearCheckin(2);
    });
    await settle();
    closeAll();

    // Offline reload.
    const second = await openPage();
    const offline = await second.ride("u1", "r1");
    expect(offline.now.ride?.name).toBe("Ride r1");
    expect(offline.now.checkins[1].arrivedAt).toBe(NOON);
    expect(offline.now).toMatchObject({ loading: false, error: null });
    expect(offline.now.sync).toEqual({ kind: "pending", count: 2 });
    closeAll();

    // Another device logged other times meanwhile, and sends still fail.
    server.failure = null;
    server.rides.set(
      "r1",
      makeRide("r1", { checkins: [row(1, ONE), row(2, ONE), row(3, ONE)] }),
    );
    api.putCheckin.mockRejectedValueOnce(http(503));
    const third = await openPage();
    const online = await third.ride("u1", "r1");
    expect(online.now.checkins).toEqual({
      1: { arrivedAt: NOON, departedAt: null },
      3: { arrivedAt: ONE, departedAt: null },
    });
    await wait(3_000);
    expect(online.now.sync.kind).toBe("synced");
    expect(
      onServer("r1")
        .checkins.map((c) => c.checkpoint_idx)
        .sort(),
    ).toEqual([1, 3]);
  });

  it("reports a failed first load and gets it on retry", async () => {
    const page = await openPage();
    server.failure = OFFLINE;
    const ride = await page.ride("u1", "r1");
    expect(ride.now).toMatchObject({
      ride: null,
      loading: false,
      error: "Couldn't load this ride. Check your connection and try again.",
    });
    server.failure = null;
    act(() => ride.now.retry());
    expect(ride.now.loading).toBe(true);
    await settle();
    expect(ride.now).toMatchObject({ loading: false, error: null });
    expect(ride.now.ride?.id).toBe("r1");
  });

  it("does not show an answer that arrives after the ride or user changed", async () => {
    server.rides.set("r1", makeRide("r1", { checkins: [row(1, NOON)] }));
    const page = await openPage();
    let answer = () => {};
    api.getRide.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(onServer("r1"));
        }),
    );
    const ride = await page.ride("u1", "r1");
    await ride.show("u1", "r2");
    await act(async () => answer());
    await settle();
    expect(ride.now.ride?.id).toBe("r2");
    expect(ride.now.checkins).toEqual({});

    await ride.show("u2", null);
    expect(ride.now).toMatchObject({
      ride: null,
      checkins: {},
      loading: false,
      error: null,
    });
  });

  it("does not store a ride that arrives after sign-out", async () => {
    const page = await openPage();
    let answer = () => {};
    api.getRide.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(makeRide("r1"));
        }),
    );
    const ride = await page.ride("u1", "r1");
    act(() => page.store.forgetRides("u1"));
    await ride.show(null, null);
    await act(async () => answer());
    await settle();
    expect(userKeys()).toEqual([]);
  });

  it("does not fetch the ride again while the sign-out is under way", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    act(() => page.store.forgetRides("u1"));
    await wait(60_000);
    await act(async () => void window.dispatchEvent(new Event("online")));
    await settle();
    expect(userKeys()).toEqual([]);
    // Another view doesn't start it again; a session does.
    await ride.show(null, null);
    await ride.show("u1", "r1");
    expect(userKeys()).toEqual([]);
    act(() => page.store.wakeRides("u1"));
    await settle();
    expect(ride.now.ride?.id).toBe("r1");
  });

  it("does not write a ride back when another tab signed out", async () => {
    const a = await openPage();
    const b = await openPage();
    let answer = () => {};
    api.getRide.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(makeRide("r1"));
        }),
    );
    const ride = await b.ride("u1", "r1");
    act(() => a.store.forgetRides("u1"));
    await act(async () => answer());
    const key = `${P}forgotten`;
    act(
      () =>
        void window.dispatchEvent(
          new StorageEvent("storage", {
            key,
            newValue: localStorage.getItem(key),
          }),
        ),
    );
    await settle();
    await wait(60_000);
    act(() => void window.dispatchEvent(new Event("online")));
    await settle();
    expect(userKeys()).toEqual([]);
    expect(ride.now.ride).toBeNull();
  });

  it("keeps unsent times, but no rides, after an involuntary sign-out", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    act(() => page.store.forgetRides("u1", { keepUnsent: true }));
    expect(userKeys()).toEqual([`${P}u1:unsent:r1:1:arrivedAt`]);
    server.failure = null;
    await wait(300_000);
    expect(onServer("r1").checkins).toEqual([]);
    act(() => page.store.wakeRides("u1"));
    await settle();
    expect(ride.now.ride?.id).toBe("r1");
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    expect(ride.now.sync.kind).toBe("synced");
    expect(onServer("r1").checkins).toHaveLength(1);
  });

  it("never shows or sends one user's rides as another", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    api.putCheckin.mockClear();
    api.listRides.mockRejectedValue(OFFLINE);
    api.getRide.mockRejectedValue(http(404));
    server.failure = null;
    await ride.show("u2", "r1");
    await act(async () => void window.dispatchEvent(new Event("online")));
    await wait(300_000);
    expect(ride.now.ride).toBeNull();
    expect(ride.now.checkins).toEqual({});
    expect(api.putCheckin).not.toHaveBeenCalled();
    expect((await page.rides("u2")).now.rides).toBeNull();
    expect(page.store.unsentCount("u1")).toBe(1);
    expect(page.store.unsentCount("u2")).toBe(0);
  });
});

describe("two tabs and remounts", () => {
  it("StrictMode loads once and sends an entry once", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1", true);
    expect(api.getRide).toHaveBeenCalledTimes(1);
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(api.putCheckin).toHaveBeenCalledTimes(1);
    expect(ride.now.sync.kind).toBe("synced");
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    const list = await page.rides("u1", true);
    expect(api.listRides).toHaveBeenCalledTimes(1);
    expect(list.now.rides).toHaveLength(2);
  });

  it("shows the other tab's entry on a storage event, and keeps both tabs' entries", async () => {
    const a = await openPage();
    const rideA = await a.ride("u1", "r1");
    const b = await openPage();
    const rideB = await b.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => rideA.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    act(() => rideB.now.setCheckin(2, { arrivedAt: ONE, departedAt: null }));
    await settle();
    const key = `${P}u1:unsent:r1:2:arrivedAt`;
    act(
      () =>
        void window.dispatchEvent(
          new StorageEvent("storage", {
            key,
            newValue: localStorage.getItem(key),
          }),
        ),
    );
    expect(Object.keys(rideA.now.checkins)).toEqual(["1", "2"]);
    expect(rideA.now.sync).toMatchObject({ count: 2 });
    server.failure = null;
    await wait(20_000);
    expect(onServer("r1").checkins).toHaveLength(2);
    expect(unsentKeys()).toEqual([]);
  });

  it("follows up an entry whose tab closed before sending it", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    const key = `${P}u1:unsent:r1:1:arrivedAt`;
    const newValue = JSON.stringify({
      at: T0,
      value: NOON,
      planId: "plan-r1",
      ...at(1),
    });
    localStorage.setItem(key, newValue);
    act(
      () =>
        void window.dispatchEvent(
          new StorageEvent("storage", { key, newValue }),
        ),
    );
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    expect(api.putCheckin).not.toHaveBeenCalled();
    await wait(3_000);
    expect(onServer("r1").checkins).toHaveLength(1);
  });

  it("does not remove an edit the other tab made mid-request", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.putCheckin.mockImplementationOnce(async (_id, idx, t) => {
      localStorage.setItem(
        `${P}u1:unsent:r1:1:arrivedAt`,
        JSON.stringify({ at: T0 + 1, value: ONE, planId: "plan-r1", ...at(1) }),
      );
      return row(idx, t.arrived_at, t.departed_at);
    });
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(onServer("r1").checkins[0].arrived_at).toBe(ONE);
    expect(ride.now.checkins[1].arrivedAt).toBe(ONE);
  });
});

describe("storage trouble", () => {
  it("carries on in memory when storage is off", async () => {
    vi.stubGlobal(
      "localStorage",
      new Proxy(
        {},
        {
          get() {
            throw new Error("SecurityError");
          },
        },
      ),
    );
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    expect(ride.now.ride?.id).toBe("r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    expect(ride.now.sync).toEqual({
      kind: "pending",
      count: 1,
      memoryOnly: true,
    });
    server.failure = null;
    await wait(3_000);
    expect(ride.now.sync).toEqual({ kind: "synced" });
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    vi.unstubAllGlobals();
  });

  it("makes room for a logged time, and stores held ones when it can", async () => {
    const page = await openPage();
    server.rides.set(
      "done",
      makeRide("done", { finished_at: "2026-06-01T00:00:00+00:00" }),
    );
    (await page.ride("u1", "done")).close();
    const ride = await page.ride("u1", "r1");
    const doneKey = `${P}u1:ride:done`;
    expect(localStorage.getItem(doneKey)).not.toBeNull();
    server.failure = OFFLINE;

    const real = localStorage;
    let full = true;
    vi.stubGlobal("localStorage", {
      get length() {
        return real.length;
      },
      key: (i: number) => real.key(i),
      getItem: (k: string) => real.getItem(k),
      removeItem: (k: string) => real.removeItem(k),
      setItem(k: string, v: string) {
        if (full) throw new DOMException("full", "QuotaExceededError");
        real.setItem(k, v);
      },
    });
    const stored = () =>
      Object.keys(real).filter((k) => k.includes(":unsent:"));
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(real.getItem(doneKey)).toBeNull();
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
    expect(stored()).toEqual([]);
    expect(page.store.unsentCount("u1")).toBe(1);
    expect(ride.now.sync).toEqual({
      kind: "pending",
      count: 1,
      memoryOnly: true,
    });
    full = false;
    await wait(3_000);
    expect(stored()).toHaveLength(1);
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });

    // An edit in another tab, later than one held here, is not overwritten.
    full = true;
    act(() => ride.now.setCheckin(1, { arrivedAt: ONE, departedAt: null }));
    await settle();
    expect(ride.now.sync).toMatchObject({ memoryOnly: true });
    const key = `${P}u1:unsent:r1:1:arrivedAt`;
    const theirs = JSON.stringify({
      at: Date.now() + 5,
      value: "2026-06-01T14:00:00.000Z",
      planId: "plan-r1",
      ...at(1),
    });
    real.setItem(key, theirs);
    full = false;
    await wait(10_000);
    expect(real.getItem(key)).toBe(theirs);
    expect(ride.now.checkins[1].arrivedAt).toBe("2026-06-01T14:00:00.000Z");
    expect(ride.now.sync).toEqual({ kind: "pending", count: 1 });
    vi.unstubAllGlobals();
  });

  it("ignores damaged data", async () => {
    localStorage.setItem(`${P}u1:ride:r1`, "{oops");
    localStorage.setItem(
      `${P}u1:ride:r2`,
      JSON.stringify({ ride: { id: "r2" }, savedAt: 1 }),
    );
    localStorage.setItem(`${P}u1:unsent:r1:1:arrivedAt`, "null");
    server.failure = OFFLINE;
    const page = await openPage();
    expect((await page.rides("u1")).now.rides).toBeNull();
    expect((await page.ride("u1", "r1")).now.ride).toBeNull();
  });

  it("skips a damaged check-in", async () => {
    const ride = {
      ...makeRide("r1"),
      checkins: [null, row(1, NOON), { arrived_at: NOON }],
    };
    localStorage.setItem(`${P}u1:ride:r1`, JSON.stringify({ at: 1, ride }));
    server.failure = OFFLINE;
    const page = await openPage();
    expect(Object.keys((await page.ride("u1", "r1")).now.checkins)).toEqual([
      "1",
    ]);
    expect((await page.rides("u1")).now.rides).toMatchObject([
      { logged_count: 1 },
    ]);
  });
});

describe("ride list", () => {
  it("lists unfinished rides first, newest first", async () => {
    server.rides.clear();
    server.rides.set(
      "old",
      makeRide("old", { created_at: "2026-01-01T00:00:00+00:00" }),
    );
    server.rides.set(
      "done",
      makeRide("done", {
        finished_at: NOON,
        created_at: "2026-05-01T00:00:00+00:00",
      }),
    );
    server.rides.set(
      "new",
      makeRide("new", { created_at: "2026-03-01T00:00:00+00:00" }),
    );
    const list = await (await openPage()).rides("u1");
    expect(list.now.rides?.map((r) => r.id)).toEqual(["new", "old", "done"]);
    expect(list.now).toMatchObject({ loading: false, error: null });
  });

  it("falls back to local rides, with unsent times counted", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    const list = await page.rides("u1");
    expect(list.now.rides).toMatchObject([{ id: "r1", logged_count: 1 }]);
    expect(list.now.rides?.[0]).not.toHaveProperty("snapshot");
    expect(list.now.error).toBe(
      "Can't reach the server. Showing the rides saved on this device.",
    );
    server.failure = null;
    act(() => list.now.refresh());
    await settle();
    expect(list.now.error).toBeNull();
    expect(list.now.rides).toHaveLength(2);
  });

  it("starts a ride, stores it, and opens it offline", async () => {
    const page = await openPage();
    const list = await page.rides("u1");
    await act(async () => list.now.startRide("p1"));
    expect(api.createRide).toHaveBeenCalledWith(
      { plan_id: "p1", snapshot },
      { userId: "u1" },
    );
    expect(list.now.rides?.map((r) => r.id)).toContain("new");
    server.failure = OFFLINE;
    expect((await page.ride("u1", "new")).now.ride?.plan_id).toBe("p1");
  });

  it("keeps a ride started while the list was on its way", async () => {
    const page = await openPage();
    let answer = () => {};
    api.listRides.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve([]);
        }),
    );
    const list = await page.rides("u1");
    await act(async () => list.now.startRide("p1"));
    await act(async () => answer());
    await settle();
    expect(list.now.rides?.map((r) => r.id)).toEqual(["new"]);
  });

  it("counts a time saved while the list was on its way", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    await wait(1000);
    const old = [summary(onServer("r1"))];
    let answer = () => {};
    api.listRides.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(old);
        }),
    );
    const list = await page.rides("u1");
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    await act(async () => answer());
    await settle();
    expect(list.now.rides).toMatchObject([{ id: "r1", logged_count: 1 }]);
    // A newer list has the last word.
    await wait(1000);
    saveEdit("r1", 2, { at: new Date().toISOString(), arrived_at: NOON });
    act(() => list.now.refresh());
    await settle();
    expect(list.now.rides?.find((r) => r.id === "r1")?.logged_count).toBe(2);
  });

  it("looks whether finishing worked when the server gives no answer", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    const finish = async () => {
      let message = "";
      await act(async () => {
        await ride.now.setFinished(true).catch((e: Error) => {
          message = e.message;
        });
      });
      return message;
    };
    await wait(1000);
    api.patchRide.mockRejectedValueOnce(OFFLINE);
    expect(await finish()).toBe(
      "Couldn't finish the ride. The server didn't answer in time. Try again.",
    );
    server.failure = OFFLINE;
    expect(await finish()).toBe(
      "The server didn't answer, so this may have gone through anyway. Check the ride again when you have a connection.",
    );
    server.failure = null;
    api.patchRide.mockImplementationOnce(async (id: string) => {
      server.rides.set(id, {
        ...onServer(id),
        finished_at: NOON,
        updated_at: serverNow(),
      });
      throw OFFLINE;
    });
    expect(await finish()).toBe("");
    expect(ride.now.ride?.finished_at).toBe(NOON);
  });

  it("does not take a doubtful answer for a deletion", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.deleteRide.mockRejectedValueOnce(
      new Error("Unexpected answer to a delete."),
    );
    await expect(page.store.removeRide("u1", "r1")).rejects.toThrow(
      "Couldn't delete the ride",
    );
    expect(ride.now.ride?.id).toBe("r1");
  });

  it("finishes, reopens and deletes", async () => {
    const page = await openPage();
    const list = await page.rides("u1");
    const ride = await page.ride("u1", "r1");
    await act(async () => ride.now.setFinished(true));
    expect(ride.now.ride?.finished_at).not.toBeNull();
    expect(ride.now.ride?.snapshot).toEqual(snapshot);
    expect(list.now.rides?.map((r) => r.id)).toEqual(["r2", "r1"]);
    await act(async () => list.now.setFinished("r1", false));
    expect(ride.now.ride?.finished_at).toBeNull();
    await act(async () => list.now.deleteRide("r1"));
    expect(list.now.rides?.map((r) => r.id)).toEqual(["r2"]);
    expect(ride.now.ride).toBeNull();
    expect(Object.keys(localStorage).filter((k) => k.includes("r1"))).toEqual(
      [],
    );
  });

  it("rejects with a clear message without a connection, and changes nothing", async () => {
    const page = await openPage();
    const list = await page.rides("u1");
    server.failure = OFFLINE;
    const run = async (work: () => Promise<unknown>) => {
      let message = "";
      await act(async () => {
        await work().catch((e: Error) => {
          message = e.message;
        });
      });
      return message;
    };
    const again = "Check your connection and try again.";
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await run(() => list.now.setFinished("r1", true))).toBe(
      `Couldn't finish the ride. ${again}`,
    );
    expect(await run(() => list.now.deleteRide("r1"))).toBe(
      `Couldn't delete the ride. ${again}`,
    );
    expect(api.patchRide).not.toHaveBeenCalled();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    server.failure = http(413, "Ride is too large to save (limit 1 MB).");
    expect(await run(() => list.now.startRide("p1"))).toBe(
      "Couldn't start the ride: Ride is too large to save (limit 1 MB).",
    );
    expect(list.now.rides).toHaveLength(2);
  });
});

describe("starting a ride that fails", () => {
  async function tryToStart(list: {
    now: { startRide(planId: string): Promise<void> };
  }) {
    let message = "";
    await act(async () => {
      await list.now.startRide("p1").catch((e: Error) => {
        message = e.message;
      });
    });
    await settle();
    return message;
  }

  it.each([
    ["dropped connection", OFFLINE],
    ["timeout", Object.assign(new Error("timeout"), { code: "ECONNABORTED" })],
    ["proxy timeout", http(504)],
  ])(
    "looks whether it was created after all, after: %s",
    async (_name, failure) => {
      const list = await (await openPage()).rides("u1");
      api.createRide.mockRejectedValueOnce(failure);
      expect(await tryToStart(list)).toBe(
        "Couldn't start the ride. The server didn't answer. Try again in a minute.",
      );
      api.createRide.mockImplementationOnce(async () => {
        server.rides.set("new", makeRide("new", { plan_id: "p1" }));
        throw failure;
      });
      expect(await tryToStart(list)).toBe("");
      expect(list.now.rides?.map((r) => r.id)).toContain("new");
    },
  );

  it("shows the ride that another device started", async () => {
    const page = await openPage();
    const plan = await page.plan("u1", "p1");
    expect(plan.now).toMatchObject({ ride: null, known: true });
    server.rides.set("new", makeRide("new", { plan_id: "p1" }));
    api.createRide.mockRejectedValueOnce(http(409, { code: "ride_exists" }));
    expect(await tryToStart(await page.rides("u1"))).toContain(
      "already has a ride",
    );
    expect(plan.now.ride?.id).toBe("new");
  });

  it("says when the plan is gone", async () => {
    const list = await (await openPage()).rides("u1");
    api.createRide.mockRejectedValueOnce(http(404, "Race plan not found"));
    expect(await tryToStart(list)).toContain(
      "This plan is no longer on the server.",
    );
  });

  it("isn't sent while the device is offline", async () => {
    const list = await (await openPage()).rides("u1");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await tryToStart(list)).toBe(
      "Couldn't start the ride. Starting one needs a connection, and this device is offline.",
    );
    expect(api.createRide).not.toHaveBeenCalled();
  });

  it("doesn't claim it may exist when it was never sent or was refused", async () => {
    const list = await (await openPage()).rides("u1");
    server.failure = Object.assign(new Error(), { name: "RideAuthError" });
    expect(await tryToStart(list)).toBe(
      "Couldn't start the ride. Your sign-in couldn't be confirmed. Check your connection, or sign in again.",
    );
    server.failure = http(500);
    expect(await tryToStart(list)).toBe(
      "Couldn't start the ride. The server isn't responding properly. Try again in a minute.",
    );
    expect(api.listRides).toHaveBeenCalledTimes(1);
  });
});

describe("what stays on the device", () => {
  it("sends times for a ride that isn't on screen", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    ride.close();
    server.failure = null;
    const release = page.store.keepRidesSynced("u1");
    await settle();
    expect(onServer("r1").checkins).toHaveLength(1);
    release();
  });

  it("drops finished, synced rides after 30 days, never unsent ones", async () => {
    server.rides.clear();
    for (const id of ["synced", "unsent"]) {
      server.rides.set(id, makeRide(id, { finished_at: NOON }));
    }
    server.rides.set("open", makeRide("open"));
    let page = await openPage();
    for (const id of ["synced", "unsent", "open"])
      (await page.ride("u1", id)).close();
    server.failure = OFFLINE;
    page.store.logCheckin("u1", "unsent", 1, {
      arrivedAt: NOON,
      departedAt: null,
    });

    vi.setSystemTime(T0 + 29 * 86_400_000);
    page = await openPage();
    let list = await page.rides("u1");
    expect(list.now.rides).toHaveLength(3);
    list.close();

    vi.setSystemTime(T0 + 31 * 86_400_000);
    page = await openPage();
    list = await page.rides("u1");
    expect(list.now.rides?.map((r) => r.id).sort()).toEqual(["open", "unsent"]);
    expect(page.store.unsentCount("u1")).toBe(1);
  });

  it("hides rides deleted on another device from the offline list", async () => {
    const page = await openPage();
    (await page.ride("u1", "r1")).close();
    server.rides.delete("r1");
    await wait(10);
    const list = await page.rides("u1");
    expect(list.now.rides?.map((r) => r.id)).toEqual(["r2"]);
    closeAll();
    server.failure = OFFLINE;
    const offline = await (await openPage()).rides("u1");
    expect(offline.now.rides?.map((r) => r.id)).toEqual(["r2"]);
  });

  it("forgets one user only", async () => {
    const page = await openPage();
    for (const user of ["u1", "u10"]) (await page.ride(user, "r1")).close();
    server.failure = OFFLINE;
    for (const user of ["u1", "u10"]) {
      page.store.logCheckin(user, "r1", 1, {
        arrivedAt: NOON,
        departedAt: null,
      });
    }
    expect(page.store.unsentCount("u1")).toBe(1);
    page.store.forgetRides("u1");
    expect(page.store.unsentCount("u1")).toBe(0);
    expect(
      Object.keys(localStorage).filter((k) => k.startsWith(`${P}u1:`)),
    ).toEqual([]);
    expect(page.store.unsentCount("u10")).toBe(1);
  });

  it("clears the old Realtime tab's keys and nothing else", async () => {
    server.rides.clear();
    localStorage.setItem("ultra-cycling-planner-realtime-plan-id", "x");
    localStorage.setItem("ultra-cycling-planner-realtime-abc", "x");
    localStorage.setItem("ultra-cycling-planner-form", "x");
    await (await openPage()).rides("u1");
    expect(Object.keys(localStorage)).toEqual(["ultra-cycling-planner-form"]);
  });
});

describe("the plan's ride", () => {
  it("is the one of the plan that is open, and the others are listed", async () => {
    server.rides.set("done", makeRide("done", { finished_at: NOON }));
    const page = await openPage();
    const plan = await page.plan("u1", "plan-r1");
    expect(plan.now).toMatchObject({ ride: { id: "r1" }, known: true });
    expect(plan.now.others.map((ride) => ride.id)).toEqual(["r2"]);
    await plan.show("u1", "plan-done");
    expect(plan.now.ride?.id).toBe("done");
    await plan.show("u1", "another");
    expect(plan.now.ride).toBeNull();
    await plan.show(null, "plan-r1");
    expect(plan.now).toMatchObject({ ride: null, known: false, others: [] });
  });

  it("is known offline from the copy on the device", async () => {
    const page = await openPage();
    (await page.ride("u1", "r1")).close();
    server.failure = OFFLINE;
    expect((await page.plan("u1", "plan-r1")).now).toMatchObject({
      ride: { id: "r1" },
      known: false,
    });
    expect((await page.plan("u1", "plan-r2")).now).toMatchObject({
      ride: null,
      known: false,
    });
  });
});

describe("a plan that changes under the ride", () => {
  /** Logs these checkpoints while offline, then the plan changes. */
  async function logThenChange(idxs: number[], ...km: number[]) {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => {
      for (const idx of idxs)
        ride.now.setCheckin(idx, { arrivedAt: NOON, departedAt: null });
    });
    await settle();
    await wait(1000);
    server.failure = null;
    changePlan("r1", ...km);
    await wait(3_000);
    return { page, ride };
  }

  it("moves an unsent time to its place's new number", async () => {
    const { ride } = await logThenChange([2], 50, 75, 100, 150);
    expect(onServer("r1").checkins).toMatchObject([
      { checkpoint_idx: 3, arrived_at: NOON },
    ]);
    expect(ride.now.ride?.revision).toBe(2);
    expect(ride.now.checkins).toEqual({
      3: { arrivedAt: NOON, departedAt: null },
    });
    expect(ride.now).toMatchObject({ strays: [], sync: { kind: "synced" } });
    expect(unsentKeys()).toEqual([]);
  });

  it("does the same with nobody looking at the ride", async () => {
    const page = await openPage();
    (await page.ride("u1", "r1")).close();
    changePlan("r1", 50, 75, 100, 150);
    page.store.logCheckin("u1", "r1", 2, { arrivedAt: NOON, departedAt: null });
    const release = page.store.keepRidesSynced("u1");
    await settle();
    expect(onServer("r1").checkins).toMatchObject([{ checkpoint_idx: 3 }]);
    release();
  });

  it("moves neighbours without one taking the other's place", async () => {
    const { ride } = await logThenChange([1, 2], 25, 50, 100, 150);
    expect(onServer("r1").checkins.map((c) => c.checkpoint_idx)).toEqual([
      2, 3,
    ]);
    expect(Object.keys(ride.now.checkins)).toEqual(["2", "3"]);
  });

  it("sets a time aside when its place is gone, and lets the rider use it", async () => {
    const { page, ride } = await logThenChange([1, 2], 50, 110, 150);
    expect(onServer("r1").checkins.map((c) => c.checkpoint_idx)).toEqual([1]);
    expect(ride.now.sync.kind).toBe("synced");
    expect(ride.now.strays).toMatchObject([
      { place: { name: "Km 100", km: 100 }, arrivedAt: NOON, nearIdx: 2 },
    ]);
    // It isn't on the server, so signing out would lose it.
    expect(page.store.unsentCount("u1")).toBe(1);
    act(() => ride.now.takeStray(ride.now.strays[0].key, 2));
    await settle();
    expect(ride.now.strays).toEqual([]);
    expect(onServer("r1").checkins[1]).toMatchObject({
      checkpoint_idx: 2,
      arrived_at: NOON,
    });
  });

  it("only offers a checkpoint that is close by and not logged", async () => {
    const { page, ride } = await logThenChange([2], 50, 150);
    expect(ride.now.strays).toMatchObject([{ nearIdx: null }]);
    act(() => ride.now.discardStray(ride.now.strays[0].key));
    expect(ride.now.strays).toEqual([]);
    expect(page.store.unsentCount("u1")).toBe(0);
    closeAll();
    const again = await logThenChange([1, 2], 50, 100, 150);
    expect(again.ride.now.strays).toEqual([]);
  });

  it("drops a departure from a place that has become the finish", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(2, { arrivedAt: NOON, departedAt: ONE }));
    await settle();
    server.failure = null;
    await wait(1000);
    changePlan("r1", 25, 50, 100);
    await wait(3_000);
    expect(onServer("r1").checkins).toMatchObject([
      { checkpoint_idx: 3, arrived_at: NOON, departed_at: null },
    ]);
    expect(ride.now.sync.kind).toBe("synced");
  });

  it("reports a refusal that loading again wouldn't solve", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    api.getRide.mockClear();
    api.putCheckin.mockRejectedValue(
      http(409, { code: "ride_changed", revision: 1 }),
    );
    act(() => ride.now.setCheckin(1, { arrivedAt: NOON, departedAt: null }));
    await settle();
    expect(ride.now.sync.kind).toBe("error");
    expect(api.getRide).not.toHaveBeenCalled();
  });

  it("keeps the newer plan when an older answer comes in late", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    const old = onServer("r1");
    await wait(1000);
    changePlan("r1", 50, 100);
    act(() => page.store.tookRide("u1", onServer("r1")));
    act(() => page.store.tookRide("u1", old));
    expect(ride.now.ride).toMatchObject({ revision: 2, checkpoint_count: 3 });
  });

  it("loads the ride on screen when the list says that it changed", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    const list = await page.rides("u1");
    await wait(1000);
    changePlan("r1", 50, 100);
    server.rides.set("r2", { ...onServer("r2"), name: "New name" });
    act(() => list.now.refresh());
    await settle();
    expect(ride.now.ride?.snapshot.checkpoints).toHaveLength(3);
  });

  it("hands times of an erased ride to the plan's new one", async () => {
    const page = await openPage();
    const ride = await page.ride("u1", "r1");
    server.failure = OFFLINE;
    act(() => ride.now.setCheckin(2, { arrivedAt: NOON, departedAt: ONE }));
    await settle();
    await wait(1000);
    server.failure = null;
    server.rides.delete("r1");
    server.rides.set("again", makeRide("again", { plan_id: "plan-r1" }));
    const plan = await page.plan("u1", "plan-r1");
    expect(plan.now.ride?.id).toBe("again");
    const next = await page.ride("u1", "again");
    expect(next.now.checkins).toEqual({});
    expect(next.now.strays).toMatchObject([
      { arrivedAt: NOON, departedAt: ONE, nearIdx: 2 },
    ]);
    expect(unsentKeys()).toEqual([]);
  });

  it("keeps times set aside through an involuntary sign-out", async () => {
    const { page } = await logThenChange([2], 50, 150);
    act(() => page.store.forgetRides("u1", { keepUnsent: true }));
    expect(page.store.unsentCount("u1")).toBe(1);
    act(() => page.store.forgetRides("u1"));
    expect(page.store.unsentCount("u1")).toBe(0);
  });
});

describe("loading unfinished rides ahead", () => {
  const rideKeys = () =>
    Object.keys(localStorage)
      .filter((k) => k.includes(":ride:"))
      .sort();
  const fetched = () => api.getRide.mock.calls.map((call) => call[0]);
  /** Holds back the next answer for a ride until the returned function is called. */
  function holdRide(outcome: () => RideDto) {
    let answer = () => {};
    api.getRide.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          answer = () => {
            try {
              resolve(outcome());
            } catch (err) {
              reject(err);
            }
          };
        }),
    );
    return () => act(async () => answer());
  }
  /** Storage that takes this many characters more, then is full. */
  function limitStorage(room: number) {
    const real = localStorage;
    const size = () =>
      Object.keys(real).reduce(
        (sum, k) => sum + k.length + real.getItem(k)!.length,
        0,
      );
    const limit = size() + room;
    vi.stubGlobal("localStorage", {
      get length() {
        return real.length;
      },
      key: (i: number) => real.key(i),
      getItem: (k: string) => real.getItem(k),
      removeItem: (k: string) => real.removeItem(k),
      setItem(k: string, v: string) {
        const before = real.getItem(k);
        const others =
          size() - (before === null ? 0 : k.length + before.length);
        if (others + k.length + v.length > limit) {
          throw new DOMException("full", "QuotaExceededError");
        }
        real.setItem(k, v);
      },
    });
    return real;
  }

  it("opens a ride offline that was never opened on this device", async () => {
    server.rides.set("done", makeRide("done", { finished_at: NOON }));
    server.rides.set("r1", makeRide("r1", { checkins: [row(1, NOON)] }));
    (await (await openPage()).rides("u1")).close();
    expect(fetched().sort()).toEqual(["r1", "r2"]);
    expect(api.getRide).toHaveBeenCalledWith("r1", { userId: "u1" });
    server.failure = OFFLINE;
    const ride = await (await openPage()).ride("u1", "r1");
    expect(ride.now).toMatchObject({
      ride: { snapshot },
      loading: false,
      error: null,
    });
    expect(ride.now.checkins[1].arrivedAt).toBe(NOON);
  });

  it("happens at app start and on coming back, with no list or ride on screen", async () => {
    const page = await openPage();
    const release = page.store.keepRidesSynced("u1");
    await settle();
    expect(api.listRides).not.toHaveBeenCalled();
    await wait(2_000);
    expect(rideKeys()).toEqual([`${P}u1:ride:r1`, `${P}u1:ride:r2`]);
    server.rides.set("r3", makeRide("r3"));
    await wait(60_000);
    expect(api.listRides).toHaveBeenCalledTimes(1);
    act(() => void window.dispatchEvent(new Event("online")));
    await wait(2_000);
    expect(api.listRides).toHaveBeenCalledTimes(2);
    expect(fetched()).toEqual(["r1", "r2", "r3"]);
    release();
    act(() => void window.dispatchEvent(new Event("online")));
    await wait(60_000);
    expect(api.listRides).toHaveBeenCalledTimes(2);
  });

  it("does not start when released, or signed out, before the list was due", async () => {
    const page = await openPage();
    page.store.keepRidesSynced("u1")();
    const release = page.store.keepRidesSynced("u2");
    page.store.forgetRides("u2");
    await wait(60_000);
    expect(api.listRides).not.toHaveBeenCalled();
    act(() => page.store.wakeRides("u2"));
    await wait(2_000);
    expect(api.listRides).toHaveBeenCalledTimes(1);
    release();
  });

  it("loads again only what has other checkpoints now", async () => {
    const page = await openPage();
    const list = await page.rides("u1");
    api.getRide.mockClear();
    await wait(1000);
    changePlan("r2", 50, 100);
    server.rides.set("r1", {
      ...onServer("r1"),
      name: "New name",
      updated_at: serverNow(),
    });
    act(() => list.now.refresh());
    await settle();
    expect(fetched()).toEqual(["r2"]);
    expect(page.store.rideView("u1", "r2").ride).toMatchObject({
      revision: 2,
      checkpoint_count: 3,
    });
    expect(page.store.rideView("u1", "r1").ride?.name).toBe("New name");
  });

  it("loads one at a time", async () => {
    server.rides.set("r3", makeRide("r3"));
    let running = 0;
    let most = 0;
    api.getRide.mockImplementation(async (id: string) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 100));
      running--;
      return find(id);
    });
    const list = await (await openPage()).rides("u1");
    act(() => list.now.refresh());
    await wait(1000);
    expect(most).toBe(1);
    expect(fetched()).toEqual(["r1", "r2", "r3"]);
  });

  it("skips a ride that was finished or deleted before its turn", async () => {
    server.rides.set("r3", makeRide("r3"));
    const answer = holdRide(() => makeRide("r1"));
    const list = await (await openPage()).rides("u1");
    await act(async () => list.now.setFinished("r2", true));
    await act(async () => list.now.deleteRide("r3"));
    await answer();
    await settle();
    expect(fetched()).toEqual(["r1"]);
  });

  it("does not bring back a ride deleted while it was loading", async () => {
    server.rides.delete("r2");
    const answer = holdRide(() => makeRide("r1"));
    const list = await (await openPage()).rides("u1");
    await act(async () => list.now.deleteRide("r1"));
    await answer();
    await settle();
    expect(rideKeys()).toEqual([]);
    expect(list.now.rides).toEqual([]);
  });

  it("fails silently, goes on with the others, and waits for the next list", async () => {
    api.getRide.mockImplementation(async (id: string) => {
      if (id === "r1") throw http(500);
      return find(id);
    });
    const page = await openPage();
    const list = await page.rides("u1");
    expect(list.now).toMatchObject({
      rides: [{ id: "r1" }, { id: "r2" }],
      loading: false,
      error: null,
    });
    expect(rideKeys()).toEqual([`${P}u1:ride:r2`]);
    await wait(600_000);
    expect(fetched()).toEqual(["r1", "r2"]);
    expect(page.store.rideView("u1", "r1").error).toBeNull();
    act(() => list.now.refresh());
    await settle();
    expect(fetched()).toEqual(["r1", "r2", "r1"]);
  });

  it("says nothing about a list that only this asked for", async () => {
    server.failure = OFFLINE;
    const page = await openPage();
    const release = page.store.keepRidesSynced("u1");
    await wait(600_000);
    expect(api.listRides).toHaveBeenCalledTimes(1);
    expect(page.store.rideListView("u1")).toMatchObject({
      loading: false,
      error: null,
    });
    expect((await page.rides("u1")).now.error).toMatch(
      /^Couldn't load your rides/,
    );
    release();
  });

  it("stores nothing after a sign-out, and loads no more", async () => {
    const page = await openPage();
    const answer = holdRide(() => makeRide("r1"));
    await page.rides("u1");
    act(() => page.store.forgetRides("u1"));
    await answer();
    await settle();
    expect(fetched()).toEqual(["r1"]);
    expect(userKeys()).toEqual([]);
  });

  it("stores nothing once another user has taken over", async () => {
    const page = await openPage();
    const answer = holdRide(() => makeRide("r1"));
    const list = await page.rides("u1");
    api.listRides.mockResolvedValue([]);
    await list.show("u2");
    await answer();
    await settle();
    expect(fetched()).toEqual(["r1"]);
    expect(userKeys()).toEqual([]);
  });

  it("shares its request with a ride that is opened meanwhile", async () => {
    server.rides.delete("r2");
    const page = await openPage();
    const answer = holdRide(() => makeRide("r1"));
    await page.rides("u1");
    const ride = await page.ride("u1", "r1");
    expect(ride.now).toMatchObject({ ride: null, loading: true });
    await answer();
    await settle();
    expect(ride.now.ride?.id).toBe("r1");
    expect(fetched()).toEqual(["r1"]);
  });

  it("does not load a ride that is already being opened", async () => {
    server.rides.delete("r2");
    const page = await openPage();
    const answer = holdRide(() => makeRide("r1"));
    const ride = await page.ride("u1", "r1");
    await page.rides("u1");
    expect(fetched()).toEqual(["r1"]);
    await answer();
    expect(ride.now.ride?.id).toBe("r1");
  });

  it("shows the failure, and tries again, once the ride has been opened", async () => {
    server.rides.delete("r2");
    const page = await openPage();
    const answer = holdRide(() => {
      throw OFFLINE;
    });
    await page.rides("u1");
    const ride = await page.ride("u1", "r1");
    await answer();
    expect(ride.now.error).toMatch(/^Couldn't load this ride/);
    await wait(3_000);
    expect(ride.now).toMatchObject({ ride: { id: "r1" }, error: null });
  });

  it("keeps unsent times, under their place's new number", async () => {
    const page = await openPage();
    (await page.ride("u1", "r1")).close();
    api.putCheckin.mockRejectedValue(OFFLINE);
    page.store.logCheckin("u1", "r1", 2, { arrivedAt: NOON, departedAt: null });
    await wait(1000);
    changePlan("r1", 50, 75, 100, 150);
    await page.rides("u1");
    expect(page.store.rideView("u1", "r1")).toMatchObject({
      ride: { revision: 2 },
      checkins: { 3: { arrivedAt: NOON, departedAt: null } },
    });
    expect(unsentKeys()).toEqual([`${P}u1:unsent:r1:3:arrivedAt`]);
  });

  it("does not replace a newer copy that came in meanwhile", async () => {
    server.rides.delete("r2");
    const page = await openPage();
    const answer = holdRide(() => makeRide("r1"));
    await page.rides("u1");
    await wait(1000);
    changePlan("r1", 50, 100);
    act(() => page.store.tookRide("u1", onServer("r1")));
    await answer();
    expect(page.store.rideView("u1", "r1").ride).toMatchObject({
      revision: 2,
      checkpoint_count: 3,
    });
  });

  it("tries again if a time was saved while the ride was on its way", async () => {
    server.rides.delete("r2");
    const page = await openPage();
    (await page.ride("u1", "r1")).close();
    // Sent once something is on screen again.
    page.store.logCheckin("u1", "r1", 1, { arrivedAt: NOON, departedAt: null });
    let save = () => {};
    api.putCheckin.mockImplementationOnce(
      (id, idx, edit) =>
        new Promise((resolve) => {
          save = () => resolve(saveEdit(id, idx, edit));
        }),
    );
    // Back after a sign-out that nobody asked for: the time is here, the ride isn't.
    page.store.forgetRides("u1", { keepUnsent: true });
    page.store.wakeRides("u1");
    const old = onServer("r1");
    const answer = holdRide(() => old);
    api.getRide.mockClear();
    await page.rides("u1");
    await act(async () => save());
    expect(unsentKeys()).toEqual([]);
    await answer();
    await settle();
    expect(fetched()).toEqual(["r1", "r1"]);
    expect(page.store.rideView("u1", "r1").checkins[1].arrivedAt).toBe(NOON);
  });

  it("gives up nothing for a ride that doesn't fit, and leaves room for times", async () => {
    const page = await openPage();
    server.rides.set("done", makeRide("done", { finished_at: NOON }));
    (await page.ride("u1", "done")).close();
    (await page.ride("u1", "r1")).close();
    api.putCheckin.mockRejectedValue(OFFLINE);
    page.store.logCheckin("u1", "r1", 1, { arrivedAt: NOON, departedAt: null });
    await settle();
    const before = userKeys().sort();
    // The ride itself would fit.
    const real = limitStorage(10_000);
    const list = await page.rides("u1");
    expect(fetched()).toContain("r2");
    expect(list.now).toMatchObject({ error: null });
    expect(list.now.rides).toHaveLength(3);
    expect(
      Object.keys(real)
        .filter((k) => k.includes(":"))
        .sort(),
    ).toEqual(before);
    expect(real.getItem(`${P}room`)).toBeNull();
    act(() =>
      page.store.logCheckin("u1", "r1", 2, {
        arrivedAt: ONE,
        departedAt: null,
      }),
    );
    await settle();
    expect(page.store.rideView("u1", "r1").sync).not.toHaveProperty(
      "memoryOnly",
    );
    // Opening it is another matter.
    expect((await page.ride("u1", "r2")).now.ride?.id).toBe("r2");
    vi.unstubAllGlobals();
  });
});

describe("hasUnfinishedRide", () => {
  it("is true only while an unfinished ride is on this device", async () => {
    server.rides.clear();
    const page = await openPage();
    expect(page.store.hasUnfinishedRide()).toBe(false);
    server.rides.set("done", makeRide("done", { finished_at: NOON }));
    (await page.ride("u1", "done")).close();
    expect(page.store.hasUnfinishedRide()).toBe(false);
    server.rides.set("r1", makeRide("r1"));
    (await page.ride("u1", "r1")).close();
    expect(page.store.hasUnfinishedRide()).toBe(true);
    page.store.forgetRides("u1");
    expect(page.store.hasUnfinishedRide()).toBe(false);
  });
});
