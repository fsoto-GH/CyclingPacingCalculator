import { describe, expect, it } from "vitest";
import { describeSearch, describeTypes } from "./stopSearchSummary";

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
