import { describe, expect, it } from "vitest";
import {
  describeSearch,
  describeTypes,
  onCourseText,
} from "./stopSearchSummary";

const base = {
  mode: "types" as const,
  types: new Set(["fuel", "cafe", "supermarket"]),
  text: "",
  radiusM: 1609.34,
  where: "around" as const,
  anchorLabel: "split end",
};

describe("describeTypes", () => {
  it("names two types and counts the rest, in picker order", () => {
    expect(describeTypes(new Set(["cafe", "fuel", "supermarket"]))).toBe(
      "Gas Station, Grocery +1",
    );
  });
  it("says when none or all are picked", () => {
    expect(describeTypes(new Set())).toBe("No stop types");
    expect(describeTypes(new Set(["fuel", "cafe"]))).toBe("Gas Station, Café");
  });
});

describe("describeSearch", () => {
  it("describes a stop-type search around a point", () => {
    expect(describeSearch(base, "imperial")).toBe(
      "Gas Station, Grocery +1 · 1 mi around split end",
    );
  });
  it("quotes a text search", () => {
    expect(
      describeSearch({ ...base, mode: "text", text: " Walmart " }, "metric"),
    ).toBe("“Walmart” · 1.6 km around split end");
  });
  it("drops the radius along the split", () => {
    expect(
      describeSearch(
        { ...base, mode: "text", text: "Casey's", where: "along" },
        "imperial",
      ),
    ).toBe("“Casey's” along this split");
  });
  it("names the stretch when the along search starts partway", () => {
    expect(
      describeSearch(
        {
          ...base,
          mode: "text",
          text: "Casey's",
          where: "along",
          alongLabel: "mi 50.0 → end",
        },
        "imperial",
      ),
    ).toBe("“Casey's” along mi 50.0 → end");
  });
});

describe("onCourseText", () => {
  it("says how far past the split end, in miles", () => {
    expect(onCourseText({ km: 85.3, fromEndKm: 1.287 }, "imperial")).toBe(
      "on course at mi 53.0, 0.80 mi past split end",
    );
  });

  it("says how far before the split end, in km", () => {
    expect(onCourseText({ km: 99.6, fromEndKm: -0.4 }, "metric")).toBe(
      "on course at km 99.6, 0.40 km before split end",
    );
  });

  it("says how far off the course a place set back from it is", () => {
    expect(
      onCourseText({ km: 85.3, fromEndKm: -1.287, offRouteM: 402 }, "imperial"),
    ).toBe("0.25 mi off course at mi 53.0, 0.80 mi before split end");
    expect(onCourseText({ km: 85.3, fromEndKm: 0, offRouteM: 150 }, "metric")).toBe(
      "on course at split end",
    );
  });

  it("says at split end within 50 m of it", () => {
    expect(onCourseText({ km: 100.03, fromEndKm: 0.03 }, "metric")).toBe(
      "on course at split end",
    );
  });
});
