import type { UnitSystem } from "../types";

// Preset radius steps per unit system. From WARN_INDEX up, searches can be slow.
const IMPERIAL_STEPS_MI = [0.5, 1, 2, 3, 5, 10, 15, 25];
const METRIC_STEPS_KM = [1, 2, 5, 8, 10, 15, 25, 40];
export const WARN_INDEX = 4;

export function stepsForUnit(unitSystem: UnitSystem): number[] {
  return unitSystem === "imperial"
    ? IMPERIAL_STEPS_MI.map((mi) => mi * 1609.34)
    : METRIC_STEPS_KM.map((km) => km * 1000);
}

export function closestStepIndex(radiusM: number, steps: number[]): number {
  let best = 0;
  let bestDiff = Infinity;
  steps.forEach((s, i) => {
    const diff = Math.abs(s - radiusM);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

export function fmtStep(stepM: number, unitSystem: UnitSystem): string {
  if (unitSystem === "imperial") {
    const mi = stepM / 1609.34;
    return `${mi % 1 === 0 ? mi.toFixed(0) : mi.toFixed(1)} mi`;
  }
  const km = stepM / 1000;
  return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} km`;
}
