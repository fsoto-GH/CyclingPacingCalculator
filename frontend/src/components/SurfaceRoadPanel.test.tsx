// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { GpxTrackPoint } from "../types";
import { computeSurfaceRoadStats } from "../calculator/surfaceRoad";
import SurfaceRoadPanel, { UnpavedStat } from "./SurfaceRoadPanel";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// 8 km: 2 paved local, 4 gravel local, 2 paved primary.
const track: GpxTrackPoint[] = [
  { lat: 0, lon: 0, ele: 0, cumDist: 0, surface: 1, road: 6 },
  { lat: 0, lon: 0.02, ele: 0, cumDist: 2, surface: 59, road: 6 },
  { lat: 0, lon: 0.06, ele: 0, cumDist: 6, surface: 0, road: 2 },
  { lat: 0, lon: 0.08, ele: 0, cumDist: 8 },
];
const stats = computeSurfaceRoadStats(track, 0, 8)!;

function render(node: React.ReactNode) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  act(() => createRoot(el).render(node));
  return el;
}

describe("UnpavedStat", () => {
  it("shows the share, toned by how much is unpaved", () => {
    const el = render(<UnpavedStat stats={stats} unitSystem="metric" />);
    const chip = el.querySelector(".split-header-meta-item--unpaved")!;
    expect(chip.textContent?.trim()).toBe("50% unpaved");
    expect(chip.querySelector("i.fa-mound")).not.toBeNull();
    expect(chip.className).toContain("split-header-meta-item--unpaved-mixed");
    expect(chip.getAttribute("title")).toContain("4.0 km");
  });
});

describe("SurfaceRoadPanel", () => {
  it("summarises the split and switches the route colour", () => {
    const onModeChange = vi.fn();
    const el = render(
      <SurfaceRoadPanel
        stats={stats}
        startKm={0}
        endKm={8}
        unitSystem="metric"
        mode="plain"
        onModeChange={onModeChange}
      />,
    );
    const summary = el.querySelector(".surface-panel-summary")!.textContent!;
    expect(summary).toContain("4.0 km unpaved (50%)");
    expect(summary).toContain("longest 4.0 km at km 2.0 – 6.0");
    expect(summary).toContain("highway 25%");
    expect(summary).toContain("highway at km 6.0 – 8.0");
    expect(el.querySelectorAll(".surface-panel-strip rect")).toHaveLength(5);
    const surfaceBtn = [...el.querySelectorAll("button")].find(
      (b) => b.textContent === "Surface",
    )!;
    act(() => surfaceBtn.click());
    expect(onModeChange).toHaveBeenCalledWith("surface");
  });
});
