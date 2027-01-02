/** The rider's limits for the assistant's plan review (planChecks.ts), in hours. */
export interface ReviewLimits {
  /** Longer than this with no open stop: a note. */
  gapNoteHours: number;
  /** Longer than this with no open stop: a warning. */
  gapWarnHours: number;
  /** Longer than this without sleep: a warning. */
  noSleepHours: number;
}

export const REVIEW_LIMIT_DEFAULTS: ReviewLimits = {
  gapNoteHours: 3,
  gapWarnHours: 6,
  noSleepHours: 24,
};

/** Smallest and largest value of each limit. */
export const REVIEW_LIMIT_RANGES: Record<keyof ReviewLimits, [number, number]> =
  {
    gapNoteHours: [0.5, 48],
    gapWarnHours: [0.5, 48],
    noSleepHours: [12, 72],
  };

/** Shorter planned sleep is a nap: it doesn't restart the time without sleep. */
export const MIN_SLEEP_MIN = 90;

/** Stored settings can hold anything; what isn't usable falls back to the default. */
export function normalizeReviewLimits(
  value: unknown,
): ReviewLimits | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const stored = value as Partial<Record<keyof ReviewLimits, unknown>>;
  const limits = { ...REVIEW_LIMIT_DEFAULTS };
  for (const key of Object.keys(limits) as (keyof ReviewLimits)[]) {
    const n = stored[key];
    const [min, max] = REVIEW_LIMIT_RANGES[key];
    if (typeof n === "number" && n >= min && n <= max) limits[key] = n;
  }
  return limits.gapWarnHours > limits.gapNoteHours
    ? limits
    : {
        ...limits,
        gapNoteHours: REVIEW_LIMIT_DEFAULTS.gapNoteHours,
        gapWarnHours: REVIEW_LIMIT_DEFAULTS.gapWarnHours,
      };
}
