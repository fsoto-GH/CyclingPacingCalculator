/**
 * The rider's remembered Quick Setup choices. Kept apart from quickSetup.ts so
 * user settings can load them without the GPX and form code.
 */

export type LeftoverRule = "short" | "merge" | "spread";
export type SegmentMode = "length" | "count" | "points";
export type SplitMode = "length" | "count";

/** Most segments and splits one Quick Setup may build. */
export const MAX_SEGMENTS = 100;
export const MAX_SPLITS = 500;

/**
 * The rider's last Quick Setup choices, kept in their user settings so the
 * dialog opens the way they used it. Distances are kept in km so a change of
 * units does not change what they mean. The course length, route points and
 * transit picks belong to one route and are never kept.
 */
export interface QuickSetupPrefs {
  segmentMode: SegmentMode;
  segmentLengthKm: number;
  segmentCount: number;
  splitMode: SplitMode;
  splitLengthKm: number;
  splitsPerSegment: number;
  leftover: LeftoverRule;
  foldUnderKm: number;
  /** Minutes. */
  sleep: number;
  skipLastSleep: boolean;
  openAutoName: boolean;
}

export const DEFAULT_QUICK_SETUP_PREFS: QuickSetupPrefs = {
  segmentMode: "count",
  segmentLengthKm: 400,
  segmentCount: 1,
  splitMode: "length",
  splitLengthKm: 80,
  splitsPerSegment: 4,
  leftover: "short",
  foldUnderKm: 16,
  sleep: 0,
  skipLastSleep: true,
  openAutoName: false,
};

const KM_PER_MI = 1.60934;

/** The first-time choices, in round numbers of the plan's units. */
export function defaultQuickSetupPrefs(
  unitSystem: "imperial" | "metric",
): QuickSetupPrefs {
  if (unitSystem === "metric") return DEFAULT_QUICK_SETUP_PREFS;
  return {
    ...DEFAULT_QUICK_SETUP_PREFS,
    segmentLengthKm: 250 * KM_PER_MI,
    splitLengthKm: 50 * KM_PER_MI,
    foldUnderKm: 10 * KM_PER_MI,
  };
}

const oneOf = <T extends string>(
  v: unknown,
  options: readonly T[],
  fallback: T,
): T => (options.includes(v as T) ? (v as T) : fallback);

const positive = (v: unknown, fallback: number, max: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max
    ? v
    : fallback;

const nonNegative = (v: unknown, fallback: number, max: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max
    ? v
    : fallback;

/** Stored prefs made safe to use; anything unusable falls back to the default. Never throws. */
export function sanitizeQuickSetupPrefs(
  raw: unknown,
): QuickSetupPrefs | undefined {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw))
    return undefined;
  const r = raw as Record<string, unknown>;
  const d = DEFAULT_QUICK_SETUP_PREFS;
  return {
    segmentMode: oneOf(
      r.segmentMode,
      ["length", "count", "points"] as const,
      d.segmentMode,
    ),
    segmentLengthKm: positive(r.segmentLengthKm, d.segmentLengthKm, 100_000),
    segmentCount: Math.floor(
      positive(r.segmentCount, d.segmentCount, MAX_SEGMENTS),
    ),
    splitMode: oneOf(r.splitMode, ["length", "count"] as const, d.splitMode),
    splitLengthKm: positive(r.splitLengthKm, d.splitLengthKm, 100_000),
    splitsPerSegment: Math.floor(
      positive(r.splitsPerSegment, d.splitsPerSegment, MAX_SPLITS),
    ),
    leftover: oneOf(
      r.leftover,
      ["short", "merge", "spread"] as const,
      d.leftover,
    ),
    foldUnderKm: nonNegative(r.foldUnderKm, d.foldUnderKm, 100_000),
    sleep: nonNegative(r.sleep, d.sleep, 100_000),
    skipLastSleep:
      typeof r.skipLastSleep === "boolean" ? r.skipLastSleep : d.skipLastSleep,
    openAutoName:
      typeof r.openAutoName === "boolean" ? r.openAutoName : d.openAutoName,
  };
}
