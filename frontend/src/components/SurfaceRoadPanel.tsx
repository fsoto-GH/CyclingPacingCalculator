import type { RouteColourMode } from "./useRouteColourMode";
import { HelpLink } from "./HelpLink";
import type { UnitSystem } from "../types";
import {
  ROAD_COLORS,
  ROAD_LABELS,
  SURFACE_COLORS,
  SURFACE_LABELS,
  unpavedTone,
  type KmRange,
  type RoadGroup,
  type SurfaceClass,
  type SurfaceRoadStats,
} from "../calculator/surfaceRoad";

import type { Light, LightRun } from "../calculator/sun";

const KM_PER_MI = 1.60934;

const LIGHT_COLORS: Readonly<Record<Light, string>> = {
  day: "#d6c27a",
  dawn: "#c084fc",
  dusk: "#c084fc",
  dark: "#312e81",
};

const LIGHT_LABELS: Readonly<Record<Light, string>> = {
  day: "Day",
  dawn: "Dawn",
  dusk: "Dusk",
  dark: "Dark",
};

/** "Sun 7:05 AM" in a time zone. */
function fmtClock(ms: number, tz: string): string {
  return new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
  });
}

/** A distance in the course unit, one decimal: "13.5 mi". */
function fmtLen(km: number, unitSystem: UnitSystem): string {
  const v = unitSystem === "imperial" ? km / KM_PER_MI : km;
  return `${v.toFixed(1)} ${unitSystem === "imperial" ? "mi" : "km"}`;
}

/** A course position without the unit: "249.4". */
function fmtAt(km: number, unitSystem: UnitSystem): string {
  return (unitSystem === "imperial" ? km / KM_PER_MI : km).toFixed(1);
}

function fmtRange(r: KmRange, unitSystem: UnitSystem): string {
  const u = unitSystem === "imperial" ? "mi" : "km";
  return `${u} ${fmtAt(r.startKm, unitSystem)} – ${fmtAt(r.endKm, unitSystem)}`;
}

const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : 0;

// ── Header stat ─────────────────────────────────────────────────────────────

export function UnpavedStat({
  stats,
  unitSystem,
}: {
  stats: SurfaceRoadStats;
  unitSystem: UnitSystem;
}) {
  const tone = unpavedTone(stats.unpavedPct);
  const longest = stats.longestUnpaved
    ? `; longest ${fmtLen(stats.longestUnpaved.endKm - stats.longestUnpaved.startKm, unitSystem)}`
    : "";
  return (
    <span
      className={`split-header-meta-item split-header-meta-item--unpaved split-header-meta-item--unpaved-${tone}`}
      title={`Unpaved: ${fmtLen(stats.unpavedKm, unitSystem)}, ${stats.gravelPct}% tagged gravel${longest}`}
    >
      <i className="fas fa-mound" /> {stats.unpavedPct}% unpaved
    </span>
  );
}

// ── Panel under the split map ───────────────────────────────────────────────

interface StripRun extends KmRange {
  color: string;
  label: string;
  /** Extra tooltip text after the range, such as clock times. */
  note?: string;
}

function Strip({
  runs,
  startKm,
  endKm,
  unitSystem,
  label,
}: {
  runs: StripRun[];
  startKm: number;
  endKm: number;
  unitSystem: UnitSystem;
  label: string;
}) {
  const len = endKm - startKm;
  return (
    <svg
      className="surface-panel-strip"
      viewBox="0 0 1000 1"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      {runs.map((r, i) => (
        <rect
          key={i}
          x={((r.startKm - startKm) / len) * 1000}
          width={Math.max(((r.endKm - r.startKm) / len) * 1000, 0.5)}
          y={0}
          height={1}
          fill={r.color}
        >
          <title>
            {r.label} · {fmtRange(r, unitSystem)} (
            {fmtLen(r.endKm - r.startKm, unitSystem)}){r.note ?? ""}
          </title>
        </rect>
      ))}
    </svg>
  );
}

const SURFACE_ORDER: SurfaceClass[] = ["paved", "gravel", "unpaved", "unknown"];
const ROAD_ORDER: RoadGroup[] = [
  "local",
  "arterial",
  "highway",
  "bike",
  "unknown",
];

