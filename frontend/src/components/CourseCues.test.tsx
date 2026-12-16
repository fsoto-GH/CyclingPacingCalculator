// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import {
  AppSettingsContext,
  type AppSettingsContextValue,
} from "../AppSettingsContext";
import { USER_SETTINGS_DEFAULTS, type UserSettings } from "../userSettings";
import type { GpxTrackPoint } from "../types";
import { computeSurfaceRoadStats } from "../calculator/surfaceRoad";
import CourseCues from "./CourseCues";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 40 km heading east from Dubuque: 10 paved, 12 gravel, 3 paved, 2 primary,
// 13 paved. About 0.0118° of longitude per km at this latitude.
const segs: [number, number, number][] = [
  [0, 1, 6],
  [10, 59, 6],
  [22, 1, 6],
  [25, 1, 2],
  [27, 1, 6],
];
const track: GpxTrackPoint[] = [
  ...segs.map(([km, surface, road]) => ({
    lat: 42.5,
    lon: -90.66 + km * 0.0122,
    ele: 0,
    cumDist: km,
    surface,
    road,
  })),
  { lat: 42.5, lon: -90.66 + 40 * 0.0122, ele: 0, cumDist: 40 },
];
const stats = computeSurfaceRoadStats(track, 0, 40)!;

function render(
  settings: Partial<UserSettings>,
  update = vi.fn().mockResolvedValue(undefined),
  startIso = "2026-10-03T23:00:00Z",
) {
  const context = {
    userSettings: { ...USER_SETTINGS_DEFAULTS, ...settings },
    updateUserSettings: update,
  } as unknown as AppSettingsContextValue;
  const el = document.createElement("div");
  document.body.appendChild(el);
  const startMs = Date.parse(startIso);
  act(() =>
    createRoot(el).render(
      <AppSettingsContext.Provider value={context}>
        <CourseCues
          stats={stats}
          gpxTrack={track}
          startKm={0}
          endKm={40}
          startMs={startMs}
          endMs={startMs + 2 * 3_600_000}
          courseTz="America/Chicago"
          unitSystem="metric"
        />
      </AppSettingsContext.Provider>,
    ),
  );
  return { el, update };
}

const rows = (el: HTMLElement) =>
  [...el.querySelectorAll("tbody tr")].map((tr) =>
    [...tr.querySelectorAll("td")].map((td) => td.textContent?.trim()),
  );

