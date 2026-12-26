// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CheckinEdit } from "../api";
import type { CheckinDto, RideDto } from "./types";

/**
 * Seeded runs of a phone with two tabs and a second device, against a server
 * that follows check-in protocol v2 over a bad connection: requests are lost,
 * carried out late, or carried out without the answer getting back. A failure
 * names its seed; put only that one in SEEDS to look into it. For a longer
 * search, set VITE_FUZZ_SEEDS to a larger number.
 */
const SEEDS = Array.from({ length: Number(import.meta.env.VITE_FUZZ_SEEDS ?? 50) }, (_, i) => i + 1);
const STEPS = 40;
const T0 = Date.parse("2026-06-01T12:00:00Z");
const WIRE = { arrivedAt: "arrived_at", departedAt: "departed_at" } as const;
const FIELDS = ["arrivedAt", "departedAt"] as const;

type Store = typeof import("./rideStore");

function randomFrom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The server's way of writing times. */
const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "000+00:00");

class Server {
  /** Every edit that got here, as "idx:field@time". */
  readonly received = new Set<string>();
  private readonly rows = new Map<number, CheckinDto>();
  private readonly edited = new Map<string, number>();
  private updated_at = iso(T0 - 1000);

  put(idx: number, edit: CheckinEdit): CheckinDto {
    const now = iso(Date.now());
    const row = {
      ...(this.rows.get(idx) ?? {
        checkpoint_idx: idx,
        arrived_at: null,
        departed_at: null,
        updated_at: now,
      }),
    };
    const at = Math.min(Date.parse(edit.at), Date.now());
    for (const field of FIELDS) {
      const value = edit[WIRE[field]];
      if (value === undefined) continue;
      this.received.add(`${idx}:${field}@${Date.parse(edit.at)}`);
      if (at < (this.edited.get(`${idx}:${field}`) ?? 0)) continue;
      this.edited.set(`${idx}:${field}`, at);
      if (value === row[WIRE[field]]) continue;
      row[WIRE[field]] = value;
      row.updated_at = this.updated_at = now;
    }
    this.rows.set(idx, row);
    return row;
  }

  ride(): RideDto {
    const checkins = [...this.rows.values()].filter((r) => r.arrived_at || r.departed_at);
    return {
      id: "r1",
      name: "Ride",
      source_plan_id: null,
      checkpoint_count: 4,
      logged_count: checkins.length,
      created_at: iso(T0),
      updated_at: this.updated_at,
      finished_at: null,
      snapshot: { schemaVersion: 1, checkpoints: [] } as unknown as RideDto["snapshot"],
      checkins: checkins.sort((a, b) => a.checkpoint_idx - b.checkpoint_idx),
    };
  }
}

interface Page {
  /** Each device has its own user id, which keeps their local copies apart. */
  user: string;
  store: Store;
  close(): void;
}

