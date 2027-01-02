// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StopTypeChecks } from "./StopTypeChecks";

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

function show(ui: React.ReactElement) {
  act(() => root.render(ui));
}

function checkbox(label: string): HTMLInputElement {
  const el = [...host.querySelectorAll("label")].find(
    (l) => l.querySelector(".fnm-check-text")?.textContent === label,
  );
  if (!el) throw new Error(`no checkbox ${label}`);
  return el.querySelector("input")!;
}

describe("StopTypeChecks", () => {
  it("groups the stop types", () => {
    show(<StopTypeChecks selected={new Set()} onChange={() => {}} />);
    const groups = [...host.querySelectorAll("fieldset")];
    expect(
      groups.map((g) => g.querySelector("legend span")?.textContent),
    ).toEqual(["Food & drink", "Water & rest", "Bike", "Overnight"]);
    expect(groups[1].textContent).toContain("Drinking Water");
  });

  it("selects a whole group at once, keeping other choices", () => {
    const onChange = vi.fn();
    show(<StopTypeChecks selected={new Set(["fuel"])} onChange={onChange} />);
    const bike = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Select all Bike"]',
    )!;
    act(() => bike.click());
    expect([...onChange.mock.calls[0][0]].sort()).toEqual([
      "bike_shop",
      "fuel",
      "repair_station",
    ]);
  });

  it("toggles one stop type", () => {
    const onChange = vi.fn();
    show(
      <StopTypeChecks
        selected={new Set(["fuel", "cafe"])}
        onChange={onChange}
      />,
    );
    act(() => checkbox("Café").click());
    expect([...onChange.mock.calls[0][0]]).toEqual(["fuel"]);
  });

  it("notes Google's restaurant overlap only when Google is on", () => {
    show(<StopTypeChecks selected={new Set()} onChange={() => {}} />);
    expect(host.textContent).not.toContain("Restaurant also finds");
    show(
      <StopTypeChecks selected={new Set()} onChange={() => {}} googlePlaces />,
    );
    expect(host.textContent).toContain(
      "Restaurant also finds fast food and cafés",
    );
  });
});
