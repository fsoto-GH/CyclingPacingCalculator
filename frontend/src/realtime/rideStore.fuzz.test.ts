// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CheckinEdit } from "../api";
import type { CheckinDto, RideDto } from "./types";

/**
 * Seeded runs of a phone with two tabs and a second device, against a server
 * that answers over a bad connection: requests are lost, carried out late, or
 * carried out without the answer getting back. Meanwhile the plan loses and
 * gains checkpoints after the last one logged, so that numbers change. What is
 * checked is by place: every time ends up at the place it was logged at, or is
 * set aside on the device if that place is gone. A failure
 * names its seed; put only that one in SEEDS to look into it. For a longer
 * search, set VITE_FUZZ_SEEDS to a larger number.
 */
const SEEDS = Array.from(
  { length: Number(import.meta.env.VITE_FUZZ_SEEDS ?? 50) },
  (_, i) => i + 1,
);
const STEPS = 40;
const T0 = Date.parse("2026-06-01T12:00:00Z");
const WIRE = { arrivedAt: "arrived_at", departedAt: "departed_at" } as const;
const FIELDS = ["arrivedAt", "departedAt"] as const;

type Store = typeof import("./rideStore");
type RideView = ReturnType<Store["rideView"]>;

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
const iso = (ms: number) =>
  new Date(ms).toISOString().replace("Z", "000+00:00");

class Server {
  /** Every edit that was saved or lost to a later one, as "km:field@time". */
  readonly received = new Set<string>();
  private readonly rows = new Map<number, CheckinDto>();
  private readonly edited = new Map<string, number>();
  private updated_at = iso(T0 - 1000);
  private revision = 1;
  /** Far enough apart for none to be taken for another. */
  km = [0, 20, 40, 60, 80, 100];
  /** A departure can't be logged there, so it is dropped if one was waiting. */
  readonly everFinish = new Set([100]);
  /** Every place there has been. One that is gone never comes back. */
  private readonly used = new Set(this.km);
  /** Cleared places that got another number. An older time can come in late there
   *  and undo the clear, which is accepted. */
  readonly forgottenClears = new Set<number>();
  /** Times that got to a checkpoint they weren't logged at. */
  readonly misplaced: string[] = [];

  /** Drops or adds a checkpoint after the last one logged, as a plan's owner can. */
  changePlan(upTo: (n: number) => number): void {
    const logged = [...this.rows].filter(
      ([, r]) => r.arrived_at || r.departed_at,
    );
    const last = Math.max(0, ...logged.map(([idx]) => idx));
    const [passed, ahead] = [
      this.km.slice(0, last + 1),
      this.km.slice(last + 1),
    ];
    const kept = ahead.filter(() => upTo(4) > 0);
    // A new one between any two, or after the last.
    const from = passed[last];
    const extra = from + 5 + 10 * upTo(12) + 0.01 * upTo(100);
    const isClose = [...this.used].some((km) => Math.abs(km - extra) < 3);
    if (upTo(2) && !isClose) kept.push(extra);
    if (kept.length === 0) return;
    const before = this.km;
    this.km = [...passed, ...kept.sort((a, b) => a - b)];
    for (const km of kept) this.used.add(km);
    this.everFinish.add(this.km[this.km.length - 1]);
    this.revision++;
    this.updated_at = iso(Date.now());
    for (const idx of [...this.rows.keys()]) {
      if (logged.some(([i]) => i === idx) || before[idx] === this.km[idx])
        continue;
      this.forgottenClears.add(before[idx]);
      this.rows.delete(idx);
      for (const field of FIELDS) this.edited.delete(`${idx}:${field}`);
    }
  }

