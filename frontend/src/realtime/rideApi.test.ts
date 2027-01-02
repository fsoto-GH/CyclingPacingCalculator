import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRide,
  deleteRide,
  getRide,
  listRides,
  patchRide,
  putCheckin,
} from "../api";
import type { RideSnapshot } from "./types";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("../supabaseClient", () => ({ supabase: { auth } }));
vi.mock("axios", () => ({ default: { defaults: {}, ...http } }));

const URL = "/v1/cycling/realtime_rides";
const config = {
  timeout: 20_000,
  headers: { Authorization: "Bearer token" },
};

beforeEach(() => {
  auth.getSession.mockResolvedValue({
    data: { session: { access_token: "token", user: { id: "u1" } } },
  });
  for (const method of Object.values(http)) {
    method.mockReset().mockResolvedValue({ data: { items: ["ride"] } });
  }
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ride requests", () => {
  it("use the agreed routes and bodies, with a time limit", async () => {
    const snapshot = {} as RideSnapshot;
    expect(await listRides()).toEqual(["ride"]);
    await getRide("a/b");
    await createRide({ plan_id: "p", snapshot });
    await patchRide("r", { finished: true });
    const edit = {
      at: "now",
      revision: 3,
      place: { kind: "ride" as const, km: 12.5 },
      departed_at: null,
    };
    await putCheckin("r", 2, edit);
    http.delete.mockResolvedValueOnce({ status: 204 });
    await deleteRide("r");
    expect(http.get.mock.calls).toEqual([
      [URL, config],
      [`${URL}/a%2Fb`, config],
    ]);
    expect(http.post).toHaveBeenCalledWith(
      URL,
      { plan_id: "p", snapshot },
      { ...config, timeout: 60_000 },
    );
    expect(http.patch).toHaveBeenCalledWith(
      `${URL}/r`,
      { finished: true },
      config,
    );
    expect(http.put).toHaveBeenCalledWith(`${URL}/r/checkins/2`, edit, config);
    expect(http.delete.mock.calls).toEqual([[`${URL}/r`, config]]);
  });

  it("only take a 204 as a deletion", async () => {
    http.delete.mockResolvedValueOnce({ status: 200, data: "<html>" });
    await expect(deleteRide("r")).rejects.toThrow("Unexpected answer");
  });

  it("are not sent without a session, or as another user", async () => {
    await expect(getRide("r", { userId: "u2" })).rejects.toThrow("No session");
    auth.getSession.mockResolvedValue({ data: { session: null }, error: {} });
    await expect(getRide("r")).rejects.toMatchObject({ name: "RideAuthError" });
    expect(http.get).not.toHaveBeenCalled();
  });

  it("give up on a session that takes too long", async () => {
    vi.useFakeTimers();
    auth.getSession.mockReturnValue(new Promise(() => {}));
    const failed = expect(getRide("r")).rejects.toMatchObject({
      name: "RideAuthError",
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    expect(http.get).not.toHaveBeenCalled();
  });
});
