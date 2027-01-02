import { describe, expect, it } from "vitest";
import { distanceFilterSteps } from "./resultDistanceFilter";

const MI = 1609.344;

describe("distanceFilterSteps", () => {
  it("offers only steps that keep some results and hide others", () => {
    const steps = distanceFilterSteps(
      [0.3 * MI, 1.5 * MI, 4 * MI],
      false,
      "imperial",
    );
    expect(steps.map((s) => s / MI)).toEqual([0.5, 1, 2, 3]);
  });

  it("uses off-route steps for along-route results", () => {
    const steps = distanceFilterSteps([50, 400, 2500], true, "metric");
    expect(steps).toEqual([200, 500, 1000, 2000]);
  });

  it("offers nothing for fewer than two results or equal distances", () => {
    expect(distanceFilterSteps([800], false, "metric")).toEqual([]);
    expect(distanceFilterSteps([800, 800], false, "metric")).toEqual([]);
  });

  it("keeps a step equal to the nearest result", () => {
    expect(distanceFilterSteps([1000, 5000], false, "metric")).toEqual([
      1000, 2000, 3000,
    ]);
  });
});
