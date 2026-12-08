// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import { StopResultRow } from "./StopResultViews";
import type { StopTarget } from "./useStopPicker";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const place: NearbyAmenity = {
  id: 7, name: "Mystery Place", amenity: "", distanceM: 300, lat: 45.8, lon: -84.7,
  address: "", streetLine: "", hasLocality: false, hours: null, rawHours: null,
  placeId: "p1", source: "google", routeKm: 135.5,
};

const target = (key: StopTarget["key"], label: string): StopTarget => ({
  key, label, popupLabel: label, icon: "fa-bookmark", select: () => {},
});

describe("StopResultRow", () => {
  it("shows one button per stop the result can be used as", () => {
    const onPick = vi.fn();
    act(() =>
      root.render(
        <StopResultRow
          a={place}
          unitSystem="metric"
          targets={[target("main", "Rest"), target("intermediate", "Interm.")]}
          onPick={onPick}
          flashed={(_id, key) => key === "intermediate"}
        />,
      ),
    );
    const buttons = Array.from(host.querySelectorAll("button")).map((b) => b.textContent);
    expect(buttons).toEqual(["Rest", "✓"]);
    act(() => host.querySelector("button")!.click());
    expect(onPick).toHaveBeenCalledWith(place, "main");
    expect(host.querySelector(".split-map-amenity-meta")!.textContent).toBe(
      "Place · 300 m off route · at km 135.5",
    );
    expect(host.querySelector(".fa-location-dot")).not.toBeNull();
  });

  it("has no buttons on a read-only map", () => {
    act(() =>
      root.render(
        <StopResultRow a={place} unitSystem="metric" targets={[]} onPick={() => {}} flashed={() => false} />,
      ),
    );
    expect(host.querySelector("button")).toBeNull();
  });
});
