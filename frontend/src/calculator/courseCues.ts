import type { KmRange, SurfaceRoadStats } from "./surfaceRoad";
import { climbListed, type Climb, type ClimbFilter } from "./climbs";

/** Unpaved stretches shorter than this are left out by default: 1.5 mi. */
export const DEFAULT_CUE_UNPAVED_MIN_KM = 2.414;
/** Bounds for the setting, km. */
export const CUE_UNPAVED_MIN_KM_RANGE: readonly [number, number] = [0.1, 100];

export type CueKind = "climb" | "unpaved" | "highway";

/** Which kinds of cue the Race Sheet shows; a missing key uses CUE_SHOW_DEFAULTS. */
export type CueShow = Partial<Record<CueKind, boolean>>;

/** Shown until the rider changes it: climbs and unpaved on, highway off. */
export const CUE_SHOW_DEFAULTS: Readonly<Record<CueKind, boolean>> = {
  climb: true,
  unpaved: true,
  highway: false,
};

/** Whether a kind of cue is shown, after the rider's choices. */
export function cueShown(show: CueShow | undefined, kind: CueKind): boolean {
  return show?.[kind] ?? CUE_SHOW_DEFAULTS[kind];
}

export interface CourseCue extends KmRange {
  kind: CueKind;
  /** Unpaved only: share tagged gravel, 0–100, rounded. */
  gravelPct?: number;
  /** Climb only: the climb. */
  climb?: Climb;
}

/** The climbs the rider's settings list, as cues. */
export function climbCues(
  climbs: Climb[],
  filter: ClimbFilter | undefined,
): CourseCue[] {
  return climbs
    .filter((c) => climbListed(c, filter))
    .map((c) => ({
      kind: "climb",
      startKm: c.startKm,
      endKm: c.endKm,
      climb: c,
    }));
}

/**
 * The surface cues on one split: unpaved stretches at least `minUnpavedKm`
 * long and every highway stretch, in course order.
 */
export function surfaceCues(
  stats: SurfaceRoadStats,
  minUnpavedKm: number,
): CourseCue[] {
  const cues: CourseCue[] = [];
  for (const r of stats.unpavedStretches) {
    const km = r.endKm - r.startKm;
    if (km + 1e-9 < minUnpavedKm) continue;
    cues.push({
      kind: "unpaved",
      startKm: r.startKm,
      endKm: r.endKm,
      gravelPct: Math.round((r.gravelKm / km) * 100),
    });
  }
  for (const r of stats.highwayStretches) {
    cues.push({ kind: "highway", startKm: r.startKm, endKm: r.endKm });
  }
  return cues.sort((a, b) => a.startKm - b.startKm);
}

/**
 * When the rider reaches `km`, spreading the split's riding time evenly over
 * its distance (as the intermediate stop's ETA does). Null when the times
 * can't be used.
 */
export function etaAtKm(
  km: number,
  split: { startKm: number; endKm: number; startMs: number; endMs: number },
): number | null {
  const { startKm, endKm, startMs, endMs } = split;
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs < startMs ||
    !(endKm > startKm)
  ) {
    return null;
  }
  const frac = Math.min(1, Math.max(0, (km - startKm) / (endKm - startKm)));
  return startMs + frac * (endMs - startMs);
}

/** A stored cut-off, or undefined when it's missing or out of range. */
export function normalizeCueUnpavedMinKm(v: unknown): number | undefined {
  const [lo, hi] = CUE_UNPAVED_MIN_KM_RANGE;
  return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi
    ? v
    : undefined;
}

/** Stored cue kinds, keeping only known keys with boolean values. */
export function normalizeCueShow(v: unknown): CueShow | undefined {
  if (!v || typeof v !== "object") return undefined;
  const out: CueShow = {};
  for (const k of ["climb", "unpaved", "highway"] as const) {
    const b = (v as Record<string, unknown>)[k];
    if (typeof b === "boolean") out[k] = b;
  }
  return Object.keys(out).length ? out : undefined;
}
