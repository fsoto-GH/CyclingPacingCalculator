/**
 * Local copy of Realtime rides, and the outbox that sends logged times.
 *
 * Each logged time is written to localStorage before anything else happens, and
 * leaves the outbox only when the server has answered for that exact edit. What
 * the rider sees is the server's copy with the outbox on top.
 *
 * Every edit carries the time it was made, and the server keeps the latest one
 * per field. So requests may arrive late, twice or from several tabs, and
 * answers are merged here by `updated_at` rather than in the order they come.
 *
 * A ride changes with its plan, perhaps on another device, and its checkpoints
 * are numbered anew. So an edit also carries the place it is about. When a new
 * copy of the ride comes in, unsent edits move to that place's new number; one
 * whose place is gone is set aside as a stray, for the rider to decide on.
 *
 * Unfinished rides are also loaded ahead whenever the list is, so that one
 * started on another device opens here without a signal.
 *
 * Everything is keyed by user, and requests name the user they are for, so one
 * account's rides are never shown to, or sent as, another.
 */
import {
  createRide,
  deleteRide as deleteRideRequest,
  getRide,
  listRides,
  patchRide,
  putCheckin,
  type CheckinEdit,
} from "../api";
import { findPlace, placeOf, withPlaceNames, type Place } from "./ridePlan";
import type {
  Checkin,
  CheckinDto,
  Checkins,
  RideDto,
  RideSnapshot,
  RideSummaryDto,
  SyncState,
} from "./types";

const PREFIX = "ultra-cycling-planner-ride-";
/** Written by the first version of the Realtime tab. */
const OLD_PREFIX = "ultra-cycling-planner-realtime-";
/** The last edit time given out on this device. */
const CLOCK_KEY = `${PREFIX}clock`;
/** When rides were last forgotten, so an answer already on its way is dropped. */
const FORGOTTEN_KEY = `${PREFIX}forgotten`;
/** Written for a moment to see how much still fits. */
const ROOM_KEY = `${PREFIX}room`;

/** Waits between tries while the page stays open; the last one repeats. */
const RETRY_DELAYS_MS = [3_000, 10_000, 30_000, 60_000, 120_000];
/** Coming back to the page reloads what is showing if it is older than this. */
const REFRESH_AFTER_MS = 30_000;
/** Lets the app start, or a session settle, before the list loads unasked. */
const LIST_DELAY_MS = 2_000;
/** Room that a ride loaded ahead has to leave for logged times, in characters. */
const SPARE_ROOM = 50_000;
const KEEP_FINISHED_MS = 30 * 24 * 60 * 60 * 1000;

const GONE_MESSAGE =
  "This ride is no longer on the server. Your logged times are still saved on this device.";

// ── Storage ──

/** Everything stored has the time it was written; the later version wins. */
interface Stored {
  at: number;
}

interface StoredRide extends Stored {
  /** The server's copy. Unsent times are not in it. */
  ride: RideDto;
}

interface StoredEdit extends Stored {
  /** UTC ISO, or null to clear the field. */
  value: string | null;
  planId: string;
  /** The ride's revision that the checkpoint's number is from. */
  revision: number;
  place: Place;
}

/** Times logged at a place that isn't in the ride any more. */
interface StoredStray extends Stored, Checkin {
  place: Place;
}

/** What storage couldn't take. */
const memory = new Map<string, Stored>();
/** Parsed storage, so something unchanged stays the same object. */
const parsed = new Map<string, { raw: string; value: Stored }>();

function readStorage(key: string): Stored | null {
  try {
    const raw = localStorage.getItem(key);
    const known = parsed.get(key);
    if (raw !== null && known?.raw === raw) return known.value;
    parsed.delete(key);
    const value: Stored | null = JSON.parse(raw ?? "null");
    if (typeof value?.at !== "number") return null;
    parsed.set(key, { raw: raw!, value });
    return value;
  } catch {
    return null; // storage is off, or the record is damaged
  }
}

function read<T extends Stored>(key: string): T | null {
  const stored = readStorage(key);
  const held = memory.get(key);
  if (held && held.at > (stored?.at ?? -Infinity)) return held as T;
  memory.delete(key);
  return stored as T | null;
}

function tryWrite(key: string, value: Stored): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    memory.delete(key);
    return true;
  } catch {
    return false;
  }
}

function write(key: string, value: Stored): void {
  if (tryWrite(key, value)) return;
  // Probably full. Old finished rides can be fetched again; a time can't.
  pruneRides(0);
  if (!tryWrite(key, value)) memory.set(key, value);
}

/** Removes a record, unless it has been replaced by one later than `upTo`. */
function remove(key: string, upTo = Infinity): void {
  if ((memory.get(key)?.at ?? 0) <= upTo) memory.delete(key);
  if ((readStorage(key)?.at ?? 0) > upTo) return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage is off */
  }
}

/** Tries again to store what only this page's memory holds. */
function saveMemory(): void {
  for (const [key, value] of [...memory]) {
    if (read(key) === value) tryWrite(key, value);
  }
}

/** Whether this many characters fit in storage with room to spare. */
function hasRoom(length: number): boolean {
  saveMemory();
  try {
    localStorage.setItem(ROOM_KEY, " ".repeat(length + SPARE_ROOM));
    return true;
  } catch {
    return false;
  } finally {
    remove(ROOM_KEY);
  }
}

function keysWithPrefix(prefix: string): string[] {
  const keys = new Set(memory.keys());
  try {
    for (let i = 0; i < localStorage.length; i++)
      keys.add(localStorage.key(i)!);
  } catch {
    /* storage is off */
  }
  return [...keys].filter((key) => key.startsWith(prefix));
}

const userPrefix = (userId: string) => `${PREFIX}${userId}:`;
const rideKey = (userId: string, rideId: string) =>
  `${userPrefix(userId)}ride:${rideId}`;
