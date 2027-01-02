// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { RideSummaryDto } from "./types";
import { planRideState } from "./usePlanRide";

const ride = (finished_at: string | null) =>
  ({ finished_at }) as RideSummaryDto;

describe("planRideState", () => {
  it("tells a ride in progress from a finished one", () => {
    expect(planRideState({ ride: ride(null), known: true }, "p1")).toBe(
      "in_progress",
    );
    expect(
      planRideState({ ride: ride("2026-12-30T10:00:00Z"), known: true }, "p1"),
    ).toBe("finished");
    // Saved on this device, before the server answers.
    expect(planRideState({ ride: ride(null), known: false }, "p1")).toBe(
      "in_progress",
    );
  });

  it("says none only once that is certain", () => {
    expect(planRideState({ ride: null, known: true }, "p1")).toBe("none");
    expect(planRideState({ ride: null, known: false }, "p1")).toBe("unknown");
    expect(planRideState({ ride: null, known: false }, null)).toBe("none");
  });
});
