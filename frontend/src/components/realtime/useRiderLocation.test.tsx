// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRiderLocation } from "./useRiderLocation";

const geo = {
  getCurrentPosition: vi.fn(),
  watchPosition: vi.fn(() => 7),
  clearWatch: vi.fn(),
};
const release = vi.fn(async () => {});
const wakeLock = { request: vi.fn(async () => ({ release })) };

let now: ReturnType<typeof useRiderLocation>;
let root: Root;
function Probe() {
  now = useRiderLocation();
  return null;
}
const position = (over: Partial<GeolocationCoordinates> = {}) => ({
  coords: {
    latitude: 43,
    longitude: -87,
    accuracy: 8,
    heading: null,
    speed: 0,
    ...over,
  },
  timestamp: 1000,
});
const error = (code: number) => ({ code, PERMISSION_DENIED: 1 });
/** Answers the newest request of a kind. */
const answer = (
  fn: typeof geo.getCurrentPosition,
  which: 0 | 1,
  value: unknown,
) =>
  act(() =>
    (fn.mock.lastCall as unknown as ((v: unknown) => void)[])[which](value),
  );
const watch = geo.watchPosition as unknown as typeof geo.getCurrentPosition;
const turn = (e: object) =>
  act(
    () =>
      void window.dispatchEvent(
        Object.assign(new Event("deviceorientation"), e),
      ),
  );
const setVisible = (state: string) => {
  Object.defineProperty(document, "visibilityState", {
    value: state,
    configurable: true,
  });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.clearAllMocks();
  Object.defineProperty(navigator, "geolocation", {
    value: geo,
    configurable: true,
  });
  Object.defineProperty(navigator, "wakeLock", {
    value: wakeLock,
    configurable: true,
  });
  root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
});
afterEach(() => {
  setVisible("visible");
  act(() => root.unmount());
});

it("asks for nothing until tapped, then once", () => {
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  act(() => now.locate());
  expect([now.mode, now.waiting]).toEqual(["once", true]);
  answer(geo.getCurrentPosition, 0, position());
  expect(now.fix).toEqual({ lat: 43, lon: -87, accuracyM: 8, at: 1000 });
  expect(now.waiting).toBe(false);
  expect(geo.watchPosition).not.toHaveBeenCalled();
});

it("follows with the screen on, and lets go of everything when stopped", async () => {
  await act(async () => now.follow());
  answer(watch, 0, position({ latitude: 44 }));
  expect(now.fix!.lat).toBe(44);
  expect(wakeLock.request).toHaveBeenCalledWith("screen");
  await act(async () => now.stop());
  expect(geo.clearWatch).toHaveBeenCalledWith(7);
  expect(release).toHaveBeenCalled();
  expect([now.mode, now.fix]).toEqual(["off", null]);
});

it("stops following when the page is hidden, keeping the last position", () => {
  act(() => now.follow());
  answer(watch, 0, position());
  setVisible("hidden");
  expect(geo.clearWatch).toHaveBeenCalledWith(7);
  expect(now.mode).toBe("once");
  expect(now.fix).not.toBeNull();
});

it("is off again if nothing was found before the page was hidden", () => {
  act(() => now.follow());
  setVisible("hidden");
  expect(now.mode).toBe("off");
});

it("stops when the map is closed", () => {
  act(() => now.follow());
  act(() => root.render(null));
  expect(geo.clearWatch).toHaveBeenCalledWith(7);
});

it("uses the direction of travel when moving, and the compass when not", () => {
  act(() => now.follow());
  answer(watch, 0, position({ heading: 90, speed: 6 }));
  turn({ webkitCompassHeading: 181 });
  expect(now.heading).toBe(90);
  answer(watch, 0, position({ heading: null, speed: 0 }));
  expect(now.heading).toBe(180);
  // Elsewhere alpha counts the other way, and only means north if absolute.
  turn({ alpha: 90, absolute: true });
  expect(now.heading).toBe(270);
  turn({ alpha: 10, absolute: false });
  expect(now.heading).toBe(270);
});

it("says when location is blocked, and turns off", () => {
  act(() => now.locate());
  answer(geo.getCurrentPosition, 1, error(1));
  expect(now.mode).toBe("off");
  expect(now.error).toContain("blocked");
});

it("keeps following through a timeout", () => {
  act(() => now.follow());
  answer(watch, 1, error(3));
  expect(now.mode).toBe("follow");
  expect(now.error).toContain("Couldn't find");
  answer(watch, 0, position());
  expect(now.error).toBeNull();
});

it("ignores an answer that comes after it was turned off", () => {
  act(() => now.locate());
  const late = geo.getCurrentPosition.mock.lastCall![0];
  act(() => now.stop());
  act(() => late(position()));
  expect(now.fix).toBeNull();
});