const unsentPrefix = (userId: string) => `${userPrefix(userId)}unsent:`;
const editKey = (userId: string, rideId: string, idx: number, field: Field) =>
  `${unsentPrefix(userId)}${rideId}:${idx}:${field}`;
const strayPrefix = (userId: string) => `${userPrefix(userId)}stray:`;

const time = (iso: string) => Date.parse(iso);

// ── Rides ──

/** The ride if it is one, without damaged check-ins; otherwise null. */
function asRide(value: unknown, rideId?: string): RideDto | null {
  const ride = value as RideDto | null;
  if (
    typeof ride?.id !== "string" ||
    (rideId !== undefined && ride.id !== rideId) ||
    typeof ride.plan_id !== "string" ||
    ride.snapshot?.schemaVersion !== 1 ||
    !Array.isArray(ride.snapshot.checkpoints) ||
    !Array.isArray(ride.checkins)
  ) {
    return null;
  }
  const isRow = (row: CheckinDto | null) =>
    Number.isInteger(row?.checkpoint_idx);
  return ride.checkins.every(isRow)
    ? ride
    : { ...ride, checkins: ride.checkins.filter(isRow) };
}

function readRide(userId: string, rideId: string): StoredRide | null {
  const stored = read<StoredRide>(rideKey(userId, rideId));
  const ride = asRide(stored?.ride, rideId);
  return stored && ride && { ...stored, ride };
}

function writeRide(userId: string, ride: RideDto): void {
  const key = rideKey(userId, ride.id);
  const at = Math.max(Date.now(), (read(key)?.at ?? 0) + 1);
  const stored: StoredRide = { at, ride };
  write(key, stored);
}

function storedRides(userId: string): StoredRide[] {
  const prefix = rideKey(userId, "");
  return keysWithPrefix(prefix)
    .map((key) => readRide(userId, key.slice(prefix.length)))
    .filter((stored) => stored !== null);
}

function summaryOf(ride: RideDto): RideSummaryDto {
  const summary: Partial<RideDto> = { ...ride };
  delete summary.snapshot;
  delete summary.checkins;
  return summary as RideSummaryDto;
}

/** Whether `a` was changed later than `b`. */
const isNewer = (a: { updated_at: string }, b: { updated_at: string }) =>
  time(a.updated_at) > time(b.updated_at);

/**
 * The server's ride with anything newer that is already known here. A row
 * missing from it was cleared, unless the ride was read before that row was
 * saved: a change to a row also moves the ride's `updated_at`.
 */
function mergeRide(known: RideDto | undefined, ride: RideDto): RideDto {
  if (!known) return ride;
  // An answer from before a change of plan that is already known here.
  if (known.revision > ride.revision) return known;
  const rows = new Map(ride.checkins.map((row) => [row.checkpoint_idx, row]));
  for (const row of known.checkins) {
    if (isNewer(row, rows.get(row.checkpoint_idx) ?? ride)) {
      rows.set(row.checkpoint_idx, row);
    }
  }
  const summary = isNewer(known, ride) ? summaryOf(known) : ride;
  const { revision, checkpoint_count } = ride;
  return {
    ...ride,
    ...summary,
    revision,
    checkpoint_count,
    checkins: [...rows.values()],
  };
}

/** Takes in the server's copy of a ride, and moves unsent times with it. */
function adoptRide(userId: string, ride: RideDto): void {
  const merged = mergeRide(readRide(userId, ride.id)?.ride, ride);
  writeRide(userId, merged);
  moveEdits(userId, merged);
}

/** Drops finished rides last stored before then, never one with unsent times. */
function pruneRides(maxAgeMs: number): void {
  const cutoff = Date.now() - maxAgeMs;
  for (const key of keysWithPrefix(PREFIX)) {
    const [userId, kind, rideId] = key.slice(PREFIX.length).split(":");
    const stored = kind === "ride" ? readRide(userId, rideId) : null;
    if (
      stored?.ride.finished_at &&
      stored.at <= cutoff &&
      !users.get(userId)?.channels.get(rideId)?.viewers &&
      unsentEdits(userId, rideId).length === 0 &&
      strays(userId, rideId).length === 0
    ) {
      remove(key);
    }
  }
}

// ── Outbox: one record per field of a checkpoint ──

const FIELDS = { arrivedAt: "arrived_at", departedAt: "departed_at" } as const;
type Field = keyof typeof FIELDS;

interface Edit extends StoredEdit {
  key: string;
  rideId: string;
  idx: number;
  field: Field;
}

/** Unsent edits, oldest first. */
function unsentEdits(userId: string, rideId?: string): Edit[] {
  const prefix = unsentPrefix(userId);
  const edits: Edit[] = [];
  for (const key of keysWithPrefix(rideId ? `${prefix}${rideId}:` : prefix)) {
    const [ride, idx, field] = key.slice(prefix.length).split(":");
    const edit = read<StoredEdit>(key);
    if (edit?.place && field in FIELDS) {
      edits.push({
        ...edit,
        value: edit.value ?? null,
        key,
        rideId: ride,
        idx: Number(idx),
        field: field as Field,
      });
    }
  }
  return edits.sort((a, b) => a.at - b.at);
}

/**
 * The time of a new edit. Later than any before it on this device, even if the
 * clock went back, and than the row it changes, so it beats what the rider saw.
 */
function nextEditTime(row: CheckinDto | undefined): number {
  const at = Math.max(
    Date.now(),
    (read(CLOCK_KEY)?.at ?? 0) + 1,
    (row && time(row.updated_at) + 1) || 0,
  );
  write(CLOCK_KEY, { at });
  return at;
}

