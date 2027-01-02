// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseForm, SegmentForm } from "../types";
import { makeDefaultSplit } from "../defaults";
import { AutoNameDialog } from "./AutoNameDialog";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  // happy-dom's <dialog> may lack showModal.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function split(distance: string, name = "") {
  const sp = makeDefaultSplit();
  sp.distance = distance;
  sp.name = name;
  return sp;
}

const form = {
  unitSystem: "imperial",
  mode: "distance",
  segments: [
    { splits: [split("92", "Lakefront"), split("88")] },
    { splits: [split("8")], nullified: true, fixed_elapsed_time: "45" },
    { splits: [split("104")] },
  ] as unknown as SegmentForm[],
} as unknown as CourseForm;

const labels = [
  ["Milwaukee, WI", "Doyle Township, MI"],
  ["Mackinaw City, MI"],
  ["Chicago, IL"],
];

function render(
  onApply = vi.fn(),
  lookups: {
    missingPlaces?: number;
    labelsLoading?: boolean;
    onRetryLookups?: () => void;
  } = {},
) {
  act(() =>
    root.render(
      <AutoNameDialog
        open
        form={form}
        cityLabels={labels}
        startCity="Chicago, IL"
        labelsLoading={lookups.labelsLoading ?? false}
        missingPlaces={lookups.missingPlaces ?? 0}
        onRetryLookups={lookups.onRetryLookups ?? (() => {})}
        onCancel={() => {}}
        onApply={onApply}
      />,
    ),
  );
  return onApply;
}

const rowText = () =>
  [...host.querySelectorAll("tbody tr")].map((tr) => tr.textContent ?? "");

describe("AutoNameDialog", () => {
  it("previews names with transit numbered apart and townships trimmed", () => {
    render();
    const rows = rowText();
    expect(rows.some((r) => r.includes("Milwaukee - Doyle"))).toBe(true);
    expect(rows.some((r) => r.includes("Transit: Doyle - Mackinaw City"))).toBe(
      true,
    );
    expect(host.querySelector("#an-tpl-transit")).not.toBeNull();
  });

  it("leaves a name the rider typed unticked and renames the rest", () => {
    const onApply = render();
    const typed = [...host.querySelectorAll("tbody tr")].find((tr) =>
      tr.textContent?.includes("Lakefront"),
    )!;
    expect((typed.querySelector("input") as HTMLInputElement).checked).toBe(
      false,
    );
    expect(typed.textContent).toContain("Yours");

    const rename = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Rename"),
    )!;
    act(() => rename.click());
    const [, selected, settings] = onApply.mock.calls[0];
    expect(selected.has("0.0")).toBe(false);
    expect(selected.has("0.1")).toBe(true);
    expect(settings.options.separateTransit).toBe(true);
  });

  it("lists only places worth checking until asked for all", () => {
    render();
    const places = () => host.querySelectorAll(".an-place").length;
    expect(places()).toBe(1); // Doyle Township
    const all = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Show all"),
    )!;
    act(() => all.click());
    expect(places()).toBe(4);
  });

  it("tries missing places again on open and offers Look up again", () => {
    const retry = vi.fn();
    render(vi.fn(), { missingPlaces: 2, onRetryLookups: retry });
    expect(retry).toHaveBeenCalledTimes(1);
    const footer = host.querySelector(".an-footer")!;
    expect(footer.textContent).toContain("2 places couldn't be found.");
    const again = [...footer.querySelectorAll("button")].find(
      (b) => b.textContent === "Look up again",
    )!;
    act(() => again.click());
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("doesn't retry while places are still being looked up", () => {
    const retry = vi.fn();
    render(vi.fn(), {
      missingPlaces: 2,
      labelsLoading: true,
      onRetryLookups: retry,
    });
    expect(retry).not.toHaveBeenCalled();
    expect(host.querySelector(".an-footer")!.textContent).toContain(
      "still being looked up",
    );
  });
});
