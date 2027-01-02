import { useEffect, useMemo, useRef, useState } from "react";
import type { UnitSystem } from "../types";
import {
  TINY_SPLIT,
  defaultQuickSetupPrefs,
  kmToUnits,
  leftoverExample,
  planQuickSetup,
  transitKey,
  unitsToKm,
  type LeftoverRule,
  type PlannedSegment,
  type QuickSetupPrefs,
  type RoutePoint,
  type SegmentMode,
  type SplitMode,
} from "../calculator/quickSetup";
import { SEGMENT_COLORS, distanceLabel, minutesToHms } from "../utils";
import NumberInput from "./NumberInput";
import { TitleWithHelp } from "./HelpLink";

export type QuickSetupAction = "replace" | "append";

export interface QuickSetupResult {
  action: QuickSetupAction;
  segments: PlannedSegment[];
  /** Where the new segments begin on the course (plan units). */
  startAt: number;
  sleep: string;
  skipLastSleep: boolean;
  transitMinutes: Record<string, string>;
  openAutoName: boolean;
  prefs: QuickSetupPrefs;
}

export interface QuickSetupDialogProps {
  open: boolean;
  unitSystem: UnitSystem;
  /** The GPX length in plan units; null without a GPX. */
  gpxTotal: number | null;
  /** Where the current plan ends, plan units (0 when it has no distances). */
  currentEnd: number;
  currentSegments: number;
  routePoints: RoutePoint[];
  prefs: QuickSetupPrefs | undefined;
  onCancel: () => void;
  onBuild: (result: QuickSetupResult) => void;
}

export function QuickSetupDialog(props: QuickSetupDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (props.open && !el.open) el.showModal();
    else if (!props.open && el.open) el.close();
  }, [props.open]);

  return (
    <dialog
      ref={ref}
      className="legend-modal qs-modal"
      onClose={props.onCancel}
    >
      {props.open && <QuickSetupBody {...props} />}
    </dialog>
  );
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const f1 = (x: number) => r1(x).toFixed(1);
const numText = (x: number) => String(r1(x));

const LEFTOVER_LABELS: [LeftoverRule, string][] = [
  ["short", "Short last split"],
  ["merge", "Add to the last split"],
  ["spread", "Spread evenly"],
];

const KIND_LABELS: Record<RoutePoint["kind"], string> = {
  control: "Control",
  waypoint: "Waypoint",
  poi: "POI",
};

/** Equal runs of split lengths: [50, 50, 12.7] → "2 × 50.0", "12.7". */
function runsOf(splits: number[]): { len: number; n: number }[] {
  const runs: { len: number; n: number }[] = [];
  for (const len of splits) {
    const last = runs[runs.length - 1];
    if (last && Math.abs(last.len - len) < 0.05) last.n++;
    else runs.push({ len, n: 1 });
  }
  return runs;
}

/** A split that is not the segment's usual length (a leftover or a merged one). */
const isOdd = (seg: PlannedSegment, len: number) =>
  !seg.transit && Math.abs(len - seg.splits[0]) > 0.15;