/** Gives unsent edits the numbers that their places have in this ride. */
function moveEdits(userId: string, { id, revision, snapshot }: RideDto): void {
  const edits = unsentEdits(userId, id);
  if (edits.every((edit) => edit.revision === revision)) return;
  const moved = new Map<string, StoredEdit>();
  for (const edit of edits) {
    const { at, value, planId, field } = edit;
    const idx =
      edit.revision === revision
        ? edit.idx
        : findPlace(snapshot, edit.place, edit.idx);
    if (idx === null) setAside(userId, id, edit);
    // A place that has become the finish has no departure.
    else if (field === "arrivedAt" || idx < snapshot.checkpoints.length - 1) {
      const place = placeOf(snapshot, idx);
      moved.set(editKey(userId, id, idx, field), {
        at,
        value,
        planId,
        revision,
        place,
      });
    }
  }
  for (const [key, edit] of moved) write(key, edit);
  for (const { key } of edits) if (!moved.has(key)) remove(key);
}

// ── Strays: times whose place is gone from the ride ──

interface Stray extends StoredStray {
  key: string;
}

function strays(userId: string, rideId?: string): Stray[] {
  const prefix = strayPrefix(userId);
  return keysWithPrefix(rideId ? `${prefix}${rideId}:` : prefix)
    .map((key) => ({ ...read<StoredStray>(key)!, key }))
    .filter((stray) => stray.place && (stray.arrivedAt || stray.departedAt))
    .sort((a, b) => a.place.km - b.place.km);
}

/** Keeps an edit's time with the ride, off the checkpoints. */
function setAside(userId: string, rideId: string, edit: Edit): void {
  const { place, field, value, at } = edit;
  if (!value) return; // It cleared a time that is gone anyway.
  const key = `${strayPrefix(userId)}${rideId}:${place.kind}@${place.km.toFixed(2)}`;
  const known = read<StoredStray>(key);
  const stray: StoredStray = {
    arrivedAt: known?.arrivedAt ?? null,
    departedAt: known?.departedAt ?? null,
    [field]: value,
    place,
    at: Math.max(at, known?.at ?? 0),
  };
  write(key, stray);
}

const forgottenAt = () => read(FORGOTTEN_KEY)?.at ?? 0;

/** Tells later whether rides were forgotten since now, in any tab. */
function signOutCheck(): () => boolean {
  const before = forgottenAt();
  return () => forgottenAt() !== before;
}

// ── Change notices ──

let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

/** For useSyncExternalStore, with storeVersion as the snapshot. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function storeVersion(): number {
  return version;
}

// ── Request errors ──

interface RequestError {
  name?: string;
  response?: { status?: number; data?: { detail?: unknown } };
}

const statusOf = (err: unknown) =>
  (err as RequestError | null)?.response?.status;
const detailOf = (err: unknown) =>
  (err as RequestError | null)?.response?.data?.detail;
const isUnsent = (err: unknown) =>
  (err as RequestError | null)?.name === "RideAuthError";

/** Other 404s come from a proxy, or a server without these routes. */
function isGone(err: unknown): boolean {
  return statusOf(err) === 404 && detailOf(err) === "Ride not found";
}

/** The `code` in a refusal, e.g. "ride_exists". */
export function refusalCode(err: unknown): string | null {
  const detail = detailOf(err) as { code?: unknown } | null | undefined;
  return statusOf(err) === 409 && typeof detail?.code === "string"
    ? detail.code
    : null;
}

/** The ride changed with its plan, and the checkpoint isn't where it was. */
function isMoved(err: unknown, revision: number): boolean {
  const detail = detailOf(err) as { revision?: unknown } | null | undefined;
  // Only a later one has news. Loading for any other would go round in circles.
  return (
    refusalCode(err) === "ride_changed" && Number(detail?.revision) > revision
  );
}

/** Nothing was decided: no answer, no session, or a server that is struggling. */
function isTemporary(err: unknown): boolean {
  const status = statusOf(err);
  return (
    status === undefined ||
    status < 400 ||
    status >= 500 ||
    [401, 408, 429].includes(status) ||
    (status === 404 && !isGone(err))
  );
}

/** The request went out, but nothing says whether the server acted on it. */
function mayHaveArrived(err: unknown): boolean {
  const status = statusOf(err);
  // 502 and 504 come from the proxy in front of the server.
  return (
    !isUnsent(err) && (status === undefined || status === 502 || status === 504)
  );
}

/** The reason in a FastAPI error: a string, or a list of {loc, msg}. */
function serverDetail(err: unknown): string | null {
  const detail = detailOf(err);
  if (typeof detail === "string") return detail.trim() || null;
  if (!Array.isArray(detail)) return null;
  const messages = detail
    .map((item: { msg?: unknown } | null) => item?.msg)
    .filter((msg): msg is string => typeof msg === "string" && msg !== "")
    .map((msg) => msg.replace(/^Value error, /, ""));
  return [...new Set(messages)].join("; ") || null;
}

/** `failed` is a sentence without its full stop, e.g. "Couldn't rename the ride". */
function errorMessage(err: unknown, failed: string): string {
  const status = statusOf(err);
  if (status === 401 || isUnsent(err)) {
    return `${failed}. Your sign-in couldn't be confirmed. Check your connection, or sign in again.`;
  }
  if (status === undefined) {
    return `${failed}. Check your connection and try again.`;
  }
  if (status === 403)
    return `${failed}. Realtime isn't turned on for this account.`;
  if (isGone(err)) return `${failed}. This ride is no longer on the server.`;
  if (isTemporary(err)) {
    return `${failed}. The server isn't responding properly. Try again in a minute.`;
  }
  const detail = serverDetail(err);
  return detail ? `${failed}: ${detail}` : `${failed}. The server refused it.`;
}

// ── Sync ──

