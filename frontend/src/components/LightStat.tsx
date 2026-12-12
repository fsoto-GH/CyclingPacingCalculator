import { useMemo } from "react";
import type { GpxTrackPoint, UnitSystem } from "../types";
import {
  lightAlong,
  lightChanges,
  type Light,
  type LightRun,
} from "../calculator/sun";

const KM_PER_MI = 1.60934;

const NAMES: Record<Light, string> = {
  day: "Day",
  dawn: "Dawn",
  dusk: "Dusk",
  dark: "Night",
};

const ICONS: Record<Light, string> = {
  day: "fa-sun",
  dawn: "fa-cloud-sun",
  dusk: "fa-cloud-sun",
  dark: "fa-moon",
};

/** One split's riding: where it is on the course and when it's ridden (UTC ms). */
export interface LightLeg {
  startKm: number;
  endKm: number;
  startMs: number;
  endMs: number;
}

/**
 * Header stat for when a split or segment rides into other light, such as
 * "Day → Night" or "Night → Dawn". Dawn or dusk between day and night is left
 * out. Hover for where and when each starts. Nothing renders when the light
 * doesn't change.
 */
export function LightStat({
  track,
  legs,
  tz,
  unitSystem,
}: {
  track: GpxTrackPoint[] | null | undefined;
  /** The splits, in course order. */
  legs: LightLeg[];
  /** Zone to show times in. */
  tz: string;
  unitSystem: UnitSystem;
}) {
  const key = legs
    .map((l) => `${l.startKm},${l.endKm},${l.startMs},${l.endMs}`)
    .join(";");
  const changes = useMemo(() => {
    if (!track) return [];
    const runs: LightRun[] = [];
    for (const l of legs) {
      if (!Number.isFinite(l.startMs) || !Number.isFinite(l.endMs)) return [];
      runs.push(...lightAlong(track, l.startKm, l.endKm, l.startMs, l.endMs));
    }
    return lightChanges(runs);
    // `key` stands in for `legs`, which is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, key]);
  if (changes.length < 2) return null;

  const last = changes[changes.length - 1].light;
  const unit = unitSystem === "imperial" ? "mi" : "km";
  const at = (km: number) =>
    (unitSystem === "imperial" ? km / KM_PER_MI : km).toFixed(1);
  const tip = changes
    .slice(1)
    .map(
      (c) =>
        `${NAMES[c.light]} from ${new Date(c.atMs).toLocaleString(undefined, {
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
          timeZone: tz,
        })}, ${unit} ${at(c.atKm)}`,
    )
    .join("\n");

  return (
    <span
      className={`split-header-meta-item split-header-meta-item--light split-header-meta-item--light-${last}`}
      title={tip}
    >
      <i className={`fas ${ICONS[last]}`} />{" "}
      {changes.map((c) => NAMES[c.light]).join(" → ")}
    </span>
  );
}
