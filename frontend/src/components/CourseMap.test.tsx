// @vitest-environment happy-dom
import { act, forwardRef, useImperativeHandle, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import type { GpxTrackPoint, SplitGpxProfile } from "../types";
import CourseMap from "./CourseMap";

const fitBounds = vi.hoisted(() => vi.fn());

vi.mock("react-leaflet", () => {
  const Nothing = () => null;
  return {
    MapContainer: forwardRef(function MapContainer(
      _props: { children?: ReactNode },
      ref,
    ) {
      useImperativeHandle(ref, () => ({ fitBounds }));
      return null;
    }),
    TileLayer: Nothing,
    Polyline: Nothing,
    CircleMarker: Nothing,
    Marker: Nothing,
    Pane: Nothing,
    Popup: Nothing,
    useMap: Nothing,
    useMapEvents: Nothing,
  };
});
// Stands in for the chart: shows its range, and a click lands at 15 km.
vi.mock("./ElevationProfile", () => ({
  default: (p: {
    zoomRange?: [number, number] | null;
    onClickKm?: (km: number) => void;
  }) => (
    <button className="chart" onClick={() => p.onClickKm?.(15)}>
      {p.zoomRange ? p.zoomRange.join("-") : "full"}
    </button>
  ),
}));

/** A straight route north from `lat`, a point each km for 40 km. */
const route = (lat: number): GpxTrackPoint[] =>
  Array.from({ length: 41 }, (_, km) => ({
    lat: lat + km / 100,
    lon: -87,
    ele: 100,
    cumDist: km,
  }));

const profile = (startKm: number, endKm: number) =>
  ({ startKm, endKm }) as SplitGpxProfile;

/** Two segments of two splits, 10 km each. */
function plan() {
  const segment = () => ({
    ...makeDefaultSegment(),
    splits: [makeDefaultSplit(), makeDefaultSplit()],
  });
  return {
    gpxTrack: route(40),
    unitSystem: "metric" as const,
    formSegments: [segment(), segment()],
    splitBoundariesKm: [
      [
        [0, 10],
        [10, 20],
      ],
      [
        [20, 30],
        [30, 40],
      ],
    ] as [number, number][][],
    gpxProfiles: [
      [profile(0, 10), profile(10, 20)],
      [profile(20, 30), profile(30, 40)],
    ],
  };
}

let root: Root;
let host: HTMLDivElement;
type Props = React.ComponentProps<typeof CourseMap>;

async function show(props: Props | null) {
  await act(async () => root.render(props && <CourseMap {...props} />));
  // Lazy charts, then the animation frame the map moves in.
  await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
}
const click = (selector: string, n = 0) =>
  act(async () => {
    host.querySelectorAll<HTMLElement>(selector)[n].click();
    await new Promise((r) => setTimeout(r, 40));
  });
const chart = () => host.querySelector(".chart")?.textContent;
const highlighted = () => host.querySelector(".cml-item--active");
/** South edge of where the map was last sent, in km along the route. */
const mapFrom = () => {
  const [[south]] = fitBounds.mock.lastCall![0];
  return Math.round((south - 40) * 100);
};
const mapTo = () => {
  const [, [north]] = fitBounds.mock.lastCall![0];
  return Math.round((north - 40) * 100);
};

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  fitBounds.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("fills the screen where the browser can't, as on an iPhone", async () => {
  expect(document.fullscreenEnabled).toBeFalsy();
  await show(plan());
  const expanded = () => !!host.querySelector(".map-expanded .map-reset-btn");
  await click('[aria-label="View map full screen"]');
  expect(expanded()).toBe(true);
  await click('[aria-label="Exit full screen map"]');
  expect(expanded()).toBe(false);
});

it("zooms to a request once, and hands it back", async () => {
  const props = plan();
  const onZoomTargetUsed = vi.fn();
  await show({
    ...props,
    zoomTarget: { segIdx: 1, splitIdx: 0 },
    onZoomTargetUsed,
  });
  expect(onZoomTargetUsed).toHaveBeenCalledTimes(1);
  expect(chart()).toBe("20-30");
  expect([mapFrom(), mapTo()]).toEqual([20, 30]);

  // The parent clears it: the zoom stays, and reopening starts at full course.
  await show({ ...props, zoomTarget: null });
  expect(chart()).toBe("20-30");
  await show(null);
  fitBounds.mockClear();
  await show({ ...props, zoomTarget: null });
  expect(chart()).toBe("full");
  expect(fitBounds).not.toHaveBeenCalled();
});

it.each([".cml-elev-reset", ".map-reset-btn"])(
  "%s resets the map, charts and legend together",
  async (button) => {
    await show(plan());
    await click(".chart");
    expect(chart()).toBe("10-20");
    expect(highlighted()).not.toBeNull();
    expect(mapFrom()).toBe(10);

    await click(button);
    expect(chart()).toBe("full");
    expect(highlighted()).toBeNull();
    expect([mapFrom(), mapTo()]).toEqual([0, 40]);
    expect(host.querySelector(".cml-elev-reset")).toBeNull();
  },
);

it("goes back to the full course on a legend segment's second click", async () => {
  await show(plan());
  await click(".cml-segments .cml-item", 1);
  expect(chart()).toBe("20-40");
  expect(mapFrom()).toBe(20);
  await click(".cml-segments .cml-item", 1);
  expect(chart()).toBe("full");
  expect([mapFrom(), mapTo()]).toEqual([0, 40]);
});

it("follows a zoomed split when its distance changes, and forgets it when deleted", async () => {
  const before = plan();
  await show(before);
  await click(".chart");
  const longer = [[profile(0, 12), profile(12, 25)], before.gpxProfiles[1]];
  await show({ ...before, gpxProfiles: longer });
  expect(chart()).toBe("12-25");

  const [first, second] = before.formSegments;
  const oneSplit = [{ ...first, splits: first.splits.slice(0, 1) }, second];
  await show({ ...before, formSegments: oneSplit });
  expect(chart()).toBe("full");
  await show(before);
  expect(chart()).toBe("full");
});

it("shows the full course when another route replaces this one", async () => {
  const before = plan();
  await show(before);
  await click(".chart");
  await show({ ...before, gpxTrack: route(50) });
  expect(chart()).toBe("full");
  expect([mapFrom(), mapTo()]).toEqual([1000, 1040]);
});