/** Sends one ride's outbox and loads the ride while it is on screen. */
class RideChannel {
  viewers = 0;
  sending = false;
  loadError: { message: string; temporary: boolean } | null = null;
  /** Edits the server refused, by key. A reload of the page tries them again. */
  readonly refused = new Map<string, { at: number; message: string }>();
  /** Stays set until a load succeeds, or can't. */
  private needsLoad = false;
  /** Load even if nobody is looking: unsent times wait for the new numbers. */
  private mustLoad = false;
  private loading = false;
  /** A time was saved with no copy of the ride here to note it in. */
  private savedUnseen = false;
  private loadedAt = 0;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly user: UserSync,
    private readonly rideId: string,
  ) {}

  /** Why the server refused this edit, if it did. */
  refusal(edit: Edit): string | undefined {
    const refusal = this.refused.get(edit.key);
    return refusal?.at === edit.at ? refusal.message : undefined;
  }

  view(): void {
    this.viewers++;
    this.needsLoad = true;
    this.run();
  }

  /** The connection may be back, or the rider is. */
  wake(): void {
    if (this.loadError || Date.now() - this.loadedAt > REFRESH_AFTER_MS) {
      this.needsLoad = true;
    }
    this.run();
  }

  retry(): void {
    this.refused.clear();
    this.loadError = null;
    this.needsLoad = true;
    notify();
    this.run();
  }

  /** What is shown has been replaced on the server. */
  reload(): void {
    this.needsLoad = true;
    this.run();
  }

  /**
   * Loads the ride though nobody asked for it. One try, and a failure shows
   * nowhere unless the ride was opened meanwhile.
   */
  loadAhead(): Promise<void> {
    return this.load(true);
  }

  forget(): void {
    this.stop();
    this.mustLoad = false;
    this.refused.clear();
    this.loadError = null;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.failures = 0;
  }

  run(): void {
    this.stop();
    this.start();
  }

  /** Tries later, unless a try is already planned. */
  runLater(): void {
    if (this.timer !== undefined || !this.user.active) return;
    const last = RETRY_DELAYS_MS.length - 1;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.start();
    }, RETRY_DELAYS_MS[Math.min(this.failures++, last)]);
  }

  private start(): void {
    void this.send();
    void this.load();
  }

  private async send(): Promise<void> {
    if (this.sending) return;
    saveMemory();
    const tried = new Set<string>();
    const id = (edit: Edit) => `${edit.key}@${edit.at}`;
    let failed = false;
    while (this.user.active) {
      const waiting = unsentEdits(this.user.id, this.rideId).filter(
        (edit) => !tried.has(id(edit)) && !this.refusal(edit),
      );
      if (waiting.length === 0) break;
      // Both fields of one edit go together.
      const { idx, at } = waiting[0];
      const edits = waiting.filter(
        (edit) => edit.idx === idx && edit.at === at,
      );
      for (const edit of edits) tried.add(id(edit));
      if (!this.sending) {
        this.sending = true;
        notify();
      }
      try {
        await this.put(idx, at, edits);
      } catch (err) {
        if (isMoved(err, edits[0].revision)) {
          this.needsLoad = this.mustLoad = true;
          break;
        }
        if (!isTemporary(err)) {
          this.refuse(err, edits);
          continue;
        }
        failed = true;
        // One bad checkpoint shouldn't hold up the rest, but these are not
        // about the checkpoint.
        if ([undefined, 401, 429].includes(statusOf(err))) break;
      }
    }
    this.sending = false;
    if (failed) this.runLater();
    if (this.mustLoad) void this.load();
    notify();
  }

  private async put(idx: number, at: number, edits: Edit[]): Promise<void> {
    const { user, rideId } = this;
    const { revision, place } = edits[0];
    const edit: CheckinEdit = {
      at: new Date(at).toISOString(),
      revision,
      place: { kind: place.kind, km: place.km },
    };
    for (const { field, value } of edits) edit[FIELDS[field]] = value;
    const row = await putCheckin(rideId, idx, edit, { userId: user.id });
    // A sign-in page or proxy can answer 200 without saving anything.
    if (row?.checkpoint_idx !== idx) {
      throw new Error("Unexpected answer to a logged time.");
    }
    // The answer can hold a later edit from another device. A cleared row is
    // kept too, so a ride read before the clear doesn't bring the time back.
    const ride = readRide(user.id, rideId)?.ride;
    const known = ride?.checkins.find((r) => r.checkpoint_idx === idx);
    if (!ride) this.savedUnseen = true;
    else if (!known || !isNewer(known, row)) {
      const others = ride.checkins.filter((r) => r !== known);
      writeRide(user.id, { ...ride, checkins: [...others, row] });
    }
    for (const { key } of edits) remove(key, at);
    notify();
  }

  private refuse(err: unknown, edits: Edit[]): void {
    const gone = isGone(err);
    const message = gone
      ? GONE_MESSAGE
      : errorMessage(err, "The server didn't accept a logged time");
    // With the ride gone, the rest would only be refused one by one.
    const all = gone ? unsentEdits(this.user.id, this.rideId) : edits;
    for (const { key, at } of all) this.refused.set(key, { at, message });
    notify();
  }

  /** Someone is looking, or unsent times wait for it. */
  private get wanted(): boolean {
    return this.needsLoad && (this.viewers > 0 || this.mustLoad);
  }

  private async load(ahead = false): Promise<void> {
    const { user, rideId } = this;
    if (this.loading || !(ahead || this.wanted)) return;
    if (!user.active || user.deleted.has(rideId)) return;
    this.loading = true;
    this.savedUnseen = false;
    const signedOut = signOutCheck();
    // Signed out or deleted meanwhile, or too old to include a time just saved.
    const dropped = () =>
      signedOut() ||
      !user.active ||
      user.deleted.has(rideId) ||
      this.savedUnseen;
    try {
      const ride = asRide(await getRide(rideId, { userId: user.id }), rideId);
      if (!ride) throw new Error("Unexpected answer for a ride.");
      if (dropped()) return;
      // Nothing is given up for a ride that nobody has opened.
      if (
        !this.wanted &&
        !readRide(user.id, rideId) &&
        !hasRoom(JSON.stringify(ride).length)
      ) {
        return;
      }
      adoptRide(user.id, ride);
      this.needsLoad = this.mustLoad = false;
      this.loadError = null;
      this.loadedAt = Date.now();
      this.refused.clear();
      void this.send();
    } catch (err) {
      if (dropped() || !this.wanted) return;
      const temporary = isTemporary(err);
      const message =
        isGone(err) && readRide(user.id, rideId)
          ? GONE_MESSAGE
          : errorMessage(err, "Couldn't load this ride");
      this.loadError = { message, temporary };
      this.needsLoad = temporary;
      if (temporary) this.runLater();
      else this.mustLoad = false;
    } finally {
      this.loading = false;
      notify();
      // Dropped, but still wanted.
      if ((this.needsLoad || ahead) && dropped()) await this.load(ahead);
    }
  }
}

