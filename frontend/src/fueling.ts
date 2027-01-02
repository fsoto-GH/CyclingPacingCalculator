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
  if (units === "floz")
    return `${(Math.round((ml / ML_PER_FL_OZ) * 10) / 10).toLocaleString()} fl oz`;
  return `${Math.round(ml).toLocaleString()} ml`;
}

/** A split or course total: litres to two decimals, or whole fl oz. */
export function formatFluidTotal(ml: number, units: FluidUnits): string {
  if (units === "floz")
    return `${Math.round(ml / ML_PER_FL_OZ).toLocaleString()} fl oz`;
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
          ? `Vest water ${vestAmount(event.fluid * event.qty, document.config.vestSipMl, units)}`
          : `${event.label}${event.qty > 1 ? ` ×${event.qty}` : ""}`;
    const items = byMinute.get(tMin) ?? [];
    items.push(text);
    byMinute.set(tMin, items);
  }
  const cues = [...byMinute].map(([tMin, items]) => ({ tMin, items }));
  const makeUp = planMakeUp(document, units);
  if (makeUp)
    cues.push({
      tMin: Math.floor(document.config.durationMin),
      items: [`At the stop · make up ${makeUp}`],
    });
  return cues;
}

/**
 * Vest water as whole sips of the vest's sip size with the amount after it,
 * e.g. "4 sips (120 ml)". Amounts that aren't whole sips (plans saved before
 * vest water was planned in sips) show only the amount.
 */
function vestAmount(
  ml: number,
  sipMl: number | undefined,
  units: FluidUnits,
): string {
  const amount = formatFluid(ml, units);
  if (!sipMl || sipMl <= 0) return amount;
  const sips = Math.round(ml / sipMl);
  if (sips < 1 || Math.abs(ml - sips * sipMl) > 0.5) return amount;
  return `${sips} ${sips === 1 ? "sip" : "sips"} (${amount})`;
}

/**
 * What's left to eat and drink at the stop that ends the split: how far short
 * of its targets the plan ends ("12 g carbs, 200 mg sodium"). Null when it
 * ends on target. Gaps within rounding (the planner's tolerances) don't count.
 */