async function runSeed(seed: number): Promise<void> {
  const random = randomFrom(seed);
  const upTo = (n: number) => Math.floor(random() * n);
  vi.setSystemTime(T0);
  localStorage.clear();
  const server = new Server();
  let badSignal = true;

  async function open(user: string): Promise<Page> {
    let closed = false;
    async function request<T>(work: () => T): Promise<T> {
      const fate = badSignal ? random() : 1;
      await sleep(upTo(400));
      let answer: T | undefined;
      let failure: Error | null = null;
      if (fate < 0.15) failure = new Error("Network Error");
      else if (fate < 0.25) {
        failure = Object.assign(new Error(), { response: { status: 503 } });
      } else if (fate < 0.45) {
        setTimeout(work, upTo(20_000));
        failure = new Error("timeout");
      } else answer = structuredClone(work());
      await sleep(upTo(fate < 0.6 ? 5_000 : 400));
      if (closed) await new Promise(() => {});
      if (failure) throw failure;
      return answer!;
    }
    // A closed page's listeners would pile up, as all pages share a window.
    const inWindow = vi.spyOn(window, "addEventListener");
    const inDocument = vi.spyOn(document, "addEventListener");
    vi.resetModules();
    vi.doMock("../api", () => ({
      putCheckin: (_ride: string, idx: number, edit: CheckinEdit) =>
        request(() => server.put(idx, edit)),
      getRide: () => request(() => server.ride()),
    }));
    const store: Store = await import("./rideStore");
    const release = store.watchRide(user, "r1");
    const added = [
      ...inWindow.mock.calls.map((call) => ({ target: window, call })),
      ...inDocument.mock.calls.map((call) => ({ target: document, call })),
    ];
    inWindow.mockRestore();
    inDocument.mockRestore();
    return {
      user,
      store,
      close() {
        closed = true;
        release();
        for (const { target, call } of added) target.removeEventListener(call[0], call[1]);
      },
    };
  }

  const pages = [await open("phone"), await open("phone"), await open("tablet")];
  /** The last edit of each field, made anywhere, and on each device. */
  const latest = new Map<string, string | null>();
  const ownEdits = new Map<string, number>();

  function edit({ user, store }: Page) {
    const idx = upTo(4);
    const before = store.rideView(user, "r1").checkins[idx];
    const next = { arrivedAt: before?.arrivedAt ?? null, departedAt: before?.departedAt ?? null };
    const clear = random() < 0.2;
    for (const field of FIELDS) {
      if (clear) next[field] = null;
      else if (random() < 0.5) next[field] = new Date(Date.now() + upTo(9) * 60_000).toISOString();
    }
    const keyOf = (field: string) => `ultra-cycling-planner-ride-${user}:unsent:r1:${idx}:${field}`;
    const stored = FIELDS.map((field) => localStorage.getItem(keyOf(field)));
    store.logCheckin(user, "r1", idx, next);
    FIELDS.forEach((field, i) => {
      const key = keyOf(field);
      const newValue = localStorage.getItem(key);
      if (newValue === stored[i]) return;
      latest.set(`${idx}:${field}`, next[field]);
      ownEdits.set(`${user}/${idx}:${field}`, JSON.parse(newValue!).at);
      if (random() < 0.7) window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
    });
    const seen = store.rideView(user, "r1").checkins[idx];
    expect(seen ?? { arrivedAt: null, departedAt: null }).toEqual(next);
  }

  function checkSynced() {
    for (const { user, store } of pages) {
      if (store.rideView(user, "r1").sync.kind !== "synced") continue;
      for (const [key, at] of ownEdits) {
        const [owner, field] = key.split("/");
        if (owner === user) expect(server.received).toContain(`${field}@${at}`);
      }
    }
  }

  for (let step = 0; step < STEPS; step++) {
    const i = upTo(pages.length);
    const action = random();
    if (action < 0.5) edit(pages[i]);
    else if (action < 0.6) {
      pages[i].close();
      pages[i] = await open(pages[i].user);
    } else if (action < 0.7) window.dispatchEvent(new Event("online"));
    checkSynced();
    await vi.advanceTimersByTimeAsync(random() < 0.3 ? 0 : upTo(4_000));
    checkSynced();
  }

  // The signal is back, and requests still under way have arrived.
  badSignal = false;
  for (let i = 0; i < 2; i++) {
    await vi.advanceTimersByTimeAsync(40_000);
    window.dispatchEvent(new Event("online"));
  }
  await vi.advanceTimersByTimeAsync(5_000);

  const saved = Object.fromEntries(
    server.ride().checkins.map((row) => [
      row.checkpoint_idx,
      { arrivedAt: row.arrived_at, departedAt: row.departed_at },
    ]),
  );
  for (const [key, value] of latest) {
    const [idx, field] = key.split(":");
    expect(saved[idx]?.[field as "arrivedAt"] ?? null).toBe(value);
  }
  for (const { user, store, close } of pages) {
    const view = store.rideView(user, "r1");
    expect(view.sync).toEqual({ kind: "synced" });
    expect(view.checkins).toEqual(saved);
    close();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("../api");
  localStorage.clear();
});

it("ends on the latest edit of every field, and is never 'synced' too early", async () => {
  for (const seed of SEEDS) {
    try {
      await runSeed(seed);
    } catch (err) {
      (err as Error).message = `Seed ${seed}: ${(err as Error).message}`;
      throw err;
    }
  }
}, SEEDS.length * 1_000);
