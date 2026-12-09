import type { StopSearchMode } from "../amenityContext";
import type { UnitSystem } from "../types";
import { fmtStep } from "./searchRadius";
import { STOP_CATEGORIES, STOP_CATEGORY_BY_KEY } from "./stopCategories";

/** Where a search looks: around one point, or along the split's route. */
export type StopSearchWhere = "around" | "along";
export type StopSearchPanel = "types" | "radius" | "anchor" | null;

/** Which point a split map searches around. */
export type StopSearchAnchorKind =
  | "end"
  | "start"
  | "rest"
  | "intermediate"
  | "point";

/** One choice in the search-point menu. */
export interface StopSearchAnchorOption {
  kind: StopSearchAnchorKind;
  label: string;
  /** Says where it is ("mi 52.3", a stop's name) or "not set". */
  detail: string;
  available: boolean;
}

export interface StopSearchCriteria {
  mode: StopSearchMode;
  types: ReadonlySet<string>;
  text: string;
  radiusM: number;
  where: StopSearchWhere;
  /** Names the search point, e.g. "split end" or "mi 49.2". */
  anchorLabel: string;
  /**
   * Names the stretch an along search covers, e.g. "mi 49.2 → end".
   * Leave it out for the whole split.
   */
  alongLabel?: string;
}

/** "Gas Station, Convenience +7", in the picker's order. */
export function describeTypes(types: ReadonlySet<string>): string {
  const labels = STOP_CATEGORIES.filter((c) => types.has(c.key)).map(
    (c) => STOP_CATEGORY_BY_KEY[c.key].label,
  );
  if (labels.length === 0) return "No stop types";
  if (labels.length === STOP_CATEGORIES.length) return "All stop types";
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

/** One line naming what a search looks for and where. */
export function describeSearch(
  c: StopSearchCriteria,
  unitSystem: UnitSystem,
): string {
  const what =
    c.mode === "text" ? `“${c.text.trim()}”` : describeTypes(c.types);
  if (c.where === "along")
    return `${what} along ${c.alongLabel ?? "this split"}`;
  return `${what} · ${fmtStep(c.radiusM, unitSystem)} around ${c.anchorLabel}`;
}

/** A course position, e.g. "mi 84.2" or "km 135.5". */
export function fmtCourseDist(km: number, unitSystem: UnitSystem): string {
  return unitSystem === "imperial"
    ? `mi ${(km / 1.609344).toFixed(1)}`
    : `km ${km.toFixed(1)}`;
}

/**
 * Where an around result sits on the course, relative to the split end:
 * "on course at mi 53.1, 0.80 mi past split end", "…, 0.40 mi before split
 * end", or "on course at split end" within 50 m of it.
 */
export function onCourseText(
  c: { km: number; fromEndKm: number },
  unitSystem: UnitSystem,
): string {
  if (Math.abs(c.fromEndKm) < 0.05) return "on course at split end";
  const gap =
    unitSystem === "imperial"
      ? `${(Math.abs(c.fromEndKm) / 1.609344).toFixed(2)} mi`
      : `${Math.abs(c.fromEndKm).toFixed(2)} km`;
  const side = c.fromEndKm > 0 ? "past" : "before";
  return `on course at ${fmtCourseDist(c.km, unitSystem)}, ${gap} ${side} split end`;
}