describe("CourseCues", () => {
  it("lists the gravel and highway stretches with ETA and light", () => {
    const { el } = render({ cueShow: { highway: true } });
    const r = rows(el);
    expect(r).toHaveLength(2);
    expect(r[0].slice(0, 4)).toEqual([
      "Unpaved",
      "10.0 – 22.0",
      "12.0 km",
      "Gravel",
    ]);
    expect(r[1].slice(0, 4)).toEqual([
      "Highway",
      "25.0 – 27.0",
      "2.0 km",
      "Motorway, trunk or primary road",
    ]);
    // Starts 6 PM CDT. The gravel runs 6:30–7:06 PM, through sunset (about
    // 6:40); the highway comes at 7:15, after civil dusk (about 7:08).
    expect(r[0][4]).toMatch(/^Sat 6:30\sPM$/);
    expect(r[0][5]).toBe("Day → Dusk");
    expect(r[1][5]).toBe("Dark");
  });

  it("drops stretches under the cut-off", () => {
    const { el } = render({ cueUnpavedMinKm: 15, cueShow: { highway: true } });
    expect(rows(el).map((r) => r[0])).toEqual(["Highway"]);
  });

  it("shows unpaved but not highway until the rider changes it", () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const { el } = render({}, update);
    expect(rows(el).map((r) => r[0])).toEqual(["Unpaved"]);
    const chip = (k: string) =>
      el.querySelector<HTMLButtonElement>(`.course-cues-chip--${k}`)!;
    expect(chip("unpaved").getAttribute("aria-pressed")).toBe("true");
    expect(chip("highway").getAttribute("aria-pressed")).toBe("false");
    expect(chip("highway").textContent).toContain("1");

    act(() => chip("highway").click());
    expect(update).toHaveBeenCalledWith({ cueShow: { highway: true } });
    act(() => chip("unpaved").click());
    expect(update).toHaveBeenLastCalledWith({ cueShow: { unpaved: false } });
  });

  it("says what is hidden when nothing shown is on the split", () => {
    const { el } = render({ cueUnpavedMinKm: 15 });
    expect(rows(el)).toHaveLength(0);
    expect(el.querySelector(".course-cues-empty")?.textContent).toBe(
      "1 hidden: turn on Highway above to see it.",
    );
  });

  it("shows the zone when a cue is in another time zone than the course", () => {
    const { el } = render({}, undefined, "2026-10-03T23:00:00Z");
    // The track is in Central time; call it an Eastern course.
    const other = document.createElement("div");
    document.body.appendChild(other);
    const startMs = Date.parse("2026-10-03T23:00:00Z");
    act(() =>
      createRoot(other).render(
        <AppSettingsContext.Provider
          value={
            {
              userSettings: USER_SETTINGS_DEFAULTS,
              updateUserSettings: vi.fn(),
            } as unknown as AppSettingsContextValue
          }
        >
          <CourseCues
            stats={stats}
            gpxTrack={track}
            startKm={0}
            endKm={40}
            startMs={startMs}
            endMs={startMs + 2 * 3_600_000}
            courseTz="America/New_York"
            unitSystem="metric"
          />
        </AppSettingsContext.Provider>,
      ),
    );
    expect(rows(el)[0][4]).not.toMatch(/CDT/);
    expect(rows(other)[0][4]).toMatch(/6:30\sPM CDT$/);
  });
});

describe("CourseCues climbs", () => {
  // A GPX route (no surface codes): flat 5 km, 3 km at 6% (180 m), flat 2 km.
  const hilly: GpxTrackPoint[] = Array.from({ length: 1001 }, (_, i) => {
    const km = i / 100;
    const ele = km < 5 ? 200 : km < 8 ? 200 + (km - 5) * 60 : 380;
    return { lat: 42.5, lon: -90.66 + km * 0.0122, ele, cumDist: km };
  });

  function renderHilly(settings: Partial<UserSettings>) {
    const context = {
      userSettings: { ...USER_SETTINGS_DEFAULTS, ...settings },
      updateUserSettings: vi.fn().mockResolvedValue(undefined),
    } as unknown as AppSettingsContextValue;
    const el = document.createElement("div");
    document.body.appendChild(el);
    const startMs = Date.parse("2026-10-03T15:00:00Z");
    act(() =>
      createRoot(el).render(
        <AppSettingsContext.Provider value={context}>
          <CourseCues
            stats={null}
            gpxTrack={hilly}
            startKm={0}
            endKm={10}
            startMs={startMs}
            endMs={startMs + 3_600_000}
            courseTz="America/Chicago"
            unitSystem="imperial"
          />
        </AppSettingsContext.Provider>,
      ),
    );
    return el;
  }

  it("lists a climb with its category and detail, without surface chips", () => {
    const el = renderHilly({});
    expect(
      [...el.querySelectorAll(".course-cues-chip")].map((b) =>
        b.textContent?.trim(),
      ),
    ).toEqual(["Climbs 1"]);
    const r = rows(el);
    expect(r).toHaveLength(1);
    // 3,000 m × 6% = 18,000: Cat 3.
    expect(r[0][0]).toBe("Cat 3");
    expect(r[0][3]).toMatch(/^\+5\d\d ft at (5\.[5-9]|6\.[0-2])%, max 6%$/);
    expect(r[0][4]).toMatch(/^Sat 10:(2[89]|30)\sAM$/);
    expect(r[0][5]).toBe("Day");
  });

  it("follows the climb settings", () => {
    const el = renderHilly({ climbMinCat: "2", climbSteepPct: null });
    expect(rows(el)).toHaveLength(0);
    expect(el.querySelector(".course-cues-empty")?.textContent).toBe(
      "No listed climbs on this split.",
    );
  });
});