class UserSync {
  readonly channels = new Map<string, RideChannel>();
  /** Deleted from this page, so an older answer can't bring them back. */
  readonly deleted = new Set<string>();
  list: RideSummaryDto[] | null = null;
  listedAt = 0;
  private listing: Promise<void> | null = null;
  listError: unknown = null;
  listViewers = 0;
  /** Nobody waits for the load that is under way, so its failure isn't shown. */
  private listingQuietly = false;
  private listTimer: ReturnType<typeof setTimeout> | undefined;
  /** Providers that keep rides in sync while no ride or list is on screen. */
  private keepers = 0;
  private loadingAhead = false;
  /** Mounted hooks and providers. Nothing is sent or timed at zero. */
  private holds = 0;
  /** forgottenAt for this session. A sign-out in any tab moves it on, and
   *  what is still on screen then isn't fetched again. */
  private session = forgottenAt();

  constructor(readonly id: string) {}

  get active(): boolean {
    return this.holds > 0 && this.session === forgottenAt();
  }

  hold(): () => void {
    startPage();
    this.holds++;
    this.sendAll();
    return () => {
      if (--this.holds > 0) return;
      for (const channel of this.channels.values()) channel.stop();
    };
  }

  /** A hold that also keeps the list, and copies of unfinished rides, fresh. */
  keep(): () => void {
    const release = this.hold();
    this.keepers++;
    this.loadListSoon();
    return () => {
      if (--this.keepers === 0) {
        clearTimeout(this.listTimer);
        this.listTimer = undefined;
      }
      release();
    };
  }

  channel(rideId: string): RideChannel {
    let channel = this.channels.get(rideId);
    if (!channel) {
      channel = new RideChannel(this, rideId);
      this.channels.set(rideId, channel);
    }
    return channel;
  }

  sendAll(): void {
    const rideIds = new Set(unsentEdits(this.id).map((edit) => edit.rideId));
    for (const rideId of rideIds) this.channel(rideId).run();
  }

  wake(): void {
    this.sendAll();
    for (const channel of this.channels.values()) channel.wake();
    if (this.listViewers === 0) this.loadListSoon();
    else if (this.listIsOld) void this.loadList();
  }

  private get listIsOld(): boolean {
    return (
      !this.list ||
      !!this.listError ||
      Date.now() - this.listedAt > REFRESH_AFTER_MS
    );
  }

  private loadListSoon(): void {
    if (this.keepers === 0 || this.listTimer !== undefined) return;
    this.listTimer = setTimeout(() => {
      this.listTimer = undefined;
      if (this.listIsOld) void this.loadList(true);
    }, LIST_DELAY_MS);
  }

  /** There is a session, or an answer about access. */
  signedIn(): void {
    this.session = forgottenAt();
    for (const channel of this.channels.values()) channel.refused.clear();
    this.wake();
  }

  forget(): void {
    this.list = null;
    this.listError = null;
    for (const channel of this.channels.values()) channel.forget();
  }

  get listLoading(): boolean {
    return this.listing !== null;
  }

  /** Loads the list, or waits for the load that is under way. */
  loadList(quietly = false): Promise<void> {
    if (!quietly) this.listingQuietly = false;
    if (!this.listing) {
      if (!this.active) return Promise.resolve();
      this.listingQuietly = quietly;
      this.listing = this.fetchList().finally(() => {
        this.listing = null;
        notify();
      });
      notify();
    }
    return this.listing;
  }

  private async fetchList(): Promise<void> {
    const startedAt = Date.now();
    const signedOut = signOutCheck();
    const dropped = () => signedOut() || !this.active;
    try {
      const rides = await listRides({ userId: this.id });
      if (!Array.isArray(rides))
        throw new Error("Unexpected answer for rides.");
      if (dropped()) return;
      const before = new Map(this.list?.map((ride) => [ride.id, ride]));
      this.list = rides.map((ride) => {
        const known = before.get(ride.id);
        return known && isNewer(known, ride) ? known : ride;
      });
      this.listedAt = startedAt;
      this.listError = null;
      const listed = new Map(rides.map((ride) => [ride.id, ride]));
      // Times logged in a ride that was erased on another device go to the
      // plan's new ride, if it has one, for the rider to look at.
      for (const edit of unsentEdits(this.id)) {
        const next = rides.find((ride) => ride.plan_id === edit.planId);
        if (listed.has(edit.rideId) || edit.at >= startedAt || !next) continue;
        setAside(this.id, next.id, edit);
        remove(edit.key, edit.at);
      }
      for (const { ride, at } of storedRides(this.id)) {
        const summary = listed.get(ride.id);
        if (summary) this.take(summary, ride);
        // Deleted on another device. Unsent times and an open ride stay.
        else if (
          at < startedAt &&
          !this.channels.get(ride.id)?.viewers &&
          unsentEdits(this.id, ride.id).length === 0
        ) {
          remove(rideKey(this.id, ride.id));
        }
      }
      void this.loadAhead();
    } catch (err) {
      if (!dropped() && !this.listingQuietly) this.listError = err;
    }
  }