export function planMakeUp(
  document: NutritionPlanDocument,
  units: FluidUnits = "ml",
): string | null {
  const { planned, target } = planTotals(document);
  const tolerance: NutrientTotals = {
    carbs: Math.max(5, target.carbs * 0.01),
    sodium: Math.max(50, target.sodium * 0.01),
    fluid: Math.max(document.config.vestSipMl, target.fluid * 0.01),
  };
  const short = (key: keyof NutrientTotals) =>
    target[key] - planned[key] > tolerance[key]
      ? target[key] - planned[key]
      : 0;
  const parts = [
    short("carbs") && `${Math.round(short("carbs"))} g carbs`,
    short("sodium") &&
      `${Math.round(short("sodium")).toLocaleString()} mg sodium`,
    short("fluid") && formatFluid(short("fluid"), units),
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/**
 * What a saved plan leaves unused at the end of the split: vest water, bottle
 * sips never drunk, and gels, chews or salt tabs never taken. Empty when
 * everything packed is used.
 */
export function planLeftovers(
  document: NutritionPlanDocument,
  units: FluidUnits = "ml",
): string[] {
  const { config, events } = document;
  const left: string[] = [];
  const vestDrunk = events
    .filter((event) => event.kind === "water")
    .reduce((sum, event) => sum + event.fluid * event.qty, 0);
  const vestLeft = config.vestVolumeMl - vestDrunk;
  if (vestLeft >= 0.5) left.push(`${formatFluid(vestLeft, units)} vest water`);
  config.bottles.forEach((bottle, index) => {
    const drunk = events
      .filter(
        (event) => event.kind === "sip" && event.bottleNumber === index + 1,
      )
      .reduce((sum, event) => sum + event.qty, 0);
    const sipsLeft = bottle.sips - drunk;
    if (sipsLeft <= 0) return;
    const name = bottle.label?.trim()
      ? `Bottle ${index + 1} · ${bottle.label.trim()}`
      : `Bottle ${index + 1}`;
    const sips =
      sipsLeft === bottle.sips ? "all" : `${sipsLeft} of ${bottle.sips}`;
    left.push(
      `${sips} sips of ${name} (${formatFluid((bottle.volumeMl * sipsLeft) / bottle.sips, units)})`,
    );
  });
  for (const item of config.solids) {
    const used = events
      .filter((event) => event.itemId === item.id)
      .reduce((sum, event) => sum + event.qty * item.portion, 0);
    const count = Math.round((item.stock - used) * 2) / 2;
    if (count > 0) left.push(`${item.label} ×${count}`);
  }
  return left;
}

export interface PackLine {
  name: string;
  /** "×9" */
  count: string;
  /** "45 g · 0 mg each" */
  detail: string;
  /** "7 planned", "2 not drunk", "not used · leave home?" or "". */
  note: string;
  /**
   * unused: the plans use none of it; undrunk: some bottles of the mix are
   * never drunk; ok: all of it, or part of a stock of spares.
   */
  status: "ok" | "unused" | "undrunk";
  /** Splits that pack it, in course order. */
  splits: string[];
}

export interface PackList {
  /** Carried from the start: the pack list proper. */
  carried: PackLine[];
  /** Bought on the route, e.g. sodas. */
  bought: PackLine[];
}

const amountText = (value: number) =>
  (Math.round(value * 10) / 10).toLocaleString();

/**
 * Everything the plans use, summed over the course: items carried from the
 * start (the pack list) and items bought on the route. Gels, chews and salt
 * count their stock, with how many the plans use; bottles with a mix count
 * one mix per bottle. Plain water bottles and the vest are left out. Items
 * match by name and values, so "Gel" with 45 g on two splits is one line.
 */
export function packList(
  plans: { name: string; document: NutritionPlanDocument }[],
  units: FluidUnits = "ml",
): PackList {
  interface Entry {
    bought: boolean;
    bottle: boolean;
    order: number;
    name: string;
    count: number;
    planned: number;
    detail: (e: Entry) => string;
    splits: string[];
  }
  const entries = new Map<string, Entry>();
  const add = (
    key: string,
    make: () => Omit<Entry, "count" | "planned" | "splits" | "order">,
    count: number,
    planned: number,
    split: string,
  ) => {
    const entry = entries.get(key) ?? {
      ...make(),
      order: entries.size,
      count: 0,
      planned: 0,
      splits: [],
    };
    entry.count += count;
    entry.planned += planned;
    if (!entry.splits.includes(split)) entry.splits.push(split);
    entries.set(key, entry);
  };

  for (const { name: split, document } of plans) {
    const { config, events } = document;
    config.bottles.forEach((bottle, index) => {
      if (!(bottle.carbs > 0) && !(bottle.sodium > 0)) return; // plain water: nothing to pack
      const bought = bottle.bought === true;
      const label = bottle.label?.trim() ?? "";
      const drunk = events.some(
        (event) => event.kind === "sip" && event.bottleNumber === index + 1,
      )
        ? 1
        : 0;
      const each = `${amountText(bottle.carbs)} g carbs, ${amountText(bottle.sodium)} mg sodium per ${formatFluid(bottle.volumeMl, units)}`;
      add(
        `bottle|${label.toLowerCase()}|${bottle.volumeMl}|${bottle.carbs}|${bottle.sodium}|${bought}`,
        () => ({
          bought,
          bottle: true,
          name: bought ? label || "Bottle" : `${label || "Bottle"} mix`,
          detail: (e) =>
            bought
              ? each
              : `for ${e.count} ${e.count === 1 ? "bottle" : "bottles"} · ${each}`,
        }),
        1,
        drunk,
        split,
      );
    });
    for (const item of config.solids) {
      const bought = item.bought === true;
      const used = events
        .filter((event) => event.itemId === item.id)
        .reduce((sum, event) => sum + event.qty * item.portion, 0);
      const salt = item.type === "salt";
      add(
        `${item.type}|${item.label.trim().toLowerCase()}|${item.carbs}|${item.sodium}|${item.portion}|${bought}`,
        () => ({
          bought,
          bottle: false,
          name: item.label.trim(),
          detail: () =>
            salt
              ? `${amountText(item.sodium)} mg each`
              : `${amountText(item.carbs)} g · ${amountText(item.sodium)} mg each`,
        }),
        item.stock,
        used,
        split,
      );
    }
  }

  const lines = [...entries.values()].sort((a, b) => a.order - b.order);
  const line = (e: Entry): PackLine => {
    const unused = e.planned <= 0.01;
    const short = e.planned < e.count - 0.01;
    const status = unused ? "unused" : short && e.bottle ? "undrunk" : "ok";
    const note =
      status === "unused"
        ? e.bought
          ? "not used"
          : "not used · leave home?"
        : !short
          ? ""
          : e.bottle
            ? `${amountText(e.count - e.planned)} not drunk`
            : `${amountText(e.planned)} planned`;
    return {
      name: e.name,
      count: `×${amountText(e.count)}`,
      detail: e.detail(e),
      note,
      status,
      splits: e.splits,
    };
  };
  return {
    carried: lines.filter((e) => !e.bought && e.count > 0).map(line),
    bought: lines.filter((e) => e.bought && e.count > 0).map(line),
  };
}

/**
 * A cue sheet short enough for an ultra: one line when each bottle starts
 * (which is also when the one before should be empty), one when the last
 * bottle should be finished, each gel, chew and salt as planned, and vest
 * water as one total per hour at the hour mark.
 */
export function planSchedule(
  document: NutritionPlanDocument,
  units: FluidUnits = "ml",
): CueLine[] {
  const events = [...document.events].sort((a, b) => a.tMin - b.tMin);
  // Lines at the same minute, bottles first, then food, then water.
  const lines: { tMin: number; order: number; text: string }[] = [];

  const bottles = new Map<
    number,
    { label: string; first: number; last: number; sips: number }
  >();
  for (const event of events) {
    if (event.kind !== "sip") continue;
    const number = event.bottleNumber ?? 1;
    const bottle = bottles.get(number);
    if (bottle) {
      bottle.last = event.tMin;
      bottle.sips += event.qty;
    } else {
      bottles.set(number, {
        label: event.label || `Bottle ${number}`,
        first: event.tMin,
        last: event.tMin,
        sips: event.qty,
      });
    }
  }
  const drunk = [...bottles.values()].sort((a, b) => a.first - b.first);
  drunk.forEach((bottle, index) => {
    const every =
      bottle.last > bottle.first
        ? Math.round((bottle.last - bottle.first) / (bottle.sips - 1))
        : 0;
    const pace = `· ${bottle.sips} ${bottle.sips === 1 ? "sip" : "sips"}${every ? `, about every ${every} min` : ""}`;
    const previous = drunk[index - 1];
    const start = previous
      ? `Finish ${previous.label} · start ${bottle.label}`
      : `Start ${bottle.label}`;
    lines.push({ tMin: bottle.first, order: 0, text: `${start} ${pace}` });
  });
  const last = drunk[drunk.length - 1];
  if (last && last.last > last.first)
    lines.push({ tMin: last.last, order: 0, text: `Finish ${last.label}` });

  const vestByHour = new Map<number, number>();
  for (const event of events) {
    if (event.kind === "sip") continue;
    if (event.kind === "water") {
      const hour = Math.floor(event.tMin / 60);
      vestByHour.set(
        hour,
        (vestByHour.get(hour) ?? 0) + event.fluid * event.qty,
      );
      continue;
    }
    lines.push({
      tMin: event.tMin,
      order: 1,
      text: `${event.label}${event.qty > 1 ? ` ×${event.qty}` : ""}`,
    });
  }
  for (const [hour, ml] of vestByHour) {
    if (ml < 1) continue;
    const until = Math.min((hour + 1) * 60, document.config.durationMin);
    lines.push({
      tMin: hour * 60,
      order: 2,
      text: `Vest water ${vestAmount(ml, document.config.vestSipMl, units)} before ${formatElapsedMin(until)}`,
    });
  }

  const makeUp = planMakeUp(document, units);
  if (makeUp)
    lines.push({
      tMin: document.config.durationMin,
      order: 3,
      text: `At the stop · make up ${makeUp}`,
    });

  const byMinute = new Map<number, string[]>();
  for (const line of lines.sort(
    (a, b) => a.tMin - b.tMin || a.order - b.order,
  )) {
    const tMin = Math.floor(line.tMin);
    byMinute.set(tMin, [...(byMinute.get(tMin) ?? []), line.text]);
  }
  return [...byMinute].map(([tMin, items]) => ({ tMin, items }));
}

/**
 * Planner defaults from the user's nutrition settings: cadence and spacing,
 * absorption limits, and the sweat test (in ml). The sweat rate and sodium
 * are the ones typed in Settings, else read from the sweat log (planSweat).
 * With a sweat rate, the planner fills a new plan's fluid and sodium targets.
 */
export function plannerDefaults(
  settings: NutritionSettings,
  sweatTests?: SweatTest[],
  today?: string,
) {
  const sweat = planSweat(settings, sweatTests, today);
  const ml = (litres: number | null) =>
    litres == null ? undefined : litres * 1000;
  const rates = {
    carbsGph: settings.targetCarbsGph ?? undefined,
    sodiumMgph: settings.targetSodiumMgph ?? undefined,
    fluidMlph: settings.targetFluidMlph ?? undefined,
  };
  const set = Object.fromEntries(
    Object.entries(rates).filter(([, value]) => value != null),
  );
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
