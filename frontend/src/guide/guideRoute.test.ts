import { describe, expect, it } from "vitest";
import { guideHash, parseGuideHash, resolveGuideTarget } from "./guideRoute";

describe("guide route", () => {
  it("reads the Guide's place from the hash", () => {
    expect(parseGuideHash("")).toEqual({ open: false, section: null });
    expect(parseGuideHash("#results")).toEqual({ open: false, section: null });
    expect(parseGuideHash("#guide")).toEqual({ open: true, section: null });
    expect(parseGuideHash("#guide/sweat-log")).toEqual({
      open: true,
      section: "sweat-log",
    });
  });

  it("opens a category's first section, and the overview for unknown ids", () => {
    expect(resolveGuideTarget("getting-started")).toBe("how-it-works");
    expect(parseGuideHash("#guide/no-such-section")).toEqual({
      open: true,
      section: null,
    });
  });

  it("writes hashes the parser reads back", () => {
    expect(parseGuideHash(guideHash("weather"))).toEqual({
      open: true,
      section: "weather",
    });
    expect(parseGuideHash(guideHash(null))).toEqual({
      open: true,
      section: null,
    });
  });
});