function sleepText(min: number): string {
  if (!(min > 0)) return "—";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

function QuickSetupBody({
  unitSystem,
  gpxTotal,
  currentEnd,
  currentSegments,
  routePoints,
  prefs: savedPrefs,
  onCancel,
  onBuild,
}: QuickSetupDialogProps) {
  const prefs = savedPrefs ?? defaultQuickSetupPrefs(unitSystem);
  const unit = distanceLabel(unitSystem);
  const canAppend = currentSegments > 0 && currentEnd > 0;
  const hasPoints = routePoints.length > 0;

  const [action, setAction] = useState<QuickSetupAction>("replace");
  const [totalText, setTotalText] = useState("");
  const [segmentMode, setSegmentMode] = useState<SegmentMode>(
    prefs.segmentMode === "points" && !hasPoints ? "count" : prefs.segmentMode,
  );
  const [segLenText, setSegLenText] = useState(
    numText(kmToUnits(prefs.segmentLengthKm, unitSystem)),
  );
  const [segCountText, setSegCountText] = useState(String(prefs.segmentCount));
  const [splitMode, setSplitMode] = useState<SplitMode>(prefs.splitMode);
  const [splitLenText, setSplitLenText] = useState(
    numText(kmToUnits(prefs.splitLengthKm, unitSystem)),
  );
  const [splitCountText, setSplitCountText] = useState(
    String(prefs.splitsPerSegment),
  );
  const [leftover, setLeftover] = useState<LeftoverRule>(prefs.leftover);
  const [foldText, setFoldText] = useState(
    numText(kmToUnits(prefs.foldUnderKm, unitSystem)),
  );
  const [sleep, setSleep] = useState(prefs.sleep ? String(prefs.sleep) : "");
  const [skipLastSleep, setSkipLastSleep] = useState(prefs.skipLastSleep);
  const [openAutoName, setOpenAutoName] = useState(prefs.openAutoName);
  const [picked, setPicked] = useState<Set<string>>(
    () =>
      new Set(routePoints.filter((p) => p.kind === "control").map((p) => p.id)),
  );
  const [transit, setTransit] = useState<Set<string>>(() => new Set());
  const [transitMinutes, setTransitMinutes] = useState<Record<string, string>>(
    {},
  );
  const [showAllPoints, setShowAllPoints] = useState(false);

  const start = action === "append" ? currentEnd : 0;
  const defaultTotal =
    gpxTotal != null
      ? r1(gpxTotal - start)
      : action === "replace" && currentEnd > 0
        ? currentEnd
        : null;
  const totalTyped = totalText.trim() !== "";
  const total = totalTyped ? parseFloat(totalText) : (defaultTotal ?? NaN);
  const totalShown = totalTyped
    ? totalText
    : defaultTotal != null
      ? numText(defaultTotal)
      : "";

  const segmentValue = parseFloat(
    segmentMode === "count" ? segCountText : segLenText,
  );
  const splitValue = parseFloat(
    splitMode === "count" ? splitCountText : splitLenText,
  );
  const foldUnder = parseFloat(foldText) || 0;

  const pointsInRange = useMemo(
    () =>
      routePoints.filter(
        (p) => p.at > start + 0.05 && p.at < start + (total || 0) - 0.05,
      ),
    [routePoints, start, total],
  );
  const cuts = pointsInRange
    .filter((p) => picked.has(p.id))
    .map((p) => r1(p.at - start));

  // Cheap (at most a few hundred splits), so worked out on each render.
  const plan = planQuickSetup({
    total,
    segmentMode,
    segmentValue,
    cuts,
    splitMode,
    splitValue,
    leftover,
    foldUnder,
    transitStarts: segmentMode === "points" ? [...transit].map(Number) : [],
  });

  const segments = plan.ok ? plan.segments : [];
  const end = r1(start + segments.reduce((a, s) => a + s.length, 0));
  const fitDiff = gpxTotal != null && plan.ok ? r1(end - gpxTotal) : null;

  // The leftover rule only matters where something is divided by a length.
  const leftoverApplies = splitMode === "length" || segmentMode === "length";
  const exampleSeg = segments.filter((s) => !s.transit).slice(-1)[0];
  const example = (rule: LeftoverRule) =>
    splitMode === "length"
      ? leftoverExample(
          exampleSeg?.length ?? total,
          splitValue,
          rule,
          foldUnder,
        )
      : leftoverExample(total, segmentValue, rule, foldUnder);
  const exampleNow = example(leftover);
  const pieceWord = splitMode === "length" ? "split" : "segment";

  const missingTransitTime = segments.some(
    (s) =>
      s.transit && !(parseFloat(transitMinutes[transitKey(s.start)] ?? "") > 0),
  );
  const tiny = segments.some((s) =>
    s.splits.some((len) => !s.transit && len < TINY_SPLIT),
  );
  const warnings: string[] = [];
  if (tiny)
    warnings.push(
      `A split under ${TINY_SPLIT} ${unit} will be built. Raise “Fold a leftover shorter than” or pick another leftover rule.`,
    );
  if (
    totalTyped &&
    gpxTotal != null &&
    fitDiff != null &&
    Math.abs(fitDiff) >= 0.05
  )
    warnings.push(
      `The distance you typed differs from the GPX: the plan will end ${fitDiff < 0 ? "before" : "after"} the route finish.`,
    );
  if (missingTransitTime)
    warnings.push("Enter a time for each transit segment.");

  const sleepMin = parseFloat(sleep) || 0;
  const blocked = !plan.ok || missingTransitTime;
  const segWord = (n: number) => `${n} segment${n === 1 ? "" : "s"}`;
  const buildLabel = plan.ok
    ? `${action === "append" ? "Add" : "Build"} ${segWord(segments.length)} · ${plan.splitCount} split${plan.splitCount === 1 ? "" : "s"}`
    : action === "append"
      ? "Add segments"
      : "Build segments";

  const visiblePoints = showAllPoints
    ? routePoints
    : routePoints.filter((p) => p.kind === "control" || picked.has(p.id));
  const hiddenPointCount = routePoints.length - visiblePoints.length;

  const toggleIn = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };

  const build = () => {
    if (!plan.ok || missingTransitTime) return;
    const km = (text: string, fallback: number) => {
      const v = parseFloat(text);
      return v > 0 ? unitsToKm(v, unitSystem) : fallback;
    };
    const count = (text: string, fallback: number) => {
      const v = Math.floor(parseFloat(text));
      return v >= 1 ? v : fallback;
    };
    onBuild({
      action,
      segments: plan.segments,
      startAt: start,
      sleep: sleep.trim() === "" ? "0" : sleep,
      skipLastSleep,
      transitMinutes,
      openAutoName,
      prefs: {
        segmentMode,
        segmentLengthKm: km(segLenText, prefs.segmentLengthKm),
        segmentCount: count(segCountText, prefs.segmentCount),
        splitMode,
        splitLengthKm: km(splitLenText, prefs.splitLengthKm),
        splitsPerSegment: count(splitCountText, prefs.splitsPerSegment),
        leftover,
        foldUnderKm:
          foldText.trim() === "" ? 0 : km(foldText, prefs.foldUnderKm),
        sleep: sleepMin,
        skipLastSleep,
        openAutoName,
      },
    });
  };

  const pill = (on: boolean) => `qs-pill${on ? " qs-pill--on" : ""}`;
  const segNumberOffset = action === "append" ? currentSegments : 0;

  return (
    <>
      <div className="legend-header">
        <TitleWithHelp help="quick-setup">
          <h2>Quick Setup</h2>
        </TitleWithHelp>
        <button className="legend-close" onClick={onCancel} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="legend-body qs-body">
        <div className="qs-section qs-grid">
          {canAppend && (
            <>
              <span className="qs-label">Build</span>
              <div className="qs-pills" role="group" aria-label="Build">
                <button
                  type="button"
                  className={pill(action === "replace")}
                  aria-pressed={action === "replace"}
                  onClick={() => {
                    setAction("replace");
                    setTotalText("");
                  }}
                >
                  Replace all segments
                </button>
                <button
                  type="button"
                  className={pill(action === "append")}
                  aria-pressed={action === "append"}
                  onClick={() => {
                    setAction("append");
                    setTotalText("");
                  }}
                >
                  Add after current plan ({unit} {f1(currentEnd)})
                </button>
              </div>
            </>
          )}

          <label className="qs-label" htmlFor="qs-total">
            {action === "append" ? "Distance to add" : "Course length"}
          </label>
          <div className="qs-row">
            <NumberInput
              id="qs-total"
              min="0"
              step="any"
              value={totalShown}
              onChange={setTotalText}
              placeholder={gpxTotal == null ? "e.g. 600" : undefined}
            />
            <span className="an-muted">{unit}</span>
            {totalTyped ? (
              <>
                <span className="qs-chip qs-chip--typed">Typed</span>
                {defaultTotal != null && (
                  <button
                    type="button"
                    className="qs-link"
                    onClick={() => setTotalText("")}
                  >
                    {gpxTotal != null ? "Use GPX" : "Use plan"} (
                    {f1(defaultTotal)} {unit})
                  </button>
                )}
              </>
            ) : gpxTotal != null ? (
              <span className="qs-chip">
                {action === "append"
                  ? `Rest of the GPX, ${unit} ${f1(currentEnd)} → ${f1(gpxTotal)}`
                  : "From GPX"}
              </span>
            ) : defaultTotal != null ? (
              <span className="qs-chip">From the current plan</span>
            ) : (
              <span className="an-muted">
                No GPX loaded: enter the distance
              </span>
            )}
          </div>

          <span className="qs-label">Segments</span>
          <div className="qs-row">
            <div className="qs-pills" role="group" aria-label="Segments">
              <button
                type="button"
                className={pill(segmentMode === "length")}
                aria-pressed={segmentMode === "length"}
                onClick={() => setSegmentMode("length")}
              >
                By length
              </button>
              <button
                type="button"
                className={pill(segmentMode === "count")}
                aria-pressed={segmentMode === "count"}
                onClick={() => setSegmentMode("count")}
              >
                By count
              </button>
              {hasPoints && (
                <button
                  type="button"
                  className={pill(segmentMode === "points")}
                  aria-pressed={segmentMode === "points"}
                  onClick={() => setSegmentMode("points")}
                >
                  At route points
                </button>
              )}
            </div>
            {segmentMode === "length" && (
              <>
                <NumberInput
                  aria-label="Segment length"
                  min="0"
                  step="10"
                  value={segLenText}
                  onChange={setSegLenText}
                />
                <span className="an-muted">{unit} each</span>
              </>
            )}
            {segmentMode === "count" && (
              <>
                <NumberInput
                  aria-label="Number of segments"
                  min="1"
                  step="1"
                  value={segCountText}
                  onChange={setSegCountText}
                />
                <span className="an-muted">segments</span>
              </>
            )}
          </div>

          {segmentMode === "points" && (
            <>
              <span className="qs-label qs-label--sub">End segments at</span>
              <div className="qs-points">
                {visiblePoints.map((p) => {
                  const inRange = pointsInRange.includes(p);
                  return (
                    <label
                      key={p.id}
                      className={`qs-point${picked.has(p.id) && inRange ? " qs-point--on" : ""}${inRange ? "" : " qs-point--out"}`}
                      title={
                        inRange
                          ? undefined
                          : "Outside the distance being laid out"
                      }
                    >
                      <input
                        type="checkbox"
                        checked={picked.has(p.id) && inRange}
                        disabled={!inRange}
                        onChange={() => setPicked((s) => toggleIn(s, p.id))}
                      />
                      <span className="qs-point-name">{p.name}</span>
                      <span className="an-muted">
                        {KIND_LABELS[p.kind]} · {unit} {f1(p.at)}
                      </span>
                    </label>
                  );
                })}
                {hiddenPointCount > 0 && (
                  <button
                    type="button"
                    className="qs-link"
                    onClick={() => setShowAllPoints(true)}
                  >
                    Show {hiddenPointCount} more waypoint
                    {hiddenPointCount === 1 ? "" : "s"} and POIs
                  </button>
                )}
                {visiblePoints.length === 0 && hiddenPointCount === 0 && (
                  <span className="an-muted">
                    No route points on this route.
                  </span>
                )}
              </div>
            </>
          )}

          <span className="qs-label">Splits</span>
          <div className="qs-row">
            <div className="qs-pills" role="group" aria-label="Splits">
              <button
                type="button"
                className={pill(splitMode === "length")}
                aria-pressed={splitMode === "length"}
                onClick={() => setSplitMode("length")}
              >
                By length
              </button>
              <button
                type="button"
                className={pill(splitMode === "count")}
                aria-pressed={splitMode === "count"}
                onClick={() => setSplitMode("count")}
              >
                By count
              </button>
            </div>
            {splitMode === "length" ? (
              <>
                <NumberInput
                  aria-label="Split length"
                  min="0"
                  step="5"
                  value={splitLenText}
                  onChange={setSplitLenText}
                />
                <span className="an-muted">{unit} each</span>
              </>
            ) : (
              <>
                <NumberInput
                  aria-label="Splits per segment"
                  min="1"
                  step="1"
                  value={splitCountText}
                  onChange={setSplitCountText}
                />
                <span className="an-muted">per segment</span>
              </>
            )}
          </div>

          {leftoverApplies && (
            <>
              <span className="qs-label qs-label--top">Leftover</span>
              <div className="qs-leftover">
                <div
                  className="qs-leftover-cards"
                  role="radiogroup"
                  aria-label="Leftover"
                >
                  {LEFTOVER_LABELS.map(([rule, label]) => {
                    const ex = example(rule);
                    let text = "";
                    if (ex) {
                      if (rule === "spread")
                        text = `${ex.pieces} ${pieceWord}s of about ${f1(ex.first)} ${unit}.`;
                      else text = `Last ${pieceWord} ${f1(ex.last)} ${unit}.`;
                      if (rule === "short")
                        text = `Keeps each ${pieceWord} at ${f1(ex.first)} ${unit}. ${text}`;
                    }
                    return (
                      <button
                        key={rule}
                        type="button"
                        role="radio"
                        aria-checked={leftover === rule}
                        className={`qs-card${leftover === rule ? " qs-card--on" : ""}`}
                        onClick={() => setLeftover(rule)}
                      >
                        <span className="qs-card-title">{label}</span>
                        <span className="an-muted">{text}</span>
                      </button>
                    );
                  })}
                </div>
                {exampleNow && exampleNow.leftover < 0.05 ? (
                  <span className="an-muted">
                    Nothing left over: it divides evenly.
                  </span>
                ) : (
                  leftover === "short" && (
                    <div className="qs-row qs-row--tight">
                      <label htmlFor="qs-fold">
                        Fold a leftover shorter than
                      </label>
                      <NumberInput
                        id="qs-fold"
                        min="0"
                        step="1"
                        value={foldText}
                        onChange={setFoldText}
                      />
                      <span className="an-muted">
                        {unit} into the {pieceWord} before it
                      </span>
                    </div>
                  )
                )}
              </div>
            </>
          )}

          <label className="qs-label" htmlFor="qs-sleep">
            Sleep
          </label>
          <div className="qs-row">
            <NumberInput
              id="qs-sleep"
              min="0"
              step="15"
              value={sleep}
              onChange={setSleep}
              placeholder="0"
            />
            <span className="an-muted">
              min per segment
              {minutesToHms(sleep) ? ` · ${minutesToHms(sleep)}` : ""}
            </span>
            <label className="qs-check">
              <input
                type="checkbox"
                checked={skipLastSleep}
                onChange={() => setSkipLastSleep((v) => !v)}
              />
              None after the last segment
            </label>
          </div>
        </div>

        <div className="qs-section">
          <div className="an-section-head">
            <h3>Preview</h3>
            {fitDiff != null && (
              <span
                className={`qs-fit an-push${Math.abs(fitDiff) < 0.05 ? " qs-fit--ok" : fitDiff < 0 ? " qs-fit--short" : " qs-fit--over"}`}
              >
                {Math.abs(fitDiff) < 0.05
                  ? `✓ Ends at the GPX finish, ${unit} ${f1(gpxTotal!)}`
                  : fitDiff < 0
                    ? `${f1(-fitDiff)} ${unit} short of the GPX finish`
                    : `${f1(fitDiff)} ${unit} past the GPX finish`}
              </span>
            )}
          </div>

          {!plan.ok ? (
            <p className="qs-error">{plan.error}</p>
          ) : (
            <>
              <div className="qs-bar" aria-hidden="true">
                {action === "append" && (
                  <div
                    className="qs-bar-existing"
                    style={{ flexGrow: currentEnd }}
                  >
                    Current plan
                  </div>
                )}
                {segments.map((seg, i) => {
                  const color =
                    SEGMENT_COLORS[
                      (segNumberOffset + i) % SEGMENT_COLORS.length
                    ];
                  return (
                    <div
                      key={i}
                      className={`qs-bar-seg${seg.transit ? " qs-bar-seg--transit" : ""}`}
                      style={{ flexGrow: seg.length }}
                    >
                      {seg.splits.map((len, j) => (
                        <div
                          key={j}
                          title={`${f1(len)} ${unit}`}
                          className={`qs-bar-split${isOdd(seg, len) ? " qs-bar-split--odd" : ""}`}
                          style={{
                            flexGrow: len,
                            backgroundColor: seg.transit ? undefined : color,
                          }}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="qs-bar-ends an-muted">
                <span>{unit} 0</span>
                <span>
                  {gpxTotal != null
                    ? `GPX finish · ${unit} ${f1(gpxTotal)}`
                    : `${unit} ${f1(end)}`}
                </span>
              </div>

              <div className="qs-table-wrap">
                <table className="qs-table">
                  <thead>
                    <tr>
                      <th scope="col">Segment</th>
                      <th scope="col" className="qs-num">
                        Distance
                      </th>
                      <th scope="col" className="qs-num">
                        Splits
                      </th>
                      <th scope="col">Split lengths ({unit})</th>
                      <th scope="col" className="qs-num">
                        Sleep
                      </th>
                      {segmentMode === "points" && <th scope="col">Transit</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {segments.map((seg, i) => {
                      const key = transitKey(seg.start);
                      const last = i === segments.length - 1;
                      const segSleep =
                        seg.transit || (last && skipLastSleep) ? 0 : sleepMin;
                      return (
                        <tr key={i}>
                          <td>
                            <span
                              className="qs-swatch"
                              style={{
                                background:
                                  SEGMENT_COLORS[
                                    (segNumberOffset + i) %
                                      SEGMENT_COLORS.length
                                  ],
                              }}
                            />
                            Segment {segNumberOffset + i + 1}
                          </td>
                          <td className="qs-num">{f1(seg.length)}</td>
                          <td className="qs-num">{seg.splits.length}</td>
                          <td>
                            <span className="qs-runs">
                              {seg.transit ? (
                                <span className="an-badge an-badge--transit">
                                  Transit
                                </span>
                              ) : (
                                runsOf(seg.splits).map((r, k) => (
                                  <span
                                    key={k}
                                    className={`qs-run${isOdd(seg, r.len) ? " qs-run--odd" : ""}`}
                                  >
                                    {r.n > 1 ? `${r.n} × ` : ""}
                                    {f1(r.len)}
                                  </span>
                                ))
                              )}
                            </span>
                          </td>
                          <td className="qs-num an-muted">
                            {sleepText(segSleep)}
                          </td>
                          {segmentMode === "points" && (
                            <td>
                              <span className="qs-row qs-row--tight">
                                <input
                                  type="checkbox"
                                  aria-label={`Segment ${segNumberOffset + i + 1} is transit`}
                                  checked={transit.has(key)}
                                  onChange={() =>
                                    setTransit((s) => toggleIn(s, key))
                                  }
                                />
                                {seg.transit && (
                                  <NumberInput
                                    aria-label={`Segment ${segNumberOffset + i + 1} transit time (min)`}
                                    className="qs-transit-min"
                                    min="0"
                                    step="15"
                                    placeholder="min"
                                    value={transitMinutes[key] ?? ""}
                                    onChange={(v) =>
                                      setTransitMinutes((m) => ({
                                        ...m,
                                        [key]: v,
                                      }))
                                    }
                                  />
                                )}
                              </span>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {warnings.map((w) => (
            <p key={w} className="qs-warn">
              {w}
            </p>
          ))}
        </div>
      </div>

      <div className="legend-footer an-footer">
        <label className="qs-check qs-check--footer">
          <input
            type="checkbox"
            checked={openAutoName}
            onChange={() => setOpenAutoName((v) => !v)}
          />
          Open Auto-Name after building
        </label>
        <button
          type="button"
          className="action-btn an-btn-ghost"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="action-btn action-btn-export"
          disabled={blocked}
          title={
            blocked
              ? plan.ok
                ? "Enter a time for each transit segment"
                : plan.error
              : undefined
          }
          onClick={build}
        >
          {buildLabel}
        </button>
      </div>
    </>
  );
}
