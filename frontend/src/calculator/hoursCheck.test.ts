import { describe, expect, it } from "vitest";
import { hoursCheckNote, staleHoursTip } from "./hoursCheck";

const now = new Date("2026-12-08T12:00:00Z");
const daysAgo = (d: number) =>
  new Date(now.getTime() - d * 86_400_000).toISOString();
const note = (stop: Parameters<typeof hoursCheckNote>[0]) => {
  const n = hoursCheckNote(stop, now);
  return n && { text: n.text, stale: n.stale };
};

describe("hoursCheckNote", () => {
  it("says quietly how recent a check is", () => {
    expect(note({ hoursCheckedAt: daysAgo(0) })).toEqual({
      text: "Hours checked today",
      stale: false,
    });
    expect(note({ hoursCheckedAt: daysAgo(1) })).toEqual({
      text: "Hours checked yesterday",
      stale: false,
    });
    expect(note({ hoursCheckedAt: daysAgo(10) })).toEqual({
      text: "Hours checked 10 days ago",
      stale: false,
    });
    expect(note({ hoursCheckedAt: daysAgo(90) })).toEqual({
      text: "Hours checked 2 mo ago",
      stale: false,
    });
  });
  it("flags a stale check with its age", () => {
    expect(note({ hoursCheckedAt: daysAgo(130) })).toEqual({
      text: "Hours checked 4 mo ago",
      stale: true,
    });
    expect(note({ hoursCheckedAt: daysAgo(400) })).toEqual({
      text: "Hours checked 1 yr ago",
      stale: true,
    });
    expect(note({ hoursCheckedAt: daysAgo(800) })).toEqual({
      text: "Hours checked 2 yrs ago",
      stale: true,
    });
  });
  it("gives the check date for a tooltip", () => {
    expect(
      hoursCheckNote(
        { hoursCheckedAt: "2026-11-01T09:30:00Z" },
        now,
      )!.checkedOn!.toISOString(),
    ).toBe("2026-11-01T09:30:00.000Z");
  });
  it("flags undated Google stops only", () => {
    expect(hoursCheckNote({ googlePlaceId: "abc" }, now)).toEqual({
      text: "Hours not checked",
      stale: true,
      checkedOn: null,
    });
    expect(hoursCheckNote({}, now)).toBeNull();
    expect(hoursCheckNote({ hoursCheckedAt: "junk" }, now)).toBeNull();
  });
  it("treats a clock-skewed future date as today", () => {
    expect(note({ hoursCheckedAt: daysAgo(-2) })).toEqual({
      text: "Hours checked today",
      stale: false,
    });
  });
});

describe("staleHoursTip", () => {
  it("speaks up only for stale stops", () => {
    expect(staleHoursTip({ hoursCheckedAt: daysAgo(10) }, now)).toBeNull();
    expect(staleHoursTip({}, now)).toBeNull();
    expect(staleHoursTip({ hoursCheckedAt: daysAgo(130) }, now)).toBe(
      "Hours checked 4 mo ago. Recheck on the Course tab.",
    );
    expect(staleHoursTip({ googlePlaceId: "abc" }, now)).toBe(
      "Hours not checked. Recheck on the Course tab.",
    );
  });
});
