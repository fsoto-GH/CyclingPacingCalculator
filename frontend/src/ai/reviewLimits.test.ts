import { describe, expect, it } from "vitest";
import { normalizeReviewLimits, REVIEW_LIMIT_DEFAULTS } from "./reviewLimits";

describe("normalizeReviewLimits", () => {
  it("keeps usable limits, range ends included", () => {
    const limits = { gapNoteHours: 0.5, gapWarnHours: 48, noSleepHours: 72 };
    expect(normalizeReviewLimits(limits)).toEqual(limits);
  });

  it.each([undefined, null, "3", 3, true])("reads %s as unset", (junk) => {
    expect(normalizeReviewLimits(junk)).toBeUndefined();
  });

  it("fills in missing limits and drops unknown keys", () => {
    expect(normalizeReviewLimits({ noSleepHours: 30, other: 1 })).toEqual({
      ...REVIEW_LIMIT_DEFAULTS,
      noSleepHours: 30,
    });
    expect(normalizeReviewLimits({})).toEqual(REVIEW_LIMIT_DEFAULTS);
  });

  it("replaces values out of range or not a number with the default", () => {
    expect(
      normalizeReviewLimits({
        gapNoteHours: 0.4,
        gapWarnHours: 49,
        noSleepHours: 11,
      }),
    ).toEqual(REVIEW_LIMIT_DEFAULTS);
    expect(
      normalizeReviewLimits({
        gapNoteHours: "4",
        gapWarnHours: NaN,
        noSleepHours: Infinity,
      }),
    ).toEqual(REVIEW_LIMIT_DEFAULTS);
  });

  it("resets the no-open-stop pair, not the sleep limit, when warn isn't above note", () => {
    for (const gapWarnHours of [5, 4]) {
      expect(
        normalizeReviewLimits({
          gapNoteHours: 5,
          gapWarnHours,
          noSleepHours: 30,
        }),
      ).toEqual({
        ...REVIEW_LIMIT_DEFAULTS,
        noSleepHours: 30,
      });
    }
    // The default warn (6) is what a lone note is held against.
    expect(normalizeReviewLimits({ gapNoteHours: 7 })).toEqual(
      REVIEW_LIMIT_DEFAULTS,
    );
  });
});
