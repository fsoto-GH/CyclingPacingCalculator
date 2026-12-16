// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import {
  AppSettingsContext,
  type AppSettingsContextValue,
} from "../AppSettingsContext";
import { USER_SETTINGS_DEFAULTS, type UserSettings } from "../userSettings";
import type { GpxTrackPoint } from "../types";
import { ClimbStat } from "./ClimbStat";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 2 km at 6% (Cat 4), flat, 0.6 km at 4% with a 14% wall (below Cat 4), flat.
const corners: [number, number][] = [
  [0, 0],
  [2, 120],
  [4, 120],
  [4.2, 128],
  [4.35, 149],
  [4.6, 159],
  [6, 159],
];
const track: GpxTrackPoint[] = Array.from({ length: 601 }, (_, i) => {
  const km = i / 100;
  let j = 0;
  while (j < corners.length - 2 && corners[j + 1][0] < km) j++;
  const [k0, e0] = corners[j];
  const [k1, e1] = corners[j + 1];
  return {
    lat: 0,
    lon: km / 100,
    ele: e0 + ((km - k0) / (k1 - k0)) * (e1 - e0),
    cumDist: km,
  };
});

function render(settings: Partial<UserSettings>) {
  const context = {
    userSettings: { ...USER_SETTINGS_DEFAULTS, ...settings },
  } as unknown as AppSettingsContextValue;
  const el = document.createElement("div");
  act(() =>
    createRoot(el).render(
      <AppSettingsContext.Provider value={context}>
        <ClimbStat track={track} startKm={0} endKm={6} />
      </AppSettingsContext.Provider>,
    ),
  );
  return el.querySelector(".split-header-meta-item--climbs");
}

describe("ClimbStat", () => {
  it("counts the listed climbs and explains them on hover", () => {
    const stat = render({})!;
    expect(stat.textContent?.trim()).toBe("2 climbs");
    expect(stat.getAttribute("title")).toMatch(
      /^Climbs: 1 × Cat 4, 1 × Steep; steepest 1\d%$/,
    );
  });

  it("follows the settings, and hides when none are listed", () => {
    expect(render({ climbSteepPct: null })?.textContent?.trim()).toBe(
      "1 climb",
    );
    expect(render({ climbMinCat: "3", climbSteepPct: null })).toBeNull();
  });
});