export default function SurfaceRoadPanel({
  stats,
  startKm,
  endKm,
  unitSystem,
  mode,
  onModeChange,
  light = null,
}: {
  stats: SurfaceRoadStats;
  startKm: number;
  endKm: number;
  unitSystem: UnitSystem;
  mode: RouteColourMode;
  onModeChange: (m: RouteColourMode) => void;
  /** The light along the split from its ETAs, and the zone to show times in. */
  light?: { runs: LightRun[]; tz: string } | null;
}) {
  const lightStrip: StripRun[] = (light?.runs ?? []).map((r) => ({
    ...r,
    color: LIGHT_COLORS[r.light],
    label: LIGHT_LABELS[r.light],
    note: ` · ${fmtClock(r.startMs, light!.tz)} – ${fmtClock(r.endMs, light!.tz)}`,
  }));
  const lightKinds = new Set(light?.runs.map((r) => r.light) ?? []);
  const surfaceRuns: StripRun[] = stats.surfaceRuns.map((r) => ({
    ...r,
    color: SURFACE_COLORS[r.cls],
    label: SURFACE_LABELS[r.cls],
  }));
  const roadRuns: StripRun[] = stats.roadRuns.map((r) => ({
    ...r,
    color: ROAD_COLORS[r.group],
    label: ROAD_LABELS[r.group],
  }));

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) =>
    fmtAt(startKm + (endKm - startKm) * f, unitSystem),
  );
  const unit = unitSystem === "imperial" ? "mi" : "km";

  const roadParts = ROAD_ORDER.filter(
    (g) => g !== "unknown" && pct(stats.roadKm[g], stats.totalKm) > 0,
  ).map(
    (g) =>
      `${ROAD_LABELS[g].toLowerCase()} ${pct(stats.roadKm[g], stats.totalKm)}%`,
  );
  const highwayAt = stats.highwayStretches
    .slice(0, 3)
    .map((r) => fmtRange(r, unitSystem))
    .join(", ");
  const moreHighway =
    stats.highwayStretches.length > 3
      ? ` and ${stats.highwayStretches.length - 3} more`
      : "";

  const legendSurface = SURFACE_ORDER.filter((c) => stats.surfaceKm[c] > 0);
  const hasHighway = stats.roadKm.highway > 0;
  const hasBike = stats.roadKm.bike > 0;

  return (
    <section className="surface-panel" aria-label="Surface and roads">
      <div className="surface-panel-head">
        <span className="surface-panel-title">
          Surface &amp; roads <HelpLink section="surface-roads" />
        </span>
        <div
          className="surface-panel-mode"
          role="group"
          aria-label="Colour the route by"
        >
          <span className="surface-panel-mode-label">Route</span>
          {(["plain", "surface", "road"] as RouteColourMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`surface-panel-mode-btn${mode === m ? " surface-panel-mode-btn--active" : ""}`}
              aria-pressed={mode === m}
              onClick={() => onModeChange(m)}
            >
              {m === "plain" ? "Plain" : m === "surface" ? "Surface" : "Road"}
            </button>
          ))}
        </div>
      </div>

      <div className="surface-panel-grid">
        {lightStrip.length > 0 && (
          <>
            <span className="surface-panel-rowlabel">Light</span>
            <Strip
              runs={lightStrip}
              startKm={startKm}
              endKm={endKm}
              unitSystem={unitSystem}
              label="Daylight along the split at its ETAs"
            />
          </>
        )}
        <span className="surface-panel-rowlabel">Surface</span>
        <Strip
          runs={surfaceRuns}
          startKm={startKm}
          endKm={endKm}
          unitSystem={unitSystem}
          label="Surface along the split"
        />
        <span className="surface-panel-rowlabel">Road</span>
        <Strip
          runs={roadRuns}
          startKm={startKm}
          endKm={endKm}
          unitSystem={unitSystem}
          label="Road type along the split"
        />
        <span />
        <div className="surface-panel-axis" aria-hidden="true">
          {ticks.map((t, i) => (
            <span key={i}>
              {t}
              {i === ticks.length - 1 ? ` ${unit}` : ""}
            </span>
          ))}
        </div>
      </div>

      <div className="surface-panel-legend">
        {(["day", "dusk", "dark"] as Light[])
          .filter(
            (l) =>
              lightKinds.has(l) || (l === "dusk" && lightKinds.has("dawn")),
          )
          .map((l) => (
            <span key={l} className="surface-panel-key">
              <span
                className="surface-panel-swatch"
                style={{ background: LIGHT_COLORS[l] }}
              />
              {l === "dusk" ? "Dawn/dusk" : LIGHT_LABELS[l]}
            </span>
          ))}
        {legendSurface.map((c) => (
          <span key={c} className="surface-panel-key">
            <span
              className="surface-panel-swatch"
              style={{ background: SURFACE_COLORS[c] }}
            />
            {SURFACE_LABELS[c]}
          </span>
        ))}
        {hasHighway && (
          <span className="surface-panel-key">
            <span
              className="surface-panel-swatch"
              style={{ background: ROAD_COLORS.highway }}
            />
            Highway
          </span>
        )}
        {hasBike && (
          <span className="surface-panel-key">
            <span
              className="surface-panel-swatch"
              style={{ background: ROAD_COLORS.bike }}
            />
            Bike/Ped
          </span>
        )}
      </div>

      <p className="surface-panel-summary">
        <strong>
          {fmtLen(stats.unpavedKm, unitSystem)} unpaved ({stats.unpavedPct}%)
        </strong>
        {stats.unpavedKm > 0 && <> · gravel {stats.gravelPct}%</>}
        {stats.longestUnpaved && (
          <>
            {" "}
            · longest{" "}
            {fmtLen(
              stats.longestUnpaved.endKm - stats.longestUnpaved.startKm,
              unitSystem,
            )}{" "}
            at {fmtRange(stats.longestUnpaved, unitSystem)}
          </>
        )}
        {" · "}
        {stats.rough.length > 0
          ? `rough: ${stats.rough
              .map((r) => `${r.name} ${fmtLen(r.km, unitSystem)}`)
              .join(", ")}`
          : "no rough surfaces"}
        <br />
        Roads: {roadParts.length > 0 ? roadParts.join(" · ") : "no data"}
        {highwayAt && (
          <>
            {" "}
            · highway at {highwayAt}
            {moreHighway}
          </>
        )}
      </p>
    </section>
  );
}
