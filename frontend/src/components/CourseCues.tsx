import { useMemo } from "react";
import tzlookup from "tz-lookup";
import type { GpxTrackPoint, UnitSystem } from "../types";
import type { SurfaceRoadStats } from "../calculator/surfaceRoad";
import {
  DEFAULT_CUE_UNPAVED_MIN_KM,
  climbCues,
  cueShown,
  etaAtKm,
  surfaceCues,
  type CourseCue,
  type CueKind,
} from "../calculator/courseCues";
import { lightAt, type Light } from "../calculator/sun";
import { climbLabel, climbsBetween, type Climb } from "../calculator/climbs";
import { interpolateLatLon } from "../calculator/gpxParser";
import { useAppSettings } from "../AppSettingsContext";
import { HelpLink } from "./HelpLink";

const KM_PER_MI = 1.60934;

const KINDS: { kind: CueKind; label: string; icon: string }[] = [
  { kind: "climb", label: "Climbs", icon: "fa-mountain" },
  { kind: "unpaved", label: "Unpaved", icon: "fa-mound" },
  { kind: "highway", label: "Highway", icon: "fa-car-side" },
];

const LIGHT_LABEL: Record<Light, string> = {
  day: "Day",
  dawn: "Dawn",
  dusk: "Dusk",
  dark: "Dark",
};

/** "Sun 3:34 AM", plus the zone when it isn't the course's own. */
function fmtEta(ms: number, tz: string, courseTz: string): string {
  return new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
    ...(tz !== courseTz ? { timeZoneName: "short" as const } : {}),
  });
}

function unpavedDetail(gravelPct: number): string {
  if (gravelPct >= 90) return "Gravel";
  if (gravelPct > 0) return `${gravelPct}% tagged gravel`;
  return "Type not tagged";
}

/** "+180 m at 5.4%, max 13% · 40% unpaved". */
function climbDetail(c: Climb, imperial: boolean): string {
  const gain = imperial
    ? `${Math.round(c.gainM * 3.28084).toLocaleString()} ft`
    : `${Math.round(c.gainM).toLocaleString()} m`;
  const surface =
    c.unpavedPct == null
      ? ""
      : c.unpavedPct === 0
        ? " · Paved"
        : c.unpavedPct >= 90
          ? " · Unpaved"
          : ` · ${c.unpavedPct}% unpaved`;
  return `+${gain} at ${c.avgPct.toFixed(1)}%, max ${Math.round(c.maxPct)}%${surface}`;
}

interface Row {
  cue: CourseCue;
  eta: string | null;
  light: [Light, Light] | null;
}

/**
 * The Race Sheet's course cues for one split: climbs, long unpaved stretches
 * and highway, in course order, with when the rider gets there and how light
 * it is. Which climbs count, the unpaved cut-off and which kinds show are user
 * settings. Without surface codes (a GPX file) only climbs are listed.
 */
