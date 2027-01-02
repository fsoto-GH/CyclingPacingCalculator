import { describe, expect, it } from "vitest";
import type { CourseForm as CourseFormState } from "../types";
import {
  stopsToLookUp,
  withFoundCoords,
  withLookedUpCoords,
} from "./lookedUpCoords";

type Stop = {
  address: string;
  lat?: number;
  lon?: number;
  name?: string;
  enabled?: boolean;
};
const plan = (...stops: Stop[]) =>
  ({
    segments: [{ splits: stops.map((rest_stop) => ({ rest_stop })) }],
  }) as unknown as CourseFormState;

describe("withLookedUpCoords", () => {
  it("takes over coordinates found after the save", () => {
    const now = plan(
      { address: "1 Main St", lat: 44, lon: -85 },
      { address: "2 Main St" },
    );
    expect(
      withLookedUpCoords(
        plan({ address: "1 Main St" }, { address: "2 Main St" }),
        now,
      ),
    ).toEqual(now);
  });

  it("leaves real edits different", () => {
    const saved = plan({ address: "1 Main St", name: "Shell" });
    const address = plan({
      address: "9 Oak Ave",
      name: "Shell",
      lat: 44,
      lon: -85,
    });
    expect(withLookedUpCoords(saved, address)).toEqual(saved);
    const name = plan({ address: "1 Main St", name: "BP", lat: 44, lon: -85 });
    expect(withLookedUpCoords(saved, name)).not.toEqual(name);
  });

  it("keeps coordinates that were saved", () => {
    const saved = plan({ address: "1 Main St", lat: 44, lon: -85 });
    expect(
      withLookedUpCoords(
        saved,
        plan({ address: "1 Main St", lat: 45, lon: -86 }),
      ),
    ).toEqual(saved);
    expect(withLookedUpCoords(saved, plan({ address: "1 Main St" }))).toEqual(
      saved,
    );
  });

  it("copes with splits that were added or removed", () => {
    const saved = plan({ address: "1 Main St" }, { address: "2 Main St" });
    expect(withLookedUpCoords(saved, plan({ address: "1 Main St" }))).toEqual(
      saved,
    );
    expect(
      withLookedUpCoords(saved, { segments: [] } as unknown as CourseFormState),
    ).toEqual(saved);
  });

  it("does the same for intermediate stops", () => {
    const via = (stop: Stop) =>
      ({
        segments: [{ splits: [{ intermediate_stop: stop }] }],
      }) as unknown as CourseFormState;
    const now = via({ address: "1 Main St", lat: 44, lon: -85 });
    expect(withLookedUpCoords(via({ address: "1 Main St" }), now)).toEqual(now);
    const other = via({ address: "9 Oak Ave" });
    expect(withLookedUpCoords(other, now)).toEqual(other);
  });
});

describe("looking up stops", () => {
  const on = (address: string, extra: Partial<Stop> = {}): Stop => ({
    enabled: true,
    address,
    ...extra,
  });
  const form = (
    splits: { rest_stop?: Stop; intermediate_stop?: Stop }[],
    nullified = false,
  ) => ({ segments: [{ nullified, splits }] }) as unknown as CourseFormState;

  it("finds rest stops and intermediate stops without coordinates", () => {
    const plan = form([
      { rest_stop: on(" 1 Main St "), intermediate_stop: on("2 Main St") },
      {
        rest_stop: on("3 Main St", { lat: 44, lon: -85 }),
        intermediate_stop: on(""),
      },
      {
        rest_stop: on("44.12345, -85.12345"),
        intermediate_stop: { ...on("4 Main St"), enabled: false },
      },
      { rest_stop: on("5 Main St") },
    ]);
    expect(stopsToLookUp(plan)).toEqual([
      { si: 0, sj: 0, kind: "rest_stop", address: "1 Main St" },
      { si: 0, sj: 0, kind: "intermediate_stop", address: "2 Main St" },
      { si: 0, sj: 2, kind: "rest_stop", address: "44.12345, -85.12345" },
      { si: 0, sj: 3, kind: "rest_stop", address: "5 Main St" },
    ]);
  });

  it("skips an intermediate stop left over in a transit segment", () => {
    const plan = form(
      [{ rest_stop: on("1 Pier"), intermediate_stop: on("2 Pier") }],
      true,
    );
    expect(stopsToLookUp(plan).map((s) => s.kind)).toEqual(["rest_stop"]);
  });

  it("fills in only the stop that was looked up", () => {
    const plan = form([
      { rest_stop: on("1 Main St"), intermediate_stop: on("1 Main St") },
    ]);
    const via = stopsToLookUp(plan)[1];
    expect(withFoundCoords(plan, via, { lat: 44, lon: -85 })).toEqual(
      form([
        {
          rest_stop: on("1 Main St"),
          intermediate_stop: on("1 Main St", { lat: 44, lon: -85 }),
        },
      ]),
    );
  });

  it("drops a result that came too late", () => {
    const stop = stopsToLookUp(
      form([{ intermediate_stop: on("1 Main St") }]),
    )[0];
    const at = { lat: 44, lon: -85 };
    for (const now of [
      form([{ intermediate_stop: on("9 Oak Ave") }]),
      form([{ intermediate_stop: on("1 Main St", { lat: 45, lon: -86 }) }]),
      form([]),
    ])
      expect(withFoundCoords(now, stop, at)).toBe(now);
  });
});