  /**
   * Loads unfinished rides that aren't on this device, or have other
   * checkpoints by now, one after the other. What fails waits for the next list.
   */
  private async loadAhead(): Promise<void> {
    if (this.loadingAhead) return;
    this.loadingAhead = true;
    const tried = new Set<string>();
    while (this.active) {
      // Looked up each time, as a ride may be finished or opened meanwhile.
      const next = this.list?.find(
        ({ id, finished_at, revision }) =>
          !tried.has(id) &&
          !finished_at &&
          !this.deleted.has(id) &&
          (readRide(this.id, id)?.ride.revision ?? -1) < revision,
      );
      if (!next) break;
      tried.add(next.id);
      await this.channel(next.id).loadAhead();
    }
    this.loadingAhead = false;
  }

  /** Takes in a ride's name and finish time, if they are news. */
  note(summary: RideSummaryDto): void {
    const newest = (ride: RideSummaryDto) =>
      ride.id === summary.id && !isNewer(ride, summary) ? summary : ride;
    this.list = this.list?.map(newest) ?? null;
    const ride = readRide(this.id, summary.id)?.ride;
    if (ride) this.take(summary, ride);
  }

  private take(summary: RideSummaryDto, ride: RideDto): void {
    if (isNewer(ride, summary)) return;
    if (summary.revision !== ride.revision) {
      // It has other checkpoints now, which a summary doesn't hold.
      if (this.channels.get(ride.id)?.viewers) this.channel(ride.id).reload();
    } else if (
      summary.updated_at !== ride.updated_at ||
      summary.finished_at !== ride.finished_at ||
      summary.name !== ride.name
    ) {
      writeRide(this.id, { ...ride, ...summary });
    }
  }
}

const users = new Map<string, UserSync>();

function userSync(userId: string): UserSync {
  let user = users.get(userId);
  if (!user) {
    user = new UserSync(userId);
    users.set(userId, user);
  }
  return user;
}

// ── Page events ──

function wakeActiveUsers(): void {
  for (const user of users.values()) if (user.active) user.wake();
}

function onVisibilityChange(): void {
  if (document.visibilityState === "visible") wakeActiveUsers();
}

/** Another tab changed something. */
function onStorage({ key, newValue }: StorageEvent): void {
  if (key !== null && !key.startsWith(PREFIX)) return;
  for (const user of users.values()) {
    if (key === FORGOTTEN_KEY) user.forget();
    // That tab sends it. This one follows up in case it was closed first.
    const prefix = unsentPrefix(user.id);
    if (newValue && key?.startsWith(prefix)) {
      user.channel(key.slice(prefix.length).split(":")[0]).runLater();
    }
  }
  notify();
}

let pageStarted = false;

/** Once per page. The listeners do nothing for a user with no holds. */
function startPage(): void {
  if (pageStarted) return;
  pageStarted = true;
  for (const key of keysWithPrefix(OLD_PREFIX)) remove(key);
  pruneRides(KEEP_FINISHED_MS);
  window.addEventListener("online", wakeActiveUsers);
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", onVisibilityChange);
}

// ── Views ──

/** What the rider sees: the server's rows with unsent edits on top. */
function mergedCheckins(ride: RideDto | undefined, edits: Edit[]): Checkins {
  const checkins: Checkins = {};
  for (const row of ride?.checkins ?? []) {
    checkins[row.checkpoint_idx] = {
      arrivedAt: row.arrived_at ?? null,
      departedAt: row.departed_at ?? null,
    };
  }
  for (const { idx, field, value } of edits) {
    checkins[idx] = {
      ...(checkins[idx] ?? { arrivedAt: null, departedAt: null }),
      [field]: value,
    };
  }
  for (const [idx, { arrivedAt, departedAt }] of Object.entries(checkins)) {
    if (!arrivedAt && !departedAt) delete checkins[Number(idx)];
  }
  return checkins;
}

/** Times logged at a place that isn't in the ride any more. */
export interface StrayTime extends Checkin {
  key: string;
  place: Place;
  /** A checkpoint close by with no time yet, where the rider can use them. */
  nearIdx: number | null;
}

/** Further apart than this, one place's time says nothing about the other. */
const NEAR_KM = 16;

function nearestUnlogged(
  { snapshot }: RideDto,
  checkins: Checkins,
  stray: Stray,
): number | null {
  const last = snapshot.checkpoints.length - 1;
  let best: number | null = null;
  let bestKm = NEAR_KM;
  snapshot.checkpoints.forEach((_, idx) => {
    const usable =
      idx === 0
        ? stray.place.kind === "start"
        : stray.place.kind !== "start" && (stray.arrivedAt || idx < last);
    const km = Math.abs(placeOf(snapshot, idx).km - stray.place.km);
    if (usable && !checkins[idx] && km <= bestKm) [best, bestKm] = [idx, km];
  });
  return best;
}

export interface RideView {
  ride: RideDto | null;
  checkins: Checkins;
  strays: StrayTime[];
  loading: boolean;
  error: string | null;
  sync: SyncState;
}

function syncState(channel: RideChannel | undefined, edits: Edit[]): SyncState {
  if (edits.length === 0) return { kind: "synced" };
  const refusals = edits
    .map((edit) => channel?.refusal(edit))
    .filter((m) => m !== undefined);
  const lost = edits.some((edit) => memory.has(edit.key))
    ? { memoryOnly: true }
    : {};
  if (channel?.sending && refusals.length < edits.length) {
    return { kind: "sending", count: edits.length, ...lost };
  }
  if (refusals.length > 0) {
    const message = refusals[refusals.length - 1];
    return { kind: "error", count: refusals.length, message, ...lost };
  }
  return { kind: "pending", count: edits.length, ...lost };
}

export function rideView(userId: string, rideId: string): RideView {
  const channel = users.get(userId)?.channels.get(rideId);
  const ride = readRide(userId, rideId)?.ride;
  const edits = unsentEdits(userId, rideId);
  const loadError = channel?.loadError;
  const checkins = mergedCheckins(ride, edits);
  return {
    ride: ride ?? null,
    checkins,
    strays: ride
      ? strays(userId, rideId).map((stray) => ({
          ...stray,
          nearIdx: nearestUnlogged(ride, checkins, stray),
        }))
      : [],
    loading: !ride && !loadError,
    // Without a signal the local copy is all there is, and that is fine.
    error:
      loadError && (!ride || !loadError.temporary) ? loadError.message : null,
    sync: syncState(channel, edits),
  };
}