  put(idx: number, edit: CheckinEdit): CheckinDto {
    const isFinish = idx === this.km.length - 1;
    if (
      edit.revision !== this.revision &&
      (this.km[idx] !== edit.place.km || (isFinish && edit.departed_at))
    ) {
      throw Object.assign(new Error("HTTP 409"), {
        response: {
          status: 409,
          data: { detail: { code: "ride_changed", revision: this.revision } },
        },
      });
    }
    if (
      this.km[idx] !== edit.place.km ||
      (idx === 0 && edit.arrived_at) ||
      (isFinish && edit.departed_at)
    ) {
      this.misplaced.push(`${JSON.stringify(edit)} at ${this.km[idx]}`);
    }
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
      this.received.add(`${this.km[idx]}:${field}@${Date.parse(edit.at)}`);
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
    const checkins = [...this.rows.values()].filter(
      (r) => r.arrived_at || r.departed_at,
    );
    return {
      id: "r1",
      name: "Ride",
      plan_id: "p1",
      revision: this.revision,
      checkpoint_count: this.km.length,
      logged_count: checkins.length,
      created_at: iso(T0),
      updated_at: this.updated_at,
      finished_at: null,
      snapshot: {
        schemaVersion: 1,
        unitSystem: "metric",
        checkpoints: this.km.map((courseDistance, i) => ({
          kind: i === 0 ? "start" : "ride",
          name: `Km ${courseDistance}`,
          courseDistance,
        })),
      } as unknown as RideDto["snapshot"],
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
        setTimeout(() => {
          try {
            work();
          } catch {
            /* refused, and nobody hears of it */
          }
        }, upTo(20_000));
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
        for (const { target, call } of added)
          target.removeEventListener(call[0], call[1]);
      },
    };
  }

  const pages = [
    await open("phone"),
    await open("phone"),
    await open("tablet"),
  ];
  /** The last edit of each field of a place, made anywhere, and on each device. */
  interface LastEdit {
    user: string;
    km: number;
    field: (typeof FIELDS)[number];
    value: string | null;
    at: number;
  }
  const latest = new Map<string, LastEdit>();
  const ownEdits = new Map<string, LastEdit>();

  function edit({ user, store }: Page) {
    const { ride, checkins } = store.rideView(user, "r1");
    if (!ride) return; // not on screen yet
    const { checkpoints } = ride.snapshot;
    const idx = upTo(checkpoints.length);
    const before = checkins[idx];
    const next = {
      arrivedAt: before?.arrivedAt ?? null,
      departedAt: before?.departedAt ?? null,
    };
    const clear = random() < 0.2;
    for (const field of FIELDS) {
      if (idx === (field === "arrivedAt" ? 0 : checkpoints.length - 1))
        continue;
      if (clear) next[field] = null;
      else if (random() < 0.5)
        next[field] = new Date(Date.now() + upTo(9) * 60_000).toISOString();
    }
    const keyOf = (field: string) =>
      `ultra-cycling-planner-ride-${user}:unsent:r1:${idx}:${field}`;
    const stored = FIELDS.map((field) => localStorage.getItem(keyOf(field)));
    store.logCheckin(user, "r1", idx, next);
    FIELDS.forEach((field, i) => {
      const key = keyOf(field);
      const newValue = localStorage.getItem(key);
      if (newValue === stored[i]) return;
      const km = checkpoints[idx].courseDistance;
      const { at } = JSON.parse(newValue!);
      const made: LastEdit = { user, km, field, value: next[field], at };
      latest.set(`${km}:${field}`, made);
      ownEdits.set(`${user}/${km}:${field}`, made);
      if (random() < 0.7)
        window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
    });
    const seen = store.rideView(user, "r1").checkins[idx];
    expect(seen ?? { arrivedAt: null, departedAt: null }).toEqual(next);
  }

  /** Whether an edit that the server never took in is accounted for. */
  function isExplained(edit: LastEdit, { ride, strays }: RideView): boolean {
    if (edit.field === "departedAt" && server.everFinish.has(edit.km))
      return true;
    // Its place has to be gone, and the time kept.
    const isThere = ride!.snapshot.checkpoints.some(
      (cp) => cp.courseDistance === edit.km,
    );
    const stray = strays.find(({ place }) => place.km === edit.km);
    return (
      !isThere && (edit.value === null || stray?.[edit.field] === edit.value)
    );
  }

  function checkSynced() {
    expect(server.misplaced).toEqual([]);
    for (const { user, store } of pages) {
      const view = store.rideView(user, "r1");
      if (view.sync.kind !== "synced" || !view.ride) continue;
      for (const edit of ownEdits.values()) {
        if (edit.user !== user) continue;
        const { km, field, at } = edit;
        if (server.received.has(`${km}:${field}@${at}`)) continue;
        if (!isExplained(edit, view)) {
          throw new Error(`"Synced" without ${JSON.stringify(edit)}`);
        }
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
    else if (action < 0.8) server.changePlan(upTo);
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
    server
      .ride()
      .checkins.map((row) => [
        row.checkpoint_idx,
        { arrivedAt: row.arrived_at, departedAt: row.departed_at },
      ]),
  );
  const views = new Map(
    pages.map(({ user, store }) => [user, store.rideView(user, "r1")]),
  );
  for (const edit of latest.values()) {
    const { km, field, value } = edit;
    if ((saved[server.km.indexOf(km)]?.[field] ?? null) === value) continue;
    if (value === null && server.forgottenClears.has(km)) continue;
    if (!isExplained(edit, views.get(edit.user)!)) {
      throw new Error(`Lost ${JSON.stringify(edit)}`);
    }
  }
  for (const { user, store, close } of pages) {
    const view = store.rideView(user, "r1");
    expect(view.sync).toEqual({ kind: "synced" });
    expect(view.checkins).toEqual(saved);
    expect(
      view.ride?.snapshot.checkpoints.map((cp) => cp.courseDistance),
    ).toEqual(server.km);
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

it(
  "ends on the latest edit of every place, and is never 'synced' too early",
  async () => {
    for (const seed of SEEDS) {
      try {
        await runSeed(seed);
      } catch (err) {
        (err as Error).message = `Seed ${seed}: ${(err as Error).message}`;
        throw err;
      }
    }
  },
  SEEDS.length * 1_000,
);
