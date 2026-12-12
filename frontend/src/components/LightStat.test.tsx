// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { GpxTrackPoint } from "../types";
import { LightStat, type LightLeg } from "./LightStat";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 100 km east from Dubuque.
const track: GpxTrackPoint[] = Array.from({ length: 101 }, (_, km) => ({
  lat: 42.5,
  lon: -90.66 + km * 0.0122,
  ele: 0,
  cumDist: km,
}));
const at = (iso: string) => Date.parse(iso);

function render(legs: LightLeg[]) {
  const el = document.createElement("div");
  act(() =>
    createRoot(el).render(
      <LightStat
        track={track}
        legs={legs}
        tz="America/Chicago"
        unitSystem="imperial"
      />,
    ),
  );
  return el.querySelector(".split-header-meta-item--light");
}

describe("LightStat", () => {
  it("shows day into night, without the dusk between", () => {
    // 5 PM to 9 PM CDT.
    const stat = render([
      {
        startKm: 0,
        endKm: 100,
        startMs: at("2026-10-03T22:00:00Z"),
        endMs: at("2026-10-04T02:00:00Z"),
      },
    ])!;
    expect(stat.textContent?.trim()).toBe("Day → Night");
    expect(stat.className).toContain("--light-dark");
    expect(stat.querySelector("i.fa-moon")).not.toBeNull();
    expect(stat.getAttribute("title")).toMatch(
      /^Night from Sat 7:\d\d\sPM, mi \d+\.\d$/,
    );
  });

  it("shows a split that ends at dusk", () => {
    // 4 PM to 6:50 PM CDT: sunset about 6:40, civil dusk about 7:08.
    const stat = render([
      {
        startKm: 0,
        endKm: 100,
        startMs: at("2026-10-03T21:00:00Z"),
        endMs: at("2026-10-03T23:50:00Z"),
      },
    ])!;
    expect(stat.textContent?.trim()).toBe("Day → Dusk");
  });

  it("joins a segment's splits, including a change over a rest stop", () => {
    const stat = render([
      {
        startKm: 0,
        endKm: 50,
        startMs: at("2026-10-03T19:00:00Z"),
        endMs: at("2026-10-03T21:00:00Z"),
      },
      // Rest overnight; ride on at 3 AM CDT.
      {
        startKm: 50,
        endKm: 100,
        startMs: at("2026-10-04T08:00:00Z"),
        endMs: at("2026-10-04T10:00:00Z"),
      },
    ])!;
    expect(stat.textContent?.trim()).toBe("Day → Night");
  });

  it("shows nothing when the light doesn't change", () => {
    expect(
      render([
        {
          startKm: 0,
          endKm: 100,
          startMs: at("2026-10-03T16:00:00Z"),
          endMs: at("2026-10-03T20:00:00Z"),
        },
      ]),
    ).toBeNull();
  });
});
