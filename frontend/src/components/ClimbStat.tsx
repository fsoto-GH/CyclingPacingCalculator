import { useMemo } from "react";
import type { GpxTrackPoint } from "../types";
import { climbLabel, climbListed, climbsBetween } from "../calculator/climbs";
import { useAppSettings } from "../AppSettingsContext";

/**
 * Header stat: how many climbs the rider's settings list on a split or
 * segment. Hover for the mix by category and the steepest pitch. Nothing
 * renders when none are listed.
 */
export function ClimbStat({
  track,
  startKm,
  endKm,
}: {
  track: GpxTrackPoint[] | null | undefined;
  startKm: number | null | undefined;
  endKm: number | null | undefined;
}) {
  const { userSettings } = useAppSettings();
  const { climbMinCat, climbSteepPct } = userSettings;
  const listed = useMemo(
    () =>
      track && startKm != null && endKm != null
        ? climbsBetween(track, startKm, endKm).filter((c) =>
            climbListed(c, { minCat: climbMinCat, steepPct: climbSteepPct }),
          )
        : [],
    [track, startKm, endKm, climbMinCat, climbSteepPct],
  );
  if (listed.length === 0) return null;

  const byLabel = new Map<string, number>();
  for (const c of listed) {
    const l = climbLabel(c);
    byLabel.set(l, (byLabel.get(l) ?? 0) + 1);
  }
  const order = ["HC", "Cat 1", "Cat 2", "Cat 3", "Cat 4", "Steep"];
  const mix = [...byLabel.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([l, n]) => `${n} × ${l}`)
    .join(", ");
  const steepest = Math.round(Math.max(...listed.map((c) => c.maxPct)));

  return (
    <span
      className="split-header-meta-item split-header-meta-item--climbs"
      title={`Climbs: ${mix}; steepest ${steepest}%`}
    >
      <i className="fas fa-mountain" /> {listed.length}{" "}
      {listed.length === 1 ? "climb" : "climbs"}
    </span>
  );
}
