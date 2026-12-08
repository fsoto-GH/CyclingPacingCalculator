import { describe, expect, it } from "vitest";
import { hoursCheckNote } from "./hoursCheck";

const now = new Date("2026-12-08T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

describe("hoursCheckNote", () => {
  it("stays quiet for recent checks", () => {
    expect(hoursCheckNote({ hoursCheckedAt: daysAgo(10) }, now)).toBeNull();
    expect(hoursCheckNote({ hoursCheckedAt: daysAgo(90) }, now)).toBeNull();
  });
  it("says how old a stale check is", () => {
    expect(hoursCheckNote({ hoursCheckedAt: daysAgo(130) }, now)).toBe("Hours checked 4 mo ago");
    expect(hoursCheckNote({ hoursCheckedAt: daysAgo(400) }, now)).toBe("Hours checked 1 yr ago");
    expect(hoursCheckNote({ hoursCheckedAt: daysAgo(800) }, now)).toBe("Hours checked 2 yrs ago");
  });
  it("flags undated Google stops only", () => {
    expect(hoursCheckNote({ googlePlaceId: "abc" }, now)).toBe("Hours not checked");
    expect(hoursCheckNote({}, now)).toBeNull();
    expect(hoursCheckNote({ hoursCheckedAt: "junk" }, now)).toBeNull();
  });
});
