import axios from "axios";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./supabaseClient", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

import { listAllRacePlans } from "./api";

afterEach(() => {
  vi.restoreAllMocks();
});

it("gets every page of plans, so that a filter can't miss one", async () => {
  const plans = Array.from({ length: 205 }, (_, i) => ({ id: `p${i}` }));
  const get = vi
    .spyOn(axios, "get")
    .mockImplementation(async (_url, config) => {
      const { page, per_page } = config!.params;
      return {
        data: {
          items: plans.slice((page - 1) * per_page, page * per_page),
          total: plans.length,
        },
      };
    });
  expect(await listAllRacePlans()).toEqual(plans);
  expect(get).toHaveBeenCalledTimes(3);
});

it("fails rather than answer with only some of the plans", async () => {
  vi.spyOn(axios, "get")
    .mockResolvedValueOnce({ data: { items: [{ id: "p1" }], total: 150 } })
    .mockRejectedValueOnce(new Error("offline"));
  await expect(listAllRacePlans()).rejects.toThrow("offline");
});
