// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_QUICK_SETUP_PREFS,
  type RoutePoint,
} from "../calculator/quickSetup";
import {
  QuickSetupDialog,
  type QuickSetupDialogProps,
} from "./QuickSetupDialog";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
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

const points: RoutePoint[] = [
  { id: "c0", name: "Control 1", kind: "control", at: 148.2 },
  { id: "c1", name: "Control 2", kind: "control", at: 301.5 },
  { id: "w0", name: "Gas station", kind: "waypoint", at: 200 },
];

function render(props: Partial<QuickSetupDialogProps> = {}) {
  const onBuild = vi.fn();
  act(() =>
    root.render(
      <QuickSetupDialog
        open
        unitSystem="metric"
        gpxTotal={612.7}
        currentEnd={0}
        currentSegments={1}
        routePoints={[]}
        prefs={{
          ...DEFAULT_QUICK_SETUP_PREFS,
          segmentMode: "length",
          segmentLengthKm: 250,
          splitLengthKm: 50,
          foldUnderKm: 10,
        }}
        onCancel={() => {}}
        onBuild={onBuild}
        {...props}
      />,
    ),
  );
  return onBuild;
}

const buttons = () => [...host.querySelectorAll("button")];
const button = (text: string) =>
  buttons().find((b) => b.textContent?.includes(text));

describe("QuickSetupDialog", () => {
  it("lays the GPX length out and builds with the remembered choices", () => {
    const onBuild = render();
    expect((host.querySelector("#qs-total") as HTMLInputElement).value).toBe(
      "612.7",
    );
    expect(host.textContent).toContain("✓ Ends at the GPX finish");
    const build = button("Build 3 segments")!;
    expect(build.textContent).toBe("Build 3 segments · 13 splits");
    act(() => build.click());
    const result = onBuild.mock.calls[0][0];
    expect(result.action).toBe("replace");
    expect(result.segments.map((s: { length: number }) => s.length)).toEqual([
      250, 250, 112.7,
    ]);
    expect(result.prefs.leftover).toBe("short");
  });

  it("offers to fill the rest of the GPX after the current plan", () => {
    const onBuild = render({ currentEnd: 400, currentSegments: 2 });
    act(() => button("Add after current plan")!.click());
    expect((host.querySelector("#qs-total") as HTMLInputElement).value).toBe(
      "212.7",
    );
    expect(host.textContent).toContain("Segment 3");
    act(() => button("Add 1 segment")!.click());
    expect(onBuild.mock.calls[0][0]).toMatchObject({
      action: "append",
      startAt: 400,
    });
  });

  it("hides Add when there is no plan to add to", () => {
    render({ currentEnd: 0 });
    expect(button("Add after current plan")).toBeUndefined();
  });

  it("ends segments at controls and needs a time for a transit segment", () => {
    const onBuild = render({ routePoints: points });
    act(() => button("At route points")!.click());
    // Controls are picked; the waypoint is behind "Show more".
    expect(host.textContent).toContain("Control 2");
    expect(host.textContent).not.toContain("Gas station");
    expect(host.textContent).toContain("Build 3 segments");

    const transit = host.querySelector<HTMLInputElement>(
      'input[aria-label="Segment 2 is transit"]',
    )!;
    act(() => transit.click());
    const build = button("Build 3 segments")!;
    expect(build.disabled).toBe(true);
    expect(host.textContent).toContain(
      "Enter a time for each transit segment.",
    );

    const minutes = host.querySelector<HTMLInputElement>(
      'input[aria-label="Segment 2 transit time (min)"]',
    )!;
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(minutes, "90");
      minutes.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => button("Build 3 segments")!.click());
    const result = onBuild.mock.calls[0][0];
    expect(result.segments[1]).toMatchObject({
      start: 148.2,
      transit: true,
      splits: [153.3],
    });
    expect(result.transitMinutes).toEqual({ "148.2": "90" });
  });

  it("shows why it can't build", () => {
    render({ gpxTotal: null, currentEnd: 0 });
    expect(host.textContent).toContain("Enter a distance to lay out.");
    expect(button("Build segments")!.disabled).toBe(true);
  });
});
