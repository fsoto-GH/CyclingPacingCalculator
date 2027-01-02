// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { makeDefaultSegment } from "../defaults";
import type { SplitGpxProfile } from "../types";
import SegmentForm from "./SegmentForm";

const PROFILE: SplitGpxProfile = {
  elevGainM: 0,
  elevLossM: 0,
  avgGradePct: 0,
  steepPct: 0,
  gradeBuckets: {} as SplitGpxProfile["gradeBuckets"],
  minGradePct: 0,
  maxGradePct: 0,
  surface: "unknown",
  startLat: 43.95,
  startLon: -86.45,
  endLat: 44.09,
  endLon: -87.65,
  endTimezone: "America/Chicago",
  startKm: 0,
  endKm: 95,
};

/** Renders a ferry whose far side is set to Detroit time, on a Chicago course. */
async function ferry(endTimezone: string | null) {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  const segment = makeDefaultSegment();
  segment.nullified = true;
  segment.splits[0] = {
    ...segment.splits[0],
    differentTimezone: true,
    timezone: "America/Detroit",
  };
  const onChange = vi.fn();
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <SegmentForm
        segIndex={0}
        value={segment}
        onChange={onChange}
        unitSystem="imperial"
        mode="distance"
        courseTz="America/Chicago"
        courseSplitMode="hour"
        gpxProfiles={endTimezone ? [{ ...PROFILE, endTimezone }] : null}
      />,
    ),
  );
  act(() => root.unmount());
  return onChange;
}

it("keeps a transfer's timezone while the route isn't loaded", async () => {
  expect(await ferry(null)).not.toHaveBeenCalled();
});

it("drops it once the route shows the course's own timezone", async () => {
  const onChange = await ferry("America/Chicago");
  expect(onChange.mock.calls[0][0].splits[0].differentTimezone).toBe(false);
});