export interface RideListView {
  rides: RideSummaryDto[] | null;
  loading: boolean;
  error: string | null;
}

export function rideListView(userId: string): RideListView {
  const user = users.get(userId);
  const list = user?.list;
  const rides = new Map(list?.map((ride) => [ride.id, ride]));
  for (const { ride, at } of storedRides(userId)) {
    const edits = unsentEdits(userId, ride.id);
    const listed = rides.get(ride.id);
    // Off the list, a ride still shows if it is newer than the list, or while
    // it holds times the server lacks.
    const isNew = !list || at >= user!.listedAt;
    if (!listed && !isNew && edits.length === 0) continue;
    // The list's count is right unless a time was saved or logged after it.
    const saved = ride.checkins.some((row) => listed && isNewer(row, listed));
    if (listed && !saved && edits.length === 0) continue;
    const logged_count = Object.keys(mergedCheckins(ride, edits)).length;
    rides.set(ride.id, { ...(listed ?? summaryOf(ride)), logged_count });
  }
  for (const id of user?.deleted ?? []) rides.delete(id);

  const sorted = [...rides.values()].sort(
    (a, b) =>
      Number(a.finished_at !== null) - Number(b.finished_at !== null) ||
      time(b.created_at) - time(a.created_at),
  );
  let error: string | null = null;
  if (user?.listError) {
    error = errorMessage(user.listError, "Couldn't load your rides");
    if (isTemporary(user.listError) && sorted.length > 0) {
      error = list
        ? "Can't reach the server. This list may be out of date."
        : "Can't reach the server. Showing the rides saved on this device.";
    }
  }
  return {
    rides: list || sorted.length > 0 ? sorted : null,
    loading: user?.listLoading ?? false,
    error,
  };
}

export interface PlanRideView {
  /** The plan's ride, or null if it has none, or none is known yet. */
  ride: RideSummaryDto | null;
  /** Whether the server has said which rides there are. */
  known: boolean;
  /** Unfinished rides of other plans, newest first. */
  others: RideSummaryDto[];
  loading: boolean;
  error: string | null;
}

/** Which ride belongs to the plan that is open. */
export function planRideView(
  userId: string,
  planId: string | null,
): PlanRideView {
  const { rides, loading, error } = rideListView(userId);
  const listed = new Set(users.get(userId)?.list?.map((ride) => ride.id));
  // One that was erased elsewhere can linger here while it has unsent times.
  const mine = rides?.filter((ride) => ride.plan_id === planId) ?? [];
  return {
    ride: mine.find((ride) => listed.has(ride.id)) ?? mine[0] ?? null,
    known: !!users.get(userId)?.list,
    others:
      rides?.filter((ride) => ride.plan_id !== planId && !ride.finished_at) ??
      [],
    loading,
    error,
  };
}

// ── Actions ──

/**
 * Sends this user's logged times until released, whatever is on screen, and
 * keeps copies of unfinished rides here for when there is no signal.
 */
export function keepRidesSynced(userId: string): () => void {
  return userSync(userId).keep();
}

/**
 * The user has a session, or their access was confirmed. Tries again what was
 * waiting for that, and allows loading after a sign-out.
 */
export function wakeRides(userId: string): void {
  users.get(userId)?.signedIn();
}

export function watchRide(userId: string, rideId: string): () => void {
  const user = userSync(userId);
  const release = user.hold();
  const channel = user.channel(rideId);
  channel.view();
  return () => {
    channel.viewers--;
    release();
  };
}

export function watchRideList(userId: string): () => void {
  const user = userSync(userId);
  const release = user.hold();
  user.listViewers++;
  void user.loadList();
  return () => {
    user.listViewers--;
    release();
  };
}

export function refreshRides(userId: string): Promise<void> {
  const user = userSync(userId);
  user.sendAll();
  return user.loadList();
}

/** The ride as it is on the server now, or null if it is gone. */
export async function fetchRide(
  userId: string,
  rideId: string,
): Promise<RideView | null> {
  const signedOut = signOutCheck();
  try {
    const ride = asRide(await getRide(rideId, { userId }), rideId);
    if (!ride || signedOut()) throw new Error("Unexpected answer for a ride.");
    tookRide(userId, ride);
    return rideView(userId, rideId);
  } catch (err) {
    if (isGone(err)) return null;
    throw err;
  }
}

/** The server answered with this ride, e.g. after its plan was saved. */
export function tookRide(userId: string, ride: RideDto): void {
  adoptRide(userId, ride);
  notify();
  userSync(userId).channel(ride.id).run();
}

function sameInstant(a: string | null, b: string | null): boolean {
  return a === null || b === null ? a === b : time(a) === time(b);
}

/**
 * Logs a checkpoint's times, or clears them with null. Only what differs from
 * what the rider sees is an edit. Never needs a signal.
 */
export function logCheckin(
  userId: string,
  rideId: string,
  idx: number,
  checkin: Checkin | null,
): void {
  const channel = userSync(userId).channel(rideId);
  const ride = readRide(userId, rideId)?.ride;
  if (!ride?.snapshot.checkpoints[idx]) return; // It isn't on screen either.
  const { plan_id: planId, revision, snapshot } = ride;
  // Named as on screen, in case it has to be shown on its own later.
  const place = placeOf(withPlaceNames(snapshot), idx);
  const seen = mergedCheckins(ride, unsentEdits(userId, rideId))[idx];
  let at: number | undefined;
  for (const field of Object.keys(FIELDS) as Field[]) {
    const key = editKey(userId, rideId, idx, field);
    const value = checkin?.[field] || null;
    // Saving a refused time again is a new try.
    channel.refused.delete(key);
    if (sameInstant(value, seen?.[field] ?? null)) continue;
    at ??= nextEditTime(
      ride.checkins.find((row) => row.checkpoint_idx === idx),
    );
    const edit: StoredEdit = { at, value, planId, revision, place };
    write(key, edit);
  }
  notify();
  channel.run();
}

