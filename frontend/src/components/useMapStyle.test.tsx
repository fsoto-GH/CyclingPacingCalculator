// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapTileLayerKey } from "../calculator/mapTileLayers";

const settings = vi.hoisted(() => ({
  current: {} as {
    enableGoogleMaps: boolean;
    userSettings: { defaultMapStyle?: string };
  },
}));
vi.mock("../AppSettingsContext", () => ({
  useAppSettings: () => settings.current,
}));
import { useMapStyle } from "./useMapStyle";

let root: Root;
let style: MapTileLayerKey;
let pick: (style: MapTileLayerKey) => void;
function Map() {
  [style, pick] = useMapStyle();
  return null;
}
const show = (enableGoogleMaps: boolean, defaultMapStyle?: MapTileLayerKey) => {
  settings.current = { enableGoogleMaps, userSettings: { defaultMapStyle } };
  act(() => root.render(<Map />));
};

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

it("changes to the default when the settings or the Google flag come late", () => {
  show(false);
  expect(style).toBe("osm");
  show(false, "googleRoadmap");
  expect(style).toBe("osm");
  show(true, "googleRoadmap");
  expect(style).toBe("googleRoadmap");
});

it("keeps the style picked on the map when they come after it", () => {
  show(false);
  act(() => pick("topo"));
  show(true, "googleRoadmap");
  expect(style).toBe("topo");
});

it("leaves a Google style once the flag is off, e.g. after a sign-out", () => {
  show(true, "cartoDark");
  act(() => pick("googleDark"));
  expect(style).toBe("googleDark");
  show(false, "cartoDark");
  expect(style).toBe("osm");
});
