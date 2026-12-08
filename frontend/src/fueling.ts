import { planSweat, type SweatTest } from "./sweatLog";
import type { NutritionPlanDocument } from "fuel-hydration-scheduler";
import {
  isPlanStale,
  validatePlanDocument,
} from "fuel-hydration-scheduler/document";
import type { NutritionSettings } from "./nutritionSettings";
import type { SplitDetail } from "./types";

/** The planner solves splits of 1 minute to 24 hours. */
export const MAX_FUELING_DURATION_MIN = 1440;

export type FluidUnits = "ml" | "floz";
const ML_PER_FL_OZ = 29.5735295625;

/** A small volume as the planner writes it: whole ml, or fl oz to one decimal. */
export function formatFluid(ml: number, units: FluidUnits): string {
  if (units === "floz") return `${(Math.round((ml / ML_PER_FL_OZ) * 10) / 10).toLocaleString()} fl oz`;
  return `${Math.round(ml).toLocaleString()} ml`;
}

/** A split or course total: litres to two decimals, or whole fl oz. */
export function formatFluidTotal(ml: number, units: FluidUnits): string {
  if (units === "floz") return `${Math.round(ml / ML_PER_FL_OZ).toLocaleString()} fl oz`;
  return `${(ml / 1000).toFixed(2)} L`;
}

/** Coverage below this share of a target is flagged on the Fueling tab. */
export const UNDER_TARGET_RATIO = 0.9;

export interface NutrientTotals {
  carbs: number; // g
  sodium: number; // mg
  fluid: number; // ml
}

export interface PlanTotals {
  planned: NutrientTotals;
  target: NutrientTotals;
}

export type FuelingPlanStatus =
  | { kind: "unplannable"; reason: string }
  | { kind: "none" }
  | { kind: "invalid"; reason: string }
  | { kind: "stale"; savedDurationMin: number; totals: PlanTotals }
  | { kind: "current"; totals: PlanTotals };

/**
 * Minutes the rider spends on a split, start to arrival (moving, stopped, and
 * adjustment time). Whole minutes, so a sub-minute pace change does not mark a
 * saved plan as needing re-optimization.
 */
export function splitDurationMin(
  detail: Pick<SplitDetail, "active_time_hours">,
): number {
  return Math.round(detail.active_time_hours * 60);
}

export function planTotals(document: NutritionPlanDocument): PlanTotals {
  const planned = document.events.reduce<NutrientTotals>(
    (sum, event) => ({
      carbs: sum.carbs + event.carbs * event.qty,
      sodium: sum.sodium + event.sodium * event.qty,
      fluid: sum.fluid + event.fluid * event.qty,
    }),
    { carbs: 0, sodium: 0, fluid: 0 },
  );
  const target = document.config.targets.reduce<NutrientTotals>(
    (sum, segment) => {
      const hours = (segment.endMin - segment.startMin) / 60;
      return {
        carbs: sum.carbs + segment.carbsGph * hours,
        sodium: sum.sodium + segment.sodiumMgph * hours,
        fluid: sum.fluid + segment.fluidMlph * hours,
      };
    },
    { carbs: 0, sodium: 0, fluid: 0 },
  );
  return { planned, target };
}

export function addTotals(a: PlanTotals, b: PlanTotals): PlanTotals {
  const add = (x: NutrientTotals, y: NutrientTotals): NutrientTotals => ({
    carbs: x.carbs + y.carbs,
    sodium: x.sodium + y.sodium,
    fluid: x.fluid + y.fluid,
  });
  return {
    planned: add(a.planned, b.planned),
    target: add(a.target, b.target),
  };
}

export function fuelingPlanStatus(
  document: unknown,
  durationMin: number,
): FuelingPlanStatus {
  if (!Number.isFinite(durationMin) || durationMin < 1) {
    return { kind: "unplannable", reason: "This split has no riding time." };
  }
  if (durationMin > MAX_FUELING_DURATION_MIN) {
    return {
      kind: "unplannable",
      reason:
        "Splits longer than 24 hours can’t be planned. Split it on the Course tab.",
    };
  }
  if (document == null) return { kind: "none" };
  let saved: NutritionPlanDocument;
  try {
    saved = validatePlanDocument(document);
  } catch (error) {
    return {
      kind: "invalid",
      reason:
        error instanceof Error
          ? error.message
          : "The saved plan can’t be read.",
    };
  }
  const totals = planTotals(saved);
  if (isPlanStale(saved, durationMin)) {
    return {
      kind: "stale",
      savedDurationMin: saved.config.durationMin,
      totals,
    };
  }
  return { kind: "current", totals };
}

/** "5h 54m", "45m". */
export function formatDurationMin(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/** "0:15" elapsed from the split start. */
export function formatElapsedMin(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export interface CueLine {
  tMin: number;
  items: string[];
}

/**
 * The plan's timed cues, one line per minute. Bottle sips repeat every few
 * minutes, so they are left out unless `includeSips` is set; the cue list is
 * meant for solids, salt, and vest water.
 */
export function planCues(
  document: NutritionPlanDocument,
  includeSips = false,
  units: FluidUnits = "ml",
): CueLine[] {
  const byMinute = new Map<number, string[]>();
  for (const event of [...document.events].sort((a, b) => a.tMin - b.tMin)) {
    if (event.kind === "sip" && !includeSips) continue;
    const tMin = Math.floor(event.tMin);
    const text =
      event.kind === "sip"
        ? `${event.label || `Bottle ${event.bottleNumber}`} sip`
        : event.kind === "water"
          ? `Vest water ${formatFluid(event.fluid * event.qty, units)}`
          : `${event.label}${event.qty > 1 ? ` ×${event.qty}` : ""}`;
    const items = byMinute.get(tMin) ?? [];
    items.push(text);
    byMinute.set(tMin, items);
  }
  return [...byMinute].map(([tMin, items]) => ({ tMin, items }));
}

/**
 * Planner defaults from the user's nutrition settings: cadence and spacing,
 * absorption limits, and the sweat test (in ml). The sweat rate and sodium
 * are the ones typed in Settings, else read from the sweat log (planSweat).
 * With a sweat rate, the planner fills a new plan's fluid and sodium targets.
 */
export function plannerDefaults(settings: NutritionSettings, sweatTests?: SweatTest[], today?: string) {
  const sweat = planSweat(settings, sweatTests, today);
  const ml = (litres: number | null) => (litres == null ? undefined : litres * 1000);
  const rates = {
    carbsGph: settings.targetCarbsGph ?? undefined,
    sodiumMgph: settings.targetSodiumMgph ?? undefined,
    fluidMlph: settings.targetFluidMlph ?? undefined,
  };
  const set = Object.fromEntries(Object.entries(rates).filter(([, value]) => value != null));
  return {
    targets: Object.keys(set).length ? set : undefined,
    slotMin: settings.sipCadenceMin,
    offsetMin: settings.solidOffsetMin,
    solidGapMin: settings.minSolidGapMin,
    concentrationCapPct: settings.concentrationCapPct,
    rollingWindowMin: settings.rollingWindowMin,
    sweatRateMlph: ml(sweat.rateLph),
    sweatSodiumMgL: sweat.sodiumMgL ?? undefined,
    allowedDeficitMl: ml(settings.allowedDeficitL),
    sodiumSharePct: settings.sodiumSharePct,
  };
}
