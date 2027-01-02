// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import { PopupHoursGrid, StopResultRow } from "./StopResultViews";
import type { StopTarget } from "./useStopPicker";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const place: NearbyAmenity = {
  id: 7,
  name: "Mystery Place",
  amenity: "",
  distanceM: 300,
  lat: 45.8,
  lon: -84.7,
  address: "",
  streetLine: "",
  hasLocality: false,
  hours: null,
  rawHours: null,
  placeId: "p1",
  source: "google",
  routeKm: 135.5,
};

const target = (key: StopTarget["key"], label: string): StopTarget => ({
  key,
  label,
  popupLabel: label,
  icon: "fa-bookmark",
  select: () => {},
});

describe("StopResultRow", () => {
  const render = (
    targets: StopTarget[],
    flashed = () => false,
    onPick = vi.fn(),
  ) => {
    act(() =>
      root.render(
        <StopResultRow
          a={place}
          unitSystem="metric"
          targets={targets}
          onPick={onPick}
          flashed={flashed}
        />,
      ),
    );
    return onPick;
  };
  const buttons = () =>
    Array.from(host.querySelectorAll("button")).map((b) =>
      b.textContent?.trim(),
    );

  it("shows the name and type, then distance; the address only as a tooltip", () => {
    render([]);
    expect(host.querySelector(".split-map-amenity-name")!.textContent).toBe(
      "Mystery Place · Place",
    );
    expect(host.querySelector(".split-map-amenity-meta")!.textContent).toBe(
      "300 m off route · at km 135.5",
    );
    expect(host.querySelector(".split-map-amenity-addr")).toBeNull();
    expect(host.querySelector(".fa-location-dot")).not.toBeNull();
  });

  it("names the one stop it can fill on a plain button", () => {
    const onPick = render([target("main", "Rest")]);
    expect(buttons()).toEqual(["Rest"]);
    act(() => host.querySelector("button")!.click());
    expect(onPick).toHaveBeenCalledWith(place, "main");
  });

  it("lists several stops in a Use menu", () => {
    const onPick = render([
      target("main", "Rest Stop"),
      target("intermediate", "Intermediate"),
    ]);
    expect(buttons()).toEqual(["Use"]);
    act(() => host.querySelector("button")!.click());
    expect(buttons()).toEqual([
      "Use",
      "Set as Rest Stop",
      "Set as Intermediate",
    ]);
    act(() =>
      (
        host.querySelectorAll('[role="menuitem"]')[1] as HTMLButtonElement
      ).click(),
    );
    expect(onPick).toHaveBeenCalledWith(place, "intermediate");
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("closes the menu on Escape", () => {
    render([
      target("main", "Rest Stop"),
      target("intermediate", "Intermediate"),
    ]);
    act(() => host.querySelector("button")!.click());
    act(() =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    );
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("shows a check after a pick", () => {
    render(
      [target("main", "Rest Stop"), target("intermediate", "Intermediate")],
      () => true,
    );
    expect(buttons()).toEqual(["✓"]);
  });

  it("has no buttons on a read-only map", () => {
    act(() =>
      root.render(
        <StopResultRow
          a={place}
          unitSystem="metric"
          targets={[]}
          onPick={() => {}}
          flashed={() => false}
        />,
      ),
    );
    expect(host.querySelector("button")).toBeNull();
  });
});

describe("PopupHoursGrid", () => {
  it("shows one row per run of days with the same hours", () => {
    const a = { mode: "hours" as const, opens: "06:00", closes: "21:00" };
    const b = { mode: "hours" as const, opens: "06:00", closes: "22:00" };
    act(() => root.render(<PopupHoursGrid hours={[a, a, a, a, b, b, a]} />));
    const rows = [...host.querySelectorAll("tr")].map((tr) => tr.textContent);
    expect(rows).toEqual(["Mon–Thu6a–9p", "Fri–Sat6a–10p", "Sun6a–9p"]);
  });
});
