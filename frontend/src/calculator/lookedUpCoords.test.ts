import { describe, expect, it } from "vitest";
import type { CourseForm as CourseFormState } from "../types";
import { withLookedUpCoords } from "./lookedUpCoords";

type Stop = { address: string; lat?: number; lon?: number; name?: string };
const plan = (...stops: Stop[]) =>
  ({
    segments: [{ splits: stops.map((rest_stop) => ({ rest_stop })) }],
  }) as unknown as CourseFormState;

describe("withLookedUpCoords", () => {
  it("takes over coordinates found after the save", () => {
    const now = plan({ address: "1 Main St", lat: 44, lon: -85 }, { address: "2 Main St" });
    expect(withLookedUpCoords(plan({ address: "1 Main St" }, { address: "2 Main St" }), now)).toEqual(now);
  });

  it("leaves real edits different", () => {
    const saved = plan({ address: "1 Main St", name: "Shell" });
    const address = plan({ address: "9 Oak Ave", name: "Shell", lat: 44, lon: -85 });
    expect(withLookedUpCoords(saved, address)).toEqual(saved);
    const name = plan({ address: "1 Main St", name: "BP", lat: 44, lon: -85 });
    expect(withLookedUpCoords(saved, name)).not.toEqual(name);
  });

  it("keeps coordinates that were saved", () => {
    const saved = plan({ address: "1 Main St", lat: 44, lon: -85 });
    expect(withLookedUpCoords(saved, plan({ address: "1 Main St", lat: 45, lon: -86 }))).toEqual(saved);
    expect(withLookedUpCoords(saved, plan({ address: "1 Main St" }))).toEqual(saved);
  });

  it("copes with splits that were added or removed", () => {
    const saved = plan({ address: "1 Main St" }, { address: "2 Main St" });
    expect(withLookedUpCoords(saved, plan({ address: "1 Main St" }))).toEqual(saved);
    expect(withLookedUpCoords(saved, { segments: [] } as unknown as CourseFormState)).toEqual(saved);
  });
});