export function discardStray(key: string): void {
  remove(key);
  notify();
}

/** Uses a stray's times at another checkpoint, which has none. */
export function takeStray(
  userId: string,
  rideId: string,
  key: string,
  idx: number,
): void {
  const stray = read<StoredStray>(key);
  const last =
    (readRide(userId, rideId)?.ride.snapshot.checkpoints.length ?? 0) - 1;
  if (!stray || idx > last) return;
  logCheckin(userId, rideId, idx, {
    arrivedAt: stray.arrivedAt,
    departedAt: idx === last ? null : stray.departedAt,
  });
  discardStray(key);
}

export function retryRide(userId: string, rideId: string): void {
  userSync(userId).channel(rideId).retry();
}

/** Starts the plan's ride. Rejects with a message if it has one already. */
export async function startRide(
  userId: string,
  planId: string,
  snapshot: RideSnapshot,
): Promise<void> {
  const failed = "Couldn't start the ride";
  const signedOut = signOutCheck();
  if (navigator.onLine === false) {
    throw new Error(
      `${failed}. Starting one needs a connection, and this device is offline.`,
    );
  }
  try {
    const ride = asRide(
      await createRide({ plan_id: planId, snapshot }, { userId }),
    );
    if (!ride) throw new Error("Unexpected answer to a new ride.");
    if (!signedOut()) writeRide(userId, ride);
    notify();
  } catch (err) {
    const exists = refusalCode(err) === "ride_exists";
    if (!exists && !mayHaveArrived(err)) {
      throw new Error(
        detailOf(err) === "Race plan not found"
          ? `${failed}. This plan is no longer on the server. Save it again first.`
          : errorMessage(err, failed),
      );
    }
    await refreshRides(userId);
    if (exists) {
      throw new Error(
        "This plan already has a ride, perhaps started on another device. Close this to see it.",
      );
    }
    // It may have been created after all.
    if (planRideView(userId, planId).ride) return;
    throw new Error(
      `${failed}. The server didn't answer. Try again in a minute.`,
    );
  }
}

function needConnection(failed: string): void {
  if (navigator.onLine === false) throw new Error(errorMessage(null, failed));
}

async function changeRide(
  userId: string,
  rideId: string,
  finished: boolean,
  failed: string,
): Promise<void> {
  needConnection(failed);
  const signedOut = signOutCheck();
  const note = (summary: RideSummaryDto) => {
    if (!signedOut()) userSync(userId).note(summary);
    notify();
  };
  try {
    const summary = await patchRide(rideId, { finished }, { userId });
    if (summary?.id !== rideId)
      throw new Error("Unexpected answer for a ride.");
    note(summary);
  } catch (err) {
    if (!mayHaveArrived(err)) throw new Error(errorMessage(err, failed));
    // It may have worked, so look.
    const answer = await getRide(rideId, { userId }).catch(() => null);
    const ride = asRide(answer, rideId);
    if (!ride) {
      throw new Error(
        "The server didn't answer, so this may have gone through anyway. Check the ride again when you have a connection.",
      );
    }
    note(summaryOf(ride));
    if ((ride.finished_at !== null) !== finished) {
      throw new Error(
        `${failed}. The server didn't answer in time. Try again.`,
      );
    }
  }
}

export function setRideFinished(
  userId: string,
  rideId: string,
  finished: boolean,
): Promise<void> {
  const failed = finished
    ? "Couldn't finish the ride"
    : "Couldn't reopen the ride";
  return changeRide(userId, rideId, finished, failed);
}

/** Deletes the ride on the server, then every trace of it here. */
export async function removeRide(
  userId: string,
  rideId: string,
): Promise<void> {
  const failed = "Couldn't delete the ride";
  needConnection(failed);
  try {
    await deleteRideRequest(rideId, { userId });
  } catch (err) {
    if (!isGone(err)) throw new Error(errorMessage(err, failed));
  }
  droppedRide(userId, rideId);
}

/** The ride was deleted on the server, e.g. with its plan. */
export function droppedRide(userId: string, rideId: string): void {
  const user = userSync(userId);
  user.deleted.add(rideId);
  user.channel(rideId).loadError = {
    message: "This ride was deleted.",
    temporary: false,
  };
  for (const { key } of unsentEdits(userId, rideId)) remove(key);
  for (const { key } of strays(userId, rideId)) remove(key);
  remove(rideKey(userId, rideId));
  notify();
}

/** Whether this device holds an unfinished ride of any account. The page asks
 *  as it opens, before the user is known. */
export function hasUnfinishedRide(): boolean {
  return keysWithPrefix(PREFIX).some((key) => {
    if (!key.includes(":ride:")) return false;
    const ride = asRide(read<StoredRide>(key)?.ride);
    return ride !== null && !ride.finished_at;
  });
}

/** Logged times on this device that the server doesn't have. */
export function unsentCount(userId: string): number {
  return unsentEdits(userId).length + strays(userId).length;
}

/**
 * Removes the user's rides from this device at sign-out, here and in other
 * tabs, and stops fetching them until wakeRides. Unsent times go too, unless
 * the rider didn't ask to be signed out.
 */
export function forgetRides(
  userId: string,
  { keepUnsent = false }: { keepUnsent?: boolean } = {},
): void {
  userSync(userId).forget();
  write(FORGOTTEN_KEY, { at: Math.max(Date.now(), forgottenAt() + 1) });
  const kept = keepUnsent ? [unsentPrefix(userId), strayPrefix(userId)] : [];
  for (const key of keysWithPrefix(userPrefix(userId))) {
    if (!kept.some((prefix) => key.startsWith(prefix))) remove(key);
  }
  notify();
}