export default function CourseCues({
  stats,
  gpxTrack,
  startKm,
  endKm,
  startMs,
  endMs,
  courseTz,
  unitSystem,
}: {
  /** Surface and road stats; null for a route without surface codes. */
  stats: SurfaceRoadStats | null;
  gpxTrack: GpxTrackPoint[];
  startKm: number;
  endKm: number;
  /** When the rider starts the split and when riding on it ends, ms. */
  startMs: number;
  endMs: number;
  courseTz: string;
  unitSystem: UnitSystem;
}) {
  const { userSettings, updateUserSettings } = useAppSettings();
  const minKm = userSettings.cueUnpavedMinKm ?? DEFAULT_CUE_UNPAVED_MIN_KM;
  const show = userSettings.cueShow ?? {};
  const climbFilter = useMemo(
    () => ({
      minCat: userSettings.climbMinCat,
      steepPct: userSettings.climbSteepPct,
    }),
    [userSettings.climbMinCat, userSettings.climbSteepPct],
  );
  const kinds = KINDS.filter((k) => k.kind === "climb" || stats);
  const shown = (k: CueKind) => cueShown(show, k);

  const imperial = unitSystem === "imperial";
  const unit = imperial ? "mi" : "km";
  const toUnit = (km: number) => (imperial ? km / KM_PER_MI : km);

  const rows = useMemo<Row[]>(() => {
    const split = { startKm, endKm, startMs, endMs };
    const cues = [
      ...climbCues(climbsBetween(gpxTrack, startKm, endKm), climbFilter),
      ...(stats ? surfaceCues(stats, minKm) : []),
    ].sort((x, y) => x.startKm - y.startKm);
    return cues.map((cue) => {
      const at = etaAtKm(cue.startKm, split);
      const until = etaAtKm(cue.endKm, split);
      const a = interpolateLatLon(gpxTrack, cue.startKm);
      const b = interpolateLatLon(gpxTrack, cue.endKm) ?? a;
      if (at == null || until == null || !a || !b) {
        return { cue, eta: null, light: null };
      }
      let tz = courseTz;
      try {
        tz = tzlookup(a.lat, a.lon);
      } catch {
        // Off the map of time zones (at sea): keep the course's.
      }
      return {
        cue,
        eta: fmtEta(at, tz, courseTz),
        light: [lightAt(at, a.lat, a.lon), lightAt(until, b.lat, b.lon)],
      };
    });
  }, [
    stats,
    minKm,
    climbFilter,
    gpxTrack,
    startKm,
    endKm,
    startMs,
    endMs,
    courseTz,
  ]);

  const counts = Object.fromEntries(
    kinds.map(({ kind }) => [
      kind,
      rows.filter((r) => r.cue.kind === kind).length,
    ]),
  ) as Record<CueKind, number>;
  const visible = rows.filter((r) => shown(r.cue.kind));

  const toggle = (k: CueKind) => {
    // Saved on this device first; a failed account sync keeps it here.
    updateUserSettings({ cueShow: { ...show, [k]: !shown(k) } }).catch(
      () => {},
    );
  };

  return (
    <section className="course-cues" aria-label="Course cues">
      <div className="course-cues-head">
        <h4 className="course-cues-title">
          Course cues <HelpLink section="course-cues" />
        </h4>
        <div className="course-cues-filters" role="group" aria-label="Show">
          {kinds.map(({ kind, label, icon }) => (
            <button
              key={kind}
              type="button"
              className={`course-cues-chip course-cues-chip--${kind}`}
              aria-pressed={shown(kind)}
              onClick={() => toggle(kind)}
            >
              <i className={`fas ${icon}`} aria-hidden="true" /> {label}{" "}
              <span className="course-cues-count">{counts[kind]}</span>
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="course-cues-empty">
          {rows.length === 0
            ? stats
              ? `No listed climbs, unpaved stretches of ${toUnit(minKm).toFixed(1)} ${unit} or more, or highway on this split.`
              : "No listed climbs on this split."
            : `${rows.length} hidden: turn on ${kinds
                .filter((k) => !shown(k.kind) && counts[k.kind] > 0)
                .map((k) => k.label)
                .join(
                  " or ",
                )} above to see ${rows.length === 1 ? "it" : "them"}.`}
        </p>
      ) : (
        <div className="course-cues-scroll">
          <table className="course-cues-table">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">{imperial ? "Mile" : "Km"}</th>
                <th scope="col">Length</th>
                <th scope="col">Detail</th>
                <th scope="col">ETA</th>
                <th scope="col">Light</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ cue, eta, light }) => {
                const kind = KINDS.find((k) => k.kind === cue.kind)!;
                const tone =
                  cue.kind === "climb"
                    ? `climb-${cue.climb?.cat ?? "steep"}`
                    : cue.kind === "highway"
                      ? "highway"
                      : (cue.gravelPct ?? 0) >= 90
                        ? "gravel"
                        : "unpaved";
                return (
                  <tr key={`${cue.kind}-${cue.startKm}`}>
                    <td
                      className={`course-cues-type course-cues-type--${tone}`}
                    >
                      <i className={`fas ${kind.icon}`} aria-hidden="true" />{" "}
                      {cue.climb ? climbLabel(cue.climb) : kind.label}
                    </td>
                    <td className="course-cues-num">
                      {toUnit(cue.startKm).toFixed(1)} –{" "}
                      {toUnit(cue.endKm).toFixed(1)}
                    </td>
                    <td className="course-cues-num">
                      {toUnit(cue.endKm - cue.startKm).toFixed(1)} {unit}
                    </td>
                    <td>
                      {cue.climb
                        ? climbDetail(cue.climb, imperial)
                        : cue.kind === "unpaved"
                          ? unpavedDetail(cue.gravelPct ?? 0)
                          : "Motorway, trunk or primary road"}
                    </td>
                    <td className="course-cues-num">{eta ?? "—"}</td>
                    <td>
                      {light ? (
                        <span
                          className={`course-cues-light course-cues-light--${light[0]}`}
                        >
                          {LIGHT_LABEL[light[0]]}
                          {light[1] !== light[0] &&
                            ` → ${LIGHT_LABEL[light[1]]}`}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="course-cues-note">
        {stats
          ? `Climbs, unpaved stretches of ${toUnit(minKm).toFixed(1)} ${unit} or more, and every highway stretch`
          : "Climbs"}{" "}
        as set in Settings, Race Sheet. ETAs are at the start of each, spreading
        the split&rsquo;s riding time evenly over its distance.
      </p>
    </section>
  );
}
