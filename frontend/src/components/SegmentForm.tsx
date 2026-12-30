import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  lazy,
  Suspense,
} from "react";

const TransitSegmentMap = lazy(() => import("./TransitSegmentMap"));
import type {
  SegmentForm,
  SplitForm as SplitFormType,
  UnitSystem,
  Mode,
  SplitGpxProfile,
  GpxTrackPoint,
  SplitDetail,
  SegmentDetail,
  SubSplitMode,
} from "../types";
import {
  speedLabel,
  distanceLabel,
  minutesToHms,
  SEGMENT_COLORS,
} from "../utils";
import {
  buildDetailedNearDetail,
  buildSegmentTimezoneSequence,
  checkArrivalVsHoursDetailed,
  dayIndexInTimezone,
  formatArrivalTimeWithTz,
  hoursLabelForEntry,
} from "../timeMath";
import { getTrackPointHighlightIndices } from "../calculator/gpxParser";
import { cloneIntermediateRestStop, makeDefaultSplit } from "../defaults";
import { hasTransitDroppableIntermediate } from "../calculator/hiddenStops";
import TimeInput from "./TimeInput";
import { SteepBadge } from "./GradeTooltip";
import SplitFormComponent, { type SplitPanelTab } from "./SplitForm";
import RestStopFormComponent from "./RestStopForm";
import type { RestStopForm } from "../types";
import { FieldError } from "./FieldError";
import NumberInput from "./NumberInput";
import ConfirmModal from "./ConfirmModal";
import InsertZone from "./InsertZone";
import MapErrorBoundary from "./MapErrorBoundary";
import TransitLegLayout, { type TransitListProps } from "./TransitLegLayout";
import { UnpavedStat } from "./SurfaceRoadPanel";
import { ClimbStat } from "./ClimbStat";
import { computeSurfaceRoadStats } from "../calculator/surfaceRoad";

interface SegmentFormProps {
  segIndex: number;
  value: SegmentForm;
  onChange: (val: SegmentForm) => void;
  unitSystem: UnitSystem;
  mode: Mode;
  gpxProfiles?: SplitGpxProfile[] | null;
  gpxTrack?: GpxTrackPoint[] | null;
  courseTz: string;
  splitStatuses?: ("over" | "under-last" | null)[];
  cityLabels?: (string | null)[];
  cityFetching?: boolean[];
  /** Whether this segment is the last segment in the course */
  isLastSeg?: boolean;
  /** Cumulative course distance at end of each split, in user units */
  cumulativeDists?: (number | null)[];
  /** Total GPX track length in user units */
  gpxTotalDist?: number | null;
  /** Cumulative course distance at the START of this segment (end of prev segment), in user units */
  segmentStartDist?: number | null;
  /** City label at the start of this segment (end of prev segment's last split) */
  segmentStartCity?: string | null;
  /**
   * Increment this number to programmatically expand this segment and scroll
   * it into view. Use with a paired splitExpandSignal to also open a split.
   */
  expandSignal?: number;
  /** Which split index should be expanded when expandSignal fires (-1 = none) */
  expandSplitIdx?: number;
  /** The tab that split opens on (e.g. Stops, from a hidden-stop link). */
  expandTab?: SplitPanelTab;
  /** Increment to collapse this segment and all its splits. */
  collapseSignal?: number;
  /** Increment to expand this segment and all its splits without scrolling. */
  expandAllSignal?: number;
  /** Calculated split results for inline display inside each SplitForm. */
  splitResults?: (SplitDetail | null)[];
  /** Calculated segment result for inline display at segment level. */
  segmentResult?: SegmentDetail | null;
  /** Course-level sub-split mode default; splits may override. */
  courseSplitMode: SubSplitMode;
  /** Total number of segments in the course */
  totalSegments?: number;
  onMoveSplitToPrevSeg?: (splitIdx: number) => void;
  onMoveSplitToNextSeg?: (splitIdx: number) => void;
  onDeleteSplit?: (splitIdx: number) => void;
  canDeleteSegment?: boolean;
  onDeleteSegment?: () => void;
  onInsertSplitAfter?: (splitIdx: number) => void;
  /** A split map moved its split's end to this course km. */
  onMoveSplitEnd?: (
    splitIdx: number,
    newEndKm: number,
    restPatch?: Partial<RestStopForm>,
  ) => void;
  /** Per split: how far its end can move (the next split's end km). */
  moveEndMaxKms?: (number | null)[];
  /** Whether the immediately preceding segment is in transit (nullified) mode */
  prevSegNullified?: boolean;
  /** Whether the immediately following segment is in transit (nullified) mode */
  nextSegNullified?: boolean;
  etaMarginOpen?: number;
  etaMarginClose?: number;
  onZoomToSegment?: () => void;
  onZoomToSplit?: (splitIdx: number) => void;
  rwgpsRouteId?: number | null;
}

interface EtaInfo {
  status: "open" | "near-open" | "near-close" | "closed";
  statusWord: string;
  hoursLabel: string;
  nearDetail: string | null;
  arrivalTime: string;
}

export default function SegmentFormComponent({
  segIndex,
  value,
  onChange,
  unitSystem,
  mode,
  gpxProfiles,
  gpxTrack,
  courseTz,
  splitStatuses,
  cityLabels,
  cityFetching,
  isLastSeg,
  cumulativeDists,
  gpxTotalDist,
  segmentStartDist,
  segmentStartCity,
  expandSignal,
  expandTab,
  expandSplitIdx = -1,
  collapseSignal,
  expandAllSignal,
  splitResults,
  courseSplitMode,
  totalSegments = 1,
  onMoveSplitToPrevSeg,
  onMoveSplitToNextSeg,
  onDeleteSplit,
  canDeleteSegment,
  onDeleteSegment,
  onInsertSplitAfter,
  onMoveSplitEnd,
  moveEndMaxKms,
  prevSegNullified = false,
  nextSegNullified = false,
  etaMarginOpen = 15,
  etaMarginClose = 7,
  onZoomToSegment,
  onZoomToSplit,
  rwgpsRouteId,
}: SegmentFormProps) {
  const [collapsed, setCollapsed] = useState(true);
  // Increments whenever this segment becomes collapsed — used to collapse all child splits.
  const [splitCollapseSignal, setSplitCollapseSignal] = useState(0);
  const prevCollapsed = useRef(true);
  const segRootRef = useRef<HTMLDivElement | null>(null);
  const hasOptionalValues =
    !!value.down_time_ratio ||
    !!value.split_delta ||
    !!value.moving_speed ||
    !!value.min_moving_speed;
  const [showOptional, setShowOptional] = useState(hasOptionalValues);
  const update = useCallback(
    (patch: Partial<SegmentForm>) => onChange({ ...value, ...patch }),
    [onChange, value],
  );
  const sLabel = speedLabel(unitSystem);
  const dLabel = distanceLabel(unitSystem);
  const prefix = `seg${segIndex}`;
  const segColor = SEGMENT_COLORS[segIndex % SEGMENT_COLORS.length];
  const [isEditingName, setIsEditingName] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmDeleteSegmentOpen, setConfirmDeleteSegmentOpen] =
    useState(false);
  const [confirmTransitOpen, setConfirmTransitOpen] = useState(false);
  // A transit segment keeps only its first split, and no intermediate stop.
  const firstInterm = value.splits[0]?.intermediate_stop;
  const intermToDrop = hasTransitDroppableIntermediate(firstInterm);
  const firstIntermName =
    firstInterm?.name.trim() || firstInterm?.address.trim() || "";
  const makeTransit = () =>
    update({
      nullified: true,
      splitCount: "1",
      splits: value.splits
        .slice(0, 1)
        .map((sp) => ({
          ...sp,
          intermediate_stop: cloneIntermediateRestStop(),
        })),
    });
  const [confirmReduceSplitsOpen, setConfirmReduceSplitsOpen] = useState(false);
  const [pendingSplitCountRaw, setPendingSplitCountRaw] = useState<
    string | null
  >(null);
  const [
    pendingDeletedSplitDistanceCount,
    setPendingDeletedSplitDistanceCount,
  ] = useState(0);
  const [targetSplitIdx, setTargetSplitIdx] = useState<number>(-1);
  const [targetSplitSignal, setTargetSplitSignal] = useState(0);
  const [targetSplitTab, setTargetSplitTab] = useState<
    SplitPanelTab | undefined
  >(undefined);
  const [transitJumpPulse, setTransitJumpPulse] = useState(false);
  const transitPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const splitHasDistanceValue = (split: SplitFormType): boolean => {
    const raw = split.distance?.trim();
    if (!raw) return false;
    return !Number.isNaN(Number(raw));
  };

  const applySplitCountChange = (raw: string) => {
    update({ splitCount: raw });
    const n = parseInt(raw, 10);
    if (!isNaN(n) && n > 0) {
      const curr = value.splits;
      if (n > curr.length) {
        const extra: SplitFormType[] = Array.from(
          { length: n - curr.length },
          makeDefaultSplit,
        );
        update({ splitCount: raw, splits: [...curr, ...extra] });
      } else if (n < curr.length) {
        update({ splitCount: raw, splits: curr.slice(0, n) });
      }
    }
  };

  // When segment transitions to collapsed, cascade a collapse to all splits
  useEffect(() => {
    if (collapsed && !prevCollapsed.current) {
      setSplitCollapseSignal((s) => s + 1);
    }
    prevCollapsed.current = collapsed;
  }, [collapsed]);

  // Expand + scroll when CourseMap popup navigates here.
  // lastFiredExpandRef guards against re-firing on remount (e.g. page change)
  // when mapNavTarget still holds a stale signal from a previous navigation.
  const lastFiredExpandRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!expandSignal || expandSignal === lastFiredExpandRef.current) return;
    lastFiredExpandRef.current = expandSignal;
    setCollapsed(false);
    if (value.nullified) {
      setTransitJumpPulse(true);
      if (transitPulseTimerRef.current !== null) {
        clearTimeout(transitPulseTimerRef.current);
      }
      transitPulseTimerRef.current = setTimeout(() => {
        setTransitJumpPulse(false);
        transitPulseTimerRef.current = null;
      }, 2200);
    }
    if (expandSplitIdx >= 0) {
      setTargetSplitIdx(expandSplitIdx);
      setTargetSplitTab(expandTab);
      setTargetSplitSignal((s) => s + 1);
    }
    // Scroll after the DOM has expanded
    requestAnimationFrame(() => {
      segRootRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
    return () => {
      // Reset on unmount so fresh mounts (StrictMode remount or page flip) can fire again
      lastFiredExpandRef.current = undefined;
    };
  }, [expandSignal, expandSplitIdx, value.nullified]);

  useEffect(() => {
    return () => {
      if (transitPulseTimerRef.current !== null) {
        clearTimeout(transitPulseTimerRef.current);
      }
    };
  }, []);

  // Clear the split-expand signal after SplitForm children have consumed it.
  // React fires children's effects before parents', so splits get to read the
  // signal first; then this effect resets it so stale values don't re-fire
  // when splits unmount/remount (e.g. segment collapse → expand).
  useEffect(() => {
    if (targetSplitSignal > 0) {
      setTargetSplitSignal(0);
      setTargetSplitIdx(-1);
    }
  }, [targetSplitSignal]);

  useEffect(() => {
    if (!collapseSignal) return;
    setCollapsed(true);
  }, [collapseSignal]);

  useEffect(() => {
    if (!expandAllSignal) return;
    setCollapsed(false);
  }, [expandAllSignal]);

  const handleSplitCountChange = (raw: string) => {
    const n = parseInt(raw, 10);
    if (!isNaN(n) && n > 0 && n < value.splits.length) {
      const removedSplits = value.splits.slice(n);
      const removedWithDistance = removedSplits.filter(
        splitHasDistanceValue,
      ).length;
      if (removedWithDistance > 0) {
        setPendingSplitCountRaw(raw);
        setPendingDeletedSplitDistanceCount(removedWithDistance);
        setConfirmReduceSplitsOpen(true);
        return;
      }
    }
    applySplitCountChange(raw);
  };

  const updateSplit = (i: number, split: SplitFormType) => {
    const next = [...value.splits];
    next[i] = split;
    update({ splits: next });
  };

  const totalDist = (() => {
    if (mode === "target_distance") {
      // In target distance mode, distances are markers; total is the last split's distance
      for (let i = value.splits.length - 1; i >= 0; i--) {
        const d = parseFloat(value.splits[i].distance);
        if (!isNaN(d) && d > 0) return d;
      }
      return 0;
    }
    return value.splits.reduce((sum, s) => {
      const d = parseFloat(s.distance);
      return sum + (isNaN(d) ? 0 : d);
    }, 0);
  })();

  const sleepHms = minutesToHms(value.sleep_time);
  const displayName = value.name?.trim() || null;
  const headerTitle = displayName || `Segment ${segIndex + 1}`;

  const elevUnit = unitSystem === "imperial" ? "ft" : "m";
  const toElevUnit = (m: number) =>
    (unitSystem === "imperial"
      ? Math.round(m * 3.28084)
      : Math.round(m)
    ).toLocaleString();

  const lastSplitIdx = value.splits.length - 1;
  const segCumulativeDist = cumulativeDists?.[lastSplitIdx] ?? null;
  const segEndCity = cityLabels?.[lastSplitIdx] ?? null;
  const segEndCityFetching = cityFetching?.[lastSplitIdx] ?? false;
  const segTzSequence = buildSegmentTimezoneSequence(
    value.splits,
    courseTz,
    gpxProfiles,
  );

  // Transit segments don't render SplitForm, so mirror split-level timezone
  // auto-detection here to keep transit end timezone in sync with GPX.
  const transitSplit = value.splits[0] ?? null;
  const detectedTransitEndTz =
    gpxProfiles && gpxProfiles.length > 0
      ? (gpxProfiles[gpxProfiles.length - 1]?.endTimezone ?? null)
      : null;

  useEffect(() => {
    if (!value.nullified || !transitSplit) return;
    if (transitSplit.tzManuallySet) return;

    if (detectedTransitEndTz && detectedTransitEndTz !== courseTz) {
      if (
        !transitSplit.differentTimezone ||
        transitSplit.timezone !== detectedTransitEndTz
      ) {
        update({
          splits: [
            {
              ...transitSplit,
              differentTimezone: true,
              timezone: detectedTransitEndTz,
            },
          ],
        });
      }
    } else if (
      detectedTransitEndTz === courseTz &&
      transitSplit.differentTimezone
    ) {
      // Not while the zone isn't known: the plan may be open without its route.
      update({
        splits: [
          {
            ...transitSplit,
            differentTimezone: false,
          },
        ],
      });
    }
  }, [courseTz, detectedTransitEndTz, transitSplit, value.nullified, update]);

  // Aggregate GPX stats across all splits
  const validProfiles = (gpxProfiles ?? []).filter(
    (p): p is SplitGpxProfile => p != null,
  );
  const rwgpsHighlightUrl = useMemo(() => {
    if (!rwgpsRouteId || !gpxTrack || validProfiles.length === 0) return null;
    const firstProfile = validProfiles[0];
    const lastProfile = validProfiles[validProfiles.length - 1];
    const indices = getTrackPointHighlightIndices(
      gpxTrack,
      firstProfile.startKm,
      lastProfile.endKm,
    );
    if (!indices) return null;
    return `https://ridewithgps.com/routes/${rwgpsRouteId}?highlight=${indices[0]}-${indices[1]}`;
  }, [gpxTrack, rwgpsRouteId, validProfiles]);
  // Surface over the whole segment, so a stretch across a split end counts once.
  const segStartKm = validProfiles[0]?.startKm;
  const segEndKm = validProfiles[validProfiles.length - 1]?.endKm;
  const segSurfaceRoad = useMemo(
    () =>
      gpxTrack && segStartKm != null && segEndKm != null
        ? computeSurfaceRoadStats(gpxTrack, segStartKm, segEndKm)
        : null,
    [gpxTrack, segStartKm, segEndKm],
  );
  const aggGpx =
    validProfiles.length > 0
      ? (() => {
          const elevGainM = validProfiles.reduce((s, p) => s + p.elevGainM, 0);
          const elevLossM = validProfiles.reduce((s, p) => s + p.elevLossM, 0);
          const totalDistKm =
            validProfiles[validProfiles.length - 1].endKm -
            validProfiles[0].startKm;
          const avgGradePct =
            totalDistKm > 0
              ? ((elevGainM - elevLossM) / (totalDistKm * 1000)) * 100
              : 0;
          const totalSteepKm = validProfiles.reduce((s, p) => {
            const splitDistKm = p.endKm - p.startKm;
            return s + (p.steepPct / 100) * splitDistKm;
          }, 0);
          const steepPct =
            totalDistKm > 0
              ? Math.round((totalSteepKm / totalDistKm) * 100)
              : 0;
          // Aggregate grade buckets (distance-weighted)
          const bucketKeys = [
            "b2",
            "b4",
            "b6",
            "b8",
            "b10",
            "b12",
            "b14",
            "b16",
            "b18",
            "b18plus",
            "bn2",
            "bn4",
            "bn6",
            "bn8",
            "bn10",
            "bn12",
            "bn14",
            "bn16",
            "bn18",
            "bn18plus",
          ] as const;
          const bucketSumKm = Object.fromEntries(
            bucketKeys.map((k) => [k, 0]),
          ) as Record<(typeof bucketKeys)[number], number>;
          for (const p of validProfiles) {
            const splitDistKm = p.endKm - p.startKm;
            for (const k of bucketKeys) {
              bucketSumKm[k] += (p.gradeBuckets[k] / 100) * splitDistKm;
            }
          }
          const gradeBuckets = Object.fromEntries(
            bucketKeys.map((k) => [
              k,
              totalDistKm > 0
                ? Math.round((bucketSumKm[k] / totalDistKm) * 100)
                : 0,
            ]),
          ) as Record<(typeof bucketKeys)[number], number>;
          const minGradePct = Math.min(
            ...validProfiles.map((p) => p.minGradePct),
          );
          const maxGradePct = Math.max(
            ...validProfiles.map((p) => p.maxGradePct),
          );
          return {
            elevGainM: Math.round(elevGainM),
            elevLossM: Math.round(elevLossM),
            avgGradePct,
            steepPct,
            gradeBuckets,
            minGradePct,
            maxGradePct,
          };
        })()
      : null;

  const transitEtaInfo: EtaInfo | null = (() => {
    const transitSplitResult = splitResults?.[0] ?? null;
    const transitSplit = value.splits[0];
    if (
      !value.nullified ||
      !transitSplitResult ||
      !transitSplit ||
      !transitSplit.rest_stop.enabled
    ) {
      return null;
    }

    const rs = transitSplit.rest_stop;
    const tz =
      transitSplitResult.end_timezone ||
      (transitSplit.differentTimezone && transitSplit.timezone
        ? transitSplit.timezone
        : courseTz);
    const dayIdx = dayIndexInTimezone(transitSplitResult.end_time, tz);
    const entry = rs.sameHoursEveryDay ? rs.allDays : rs.perDay[dayIdx];
    const status = checkArrivalVsHoursDetailed(
      transitSplitResult.end_time,
      entry,
      tz,
      etaMarginOpen,
      etaMarginClose,
    );
    if (!status) return null;

    const hoursLabel = hoursLabelForEntry(entry);
    const nearDetail =
      status === "near-open" || status === "near-close"
        ? buildDetailedNearDetail(
            status,
            transitSplitResult.end_time,
            entry,
            tz,
          )
        : null;

    const statusWords: Record<string, string> = {
      open: "Open",
      "near-open": "Near open",
      "near-close": "Near close",
      closed: "Closed",
    };

    const arrivalTime = formatArrivalTimeWithTz(
      transitSplitResult.end_time,
      tz,
    );

    return {
      status,
      statusWord: statusWords[status],
      hoursLabel,
      nearDetail,
      arrivalTime,
    };
  })();

  return (
    <div
      className={`segment-form${transitJumpPulse ? " segment-form--transit-jump-pulse" : ""}`}
      ref={segRootRef}
    >
      <div
        className="segment-header"
        role="button"
        tabIndex={0}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
        onKeyDown={(e) => {
          if (
            (e.key === "Enter" || e.key === " ") &&
            e.target === e.currentTarget
          ) {
            e.preventDefault();
            setCollapsed(!collapsed);
          }
        }}
      >
        <span className="collapse-icon" style={{ color: segColor }}>
          {collapsed ? (
            <i className="fas fa-chevron-right" />
          ) : (
            <i className="fas fa-chevron-down" />
          )}
        </span>
        <div className="split-header-left">
          <div className="split-header-titlerow">
            {isEditingName ? (
              <input
                ref={nameInputRef}
                className="split-header-name-input"
                type="text"
                value={value.name ?? ""}
                placeholder={`Segment ${segIndex + 1}`}
                style={{ fontSize: "0.95rem" }}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => update({ name: e.target.value })}
                onBlur={() => setIsEditingName(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") {
                    setIsEditingName(false);
                    e.preventDefault();
                  }
                }}
              />
            ) : (
              <span
                className="split-header-title split-header-title--editable"
                style={{ fontSize: "0.95rem" }}
                title="Click to rename"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsEditingName(true);
                  setTimeout(() => nameInputRef.current?.focus(), 0);
                }}
              >
                {value.nullified && (
                  <i
                    className="fa-solid fa-forward-fast"
                    title="Transit segment — fixed elapsed time"
                    style={{ marginRight: "0.4em", opacity: 0.8 }}
                  />
                )}
                {headerTitle}
                {splitStatuses?.some((s) => s === "over") && (
                  <span className="gpx-dist-asterisk gpx-dist-asterisk--over">
                    {` ${splitStatuses.filter((x) => x === "over").length} over`}
                  </span>
                )}
                {splitStatuses?.some((s) => s === "under-last") && (
                  <span className="gpx-dist-asterisk gpx-dist-asterisk--under">
                    {` ${splitStatuses.filter((x) => x === "under-last").length} under`}
                  </span>
                )}
              </span>
            )}
          </div>
          {aggGpx && (
            <div className="split-header-meta">
              {totalDist > 0 && (
                <span
                  className="split-header-meta-item split-header-meta-item--dist"
                  title="Segment distance"
                >
                  {totalDist.toLocaleString(undefined, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}{" "}
                  {dLabel}
                </span>
              )}
              <span
                className="split-header-meta-item split-header-meta-item--gain"
                title="Elevation gain"
              >
                <i className="fa-solid fa-arrow-up"></i>{" "}
                {toElevUnit(aggGpx.elevGainM)}
                {elevUnit}
              </span>
              <span
                className="split-header-meta-item split-header-meta-item--loss"
                title="Elevation loss"
              >
                <i className="fa-solid fa-arrow-down"></i>{" "}
                {toElevUnit(aggGpx.elevLossM)}
                {elevUnit}
              </span>
              <span
                className="split-header-meta-item split-header-meta-item--grade"
                title="Average grade"
              >
                {aggGpx.avgGradePct.toFixed(1)}% avg
              </span>
              {aggGpx.steepPct > 0 && (
                <SteepBadge
                  steepPct={aggGpx.steepPct}
                  gradeBuckets={aggGpx.gradeBuckets}
                  minGradePct={aggGpx.minGradePct}
                  maxGradePct={aggGpx.maxGradePct}
                />
              )}
              {segSurfaceRoad && segSurfaceRoad.unpavedPct > 0 && (
                <UnpavedStat stats={segSurfaceRoad} unitSystem={unitSystem} />
              )}
              <ClimbStat track={gpxTrack} startKm={segStartKm} endKm={segEndKm} />
            </div>
          )}
        </div>
        {(segTzSequence.length > 0 || segCumulativeDist != null) && (
          <div
            className="split-header-right"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="split-header-dist-row">
              {segTzSequence.map(({ tz, abbr }, idx) => (
                <span
                  key={`${tz}-${idx}`}
                  className="split-header-meta-item split-header-meta-item--tz"
                  title={`Timezone: ${tz}`}
                >
                  <i className="fa-solid fa-clock-rotate-left"></i> {abbr}
                </span>
              ))}
              {segCumulativeDist != null && (
                <span className="split-header-dist">
                  {segCumulativeDist.toLocaleString(undefined, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}{" "}
                  {dLabel}
                </span>
              )}
            </div>
            {segCumulativeDist != null &&
              aggGpx &&
              (segEndCityFetching ||
                segEndCity ||
                segmentStartCity ||
                sleepHms) && (
                <span className="split-header-city">
                  {(() => {
                    const cityPart = segEndCityFetching ? (
                      <span className="split-nearby-city--loading">
                        (finding nearest city…)
                      </span>
                    ) : segmentStartCity && segEndCity ? (
                      `${segmentStartCity} — ${segEndCity}`
                    ) : (
                      (segEndCity ?? null)
                    );
                    const sleepPart = sleepHms ? (
                      <>
                        {sleepHms} <i className="fa-solid fa-moon"></i>
                      </>
                    ) : null;
                    if (segEndCityFetching) {
                      return sleepPart ? (
                        <>
                          {cityPart}
                          {" · "}
                          {sleepPart}
                        </>
                      ) : (
                        cityPart
                      );
                    }
                    if (!cityPart && !sleepPart) return null;
                    return (
                      <>
                        {cityPart}
                        {cityPart && sleepPart && " · "}
                        {sleepPart}
                      </>
                    );
                  })()}
                </span>
              )}
          </div>
        )}
      </div>
      {!collapsed && (
        <div className="segment-view-bar">
          <div className="split-layout-toggles">
            <label
              className="split-layout-toggle-label"
              title="Transit segment — fixed elapsed time, no pace calculation"
            >
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={!!value.nullified}
                  onChange={() => {
                    if (value.nullified) update({ nullified: false });
                    else if (value.splits.length > 1 || intermToDrop)
                      setConfirmTransitOpen(true);
                    else makeTransit();
                  }}
                />
                <span className="toggle-track" />
                <span className="toggle-thumb" />
              </label>
              <i className="fa-solid fa-forward-fast" /> Transit
            </label>
          </div>
          <div className="split-action-buttons">
            {onZoomToSegment && (
              <button
                type="button"
                className="split-action-btn zoom-to-map-btn"
                title="Zoom course map to this segment"
                onClick={() => onZoomToSegment()}
              >
                <i className="fa-solid fa-route"></i>
              </button>
            )}
            {rwgpsHighlightUrl && (
              <button
                type="button"
                className="split-action-btn zoom-to-map-btn"
                title="Open RideWithGPS map at this segment"
                onClick={() =>
                  window.open(
                    rwgpsHighlightUrl,
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
              >
                <i className="fa-solid fa-arrows-left-right-to-line"></i>
              </button>
            )}
            {canDeleteSegment && (
              <>
                <span className="view-bar-separator" />
                <button
                  type="button"
                  className="split-action-btn split-action-btn--delete"
                  title="Delete this segment"
                  onClick={() => setConfirmDeleteSegmentOpen(true)}
                >
                  <i className="fa-solid fa-trash"></i>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {!collapsed && (
        <div className="segment-body">
          {value.nullified ? (
            (() => {
              const transitSplit = value.splits[0] ?? makeDefaultSplit();
              const transitFields = (
                <>
                  <div className="fields-grid">
                    <TimeInput
                      id={`${prefix}-transit-time`}
                      label="Transit Time"
                      help="term-transit"
                      value={value.fixed_elapsed_time ?? ""}
                      onChange={(v) => update({ fixed_elapsed_time: v })}
                    />
                    <div className="field">
                      <label htmlFor={`${prefix}-transit-dist`}>
                        Distance ({dLabel})
                      </label>
                      <NumberInput
                        id={`${prefix}-transit-dist`}
                        step="0.25"
                        min="0"
                        value={value.splits[0]?.distance ?? ""}
                        onChange={(v) => {
                          update({
                            splits: [{ ...transitSplit, distance: v }],
                          });
                        }}
                        placeholder="0"
                      />
                      <FieldError fieldId={`${prefix}-transit-dist`} />
                    </div>
                    <TimeInput
                      id={`${prefix}-sleep-time`}
                      label="Sleep Time"
                      help="term-sleep"
                      value={value.sleep_time}
                      onChange={(v) => update({ sleep_time: v })}
                    />
                    <FieldError fieldId={`${prefix}-sleep-time`} />
                  </div>

                  <div className="field split-notes-field">
                    <label htmlFor={`${prefix}-transit-notes`}>Notes</label>
                    <textarea
                      id={`${prefix}-transit-notes`}
                      className="split-notes-textarea"
                      rows={2}
                      placeholder="Optional rider notes for this transit leg…"
                      value={transitSplit.notes ?? ""}
                      onChange={(e) =>
                        update({
                          splits: [{ ...transitSplit, notes: e.target.value }],
                        })
                      }
                    />
                  </div>
                </>
              );
              const renderTransitMap =
                gpxTrack && validProfiles.length > 0
                  ? (list: TransitListProps) => {
                      const firstProfile = validProfiles[0];
                      const lastProfile =
                        validProfiles[validProfiles.length - 1];
                      return (
                        <Suspense
                          fallback={
                            <div className="map-loading">Loading map…</div>
                          }
                        >
                          <MapErrorBoundary
                            boundaryName={`segment-${segIndex}-transit-map`}
                            resetKey={`${segIndex}:${firstProfile.startKm}:${lastProfile.endKm}`}
                            fallbackText="Transit map unavailable"
                          >
                            <TransitSegmentMap
                              {...list}
                              gpxTrack={gpxTrack}
                              startKm={firstProfile.startKm}
                              endKm={lastProfile.endKm}
                              unitSystem={unitSystem}
                              segmentColor={segColor}
                              etaTimes={
                                splitResults?.[0]
                                  ? {
                                      startIso: splitResults[0].start_time,
                                      endIso: splitResults[0].end_time,
                                      startTz:
                                        splitResults[0].start_timezone ||
                                        courseTz,
                                      endTz:
                                        splitResults[0].end_timezone ||
                                        (transitSplit.differentTimezone &&
                                        transitSplit.timezone
                                          ? transitSplit.timezone
                                          : courseTz),
                                      marginOpen: etaMarginOpen,
                                      marginClose: etaMarginClose,
                                    }
                                  : null
                              }
                              restStop={transitSplit.rest_stop}
                              onSelectStop={(patch) => {
                                update({
                                  splits: [
                                    {
                                      ...transitSplit,
                                      rest_stop: {
                                        ...transitSplit.rest_stop,
                                        ...patch,
                                      },
                                    },
                                  ],
                                });
                                list.onStopPicked();
                              }}
                            />
                          </MapErrorBoundary>
                        </Suspense>
                      );
                    }
                  : null;
              return (
                <TransitLegLayout
                  prefix={prefix}
                  transitFields={transitFields}
                  stopFields={
                    <RestStopFormComponent
                      prefix={`${prefix}-transit-rs`}
                      unitSystem={unitSystem}
                      value={transitSplit.rest_stop}
                      etaInfo={transitEtaInfo}
                      onChange={(rs) =>
                        update({ splits: [{ ...transitSplit, rest_stop: rs }] })
                      }
                    />
                  }
                  stopSet={transitSplit.rest_stop.enabled ? 1 : 0}
                  renderMap={renderTransitMap}
                />
              );
            })()
          ) : (
            <>
              <div className="fields-grid">
                <TimeInput
                  id={`${prefix}-sleep-time`}
                  label="Sleep Time"
                  help="term-sleep"
                  value={value.sleep_time}
                  onChange={(v) => update({ sleep_time: v })}
                />

                <div className="field">
                  <label htmlFor={`${prefix}-split-count`}># of Splits</label>
                  <NumberInput
                    id={`${prefix}-split-count`}
                    min="1"
                    step="1"
                    value={value.splitCount}
                    onChange={(v) => handleSplitCountChange(v)}
                    placeholder="1"
                  />
                  <FieldError fieldId={`${prefix}-split-count`} />
                </div>

                <div className="field">
                  <label
                    htmlFor={`${prefix}-end-dt`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                    }}
                  >
                    <label className="toggle-switch">
                      <input
                        id={`${prefix}-end-dt`}
                        type="checkbox"
                        checked={value.include_end_down_time}
                        onChange={(e) =>
                          update({ include_end_down_time: e.target.checked })
                        }
                      />
                      <span className="toggle-track" />
                      <span className="toggle-thumb" />
                    </label>
                    Down Time on Last
                  </label>
                </div>
              </div>

              <button
                type="button"
                className="section-action-row"
                onClick={() => setShowOptional(!showOptional)}
              >
                <span className={`chevron${showOptional ? " open" : ""}`}>
                  ▶
                </span>
                Optional overrides
              </button>

              {showOptional && (
                <div className="optional-fields fields-grid">
                  <div className="field">
                    <label htmlFor={`${prefix}-dtr`}>Down Time Ratio</label>
                    <NumberInput
                      id={`${prefix}-dtr`}
                      step="0.05"
                      min="0"
                      max="1"
                      value={value.down_time_ratio}
                      onChange={(v) => update({ down_time_ratio: v })}
                      placeholder="Inherits"
                    />
                    <FieldError fieldId={`${prefix}-dtr`} />
                  </div>

                  <div className="field">
                    <label
                      htmlFor={`${prefix}-split-delta`}
                      title="Per-split speed change; negative = decelerating"
                    >
                      Speed Delta ({sLabel})
                    </label>
                    <NumberInput
                      id={`${prefix}-split-delta`}
                      step="any"
                      value={value.split_delta}
                      onChange={(v) => update({ split_delta: v })}
                      placeholder="Inherits"
                    />
                    <FieldError fieldId={`${prefix}-split-delta`} />
                  </div>

                  <div className="field">
                    <label htmlFor={`${prefix}-moving-speed`}>
                      Speed ({sLabel})
                    </label>
                    <NumberInput
                      id={`${prefix}-moving-speed`}
                      step="any"
                      value={value.moving_speed}
                      onChange={(v) => update({ moving_speed: v })}
                      placeholder="Inherits"
                    />
                    <FieldError fieldId={`${prefix}-moving-speed`} />
                  </div>

                  <div className="field">
                    <label htmlFor={`${prefix}-min-speed`}>
                      Min Speed ({sLabel})
                    </label>
                    <NumberInput
                      id={`${prefix}-min-speed`}
                      step="any"
                      value={value.min_moving_speed}
                      onChange={(v) => update({ min_moving_speed: v })}
                      placeholder="Inherits"
                    />
                    <FieldError fieldId={`${prefix}-min-speed`} />
                  </div>
                </div>
              )}

              <div
                className="splits-container"
                style={{ borderLeftColor: `${segColor}33` }}
              >
                {value.splits.flatMap((split, j) => {
                  const isLastSplit = j === value.splits.length - 1;
                  const splitEl = (
                    <SplitFormComponent
                      key={j}
                      segIndex={segIndex}
                      splitIndex={j}
                      value={split}
                      onChange={(s) => updateSplit(j, s)}
                      unitSystem={unitSystem}
                      isLast={j === value.splits.length - 1}
                      isLastOverall={isLastSeg && j === value.splits.length - 1}
                      segColor={segColor}
                      splitDistUser={(() => {
                        const cum = cumulativeDists?.[j] ?? null;
                        const prev =
                          j === 0
                            ? (segmentStartDist ?? 0)
                            : (cumulativeDists?.[j - 1] ?? 0);
                        return cum != null
                          ? Math.round((cum - prev) * 10) / 10
                          : null;
                      })()}
                      includeEndDownTime={value.include_end_down_time}
                      gpxProfile={gpxProfiles?.[j] ?? null}
                      gpxTrack={gpxTrack ?? null}
                      courseTz={courseTz}
                      gpxDistStatus={splitStatuses?.[j] ?? null}
                      nearbyCity={cityLabels?.[j] ?? null}
                      nearbyCity_fetching={cityFetching?.[j] ?? false}
                      cumulativeDist={cumulativeDists?.[j] ?? null}
                      gpxTotalDist={gpxTotalDist ?? null}
                      expandSignal={
                        targetSplitIdx === j ? targetSplitSignal : undefined
                      }
                      expandTab={
                        targetSplitIdx === j ? targetSplitTab : undefined
                      }
                      collapseSignal={splitCollapseSignal || undefined}
                      expandAllSignal={undefined}
                      splitResult={splitResults?.[j] ?? null}
                      courseSplitMode={courseSplitMode}
                      mode={mode}
                      canShiftUp={j > 0}
                      canShiftDown={j < value.splits.length - 1}
                      canMoveToPrevSeg={
                        j === 0 && segIndex > 0 && !prevSegNullified
                      }
                      canMoveToNextSeg={
                        j === value.splits.length - 1 &&
                        segIndex < totalSegments - 1 &&
                        !nextSegNullified
                      }
                      canDelete={value.splits.length > 1 || totalSegments > 1}
                      onShiftUp={() => {
                        const next = [...value.splits];
                        [next[j - 1], next[j]] = [next[j], next[j - 1]];
                        update({ splits: next });
                      }}
                      onShiftDown={() => {
                        const next = [...value.splits];
                        [next[j], next[j + 1]] = [next[j + 1], next[j]];
                        update({ splits: next });
                      }}
                      onMoveToPrevSeg={() => onMoveSplitToPrevSeg?.(j)}
                      onMoveToNextSeg={() => onMoveSplitToNextSeg?.(j)}
                      onDelete={() => onDeleteSplit?.(j)}
                      etaMarginOpen={etaMarginOpen}
                      etaMarginClose={etaMarginClose}
                      onZoomToSplit={
                        onZoomToSplit ? () => onZoomToSplit(j) : undefined
                      }
                      rwgpsRouteId={rwgpsRouteId}
                      onMoveEnd={
                        onMoveSplitEnd
                          ? (km, restPatch) =>
                              onMoveSplitEnd(j, km, restPatch)
                          : undefined
                      }
                      moveEndMaxKm={moveEndMaxKms?.[j] ?? null}
                    />
                  );
                  if (isLastSplit) return [splitEl];
                  return [
                    splitEl,
                    <InsertZone
                      key={`insert-split-${j}`}
                      onInsert={() => onInsertSplitAfter?.(j)}
                      label={`Insert split after split ${j + 1}`}
                    />,
                  ];
                })}
              </div>
            </>
          )}
        </div>
      )}
      <ConfirmModal
        open={confirmTransitOpen}
        title="Set as Transit Segment"
        message={`Switch "${headerTitle}" to a transit segment?${
          value.splits.length > 1
            ? ` This will collapse all ${value.splits.length} splits into one and remove their individual settings.`
            : ""
        }${
          intermToDrop
            ? ` Its intermediate stop${firstIntermName ? ` (${firstIntermName})` : ""} will be removed: a transit segment can't have one.`
            : ""
        }`}
        confirmLabel="Enable Transit"
        cancelLabel="Cancel"
        onCancel={() => setConfirmTransitOpen(false)}
        onConfirm={() => {
          setConfirmTransitOpen(false);
          makeTransit();
        }}
      />
      <ConfirmModal
        open={confirmDeleteSegmentOpen}
        title="Delete Segment"
        message={`Delete ${headerTitle}? This will remove all splits in this segment.`}
        confirmLabel="Delete Segment"
        cancelLabel="Cancel"
        onCancel={() => setConfirmDeleteSegmentOpen(false)}
        onConfirm={() => {
          setConfirmDeleteSegmentOpen(false);
          onDeleteSegment?.();
        }}
      />
      <ConfirmModal
        open={confirmReduceSplitsOpen}
        title="Reduce split count?"
        message={`Reducing split count will delete ${pendingDeletedSplitDistanceCount} split${pendingDeletedSplitDistanceCount === 1 ? "" : "s"} with distance values in ${headerTitle}. Continue?`}
        confirmLabel="Reduce"
        cancelLabel="Cancel"
        onCancel={() => {
          setConfirmReduceSplitsOpen(false);
          setPendingSplitCountRaw(null);
          setPendingDeletedSplitDistanceCount(0);
        }}
        onConfirm={() => {
          if (pendingSplitCountRaw != null) {
            applySplitCountChange(pendingSplitCountRaw);
          }
          setConfirmReduceSplitsOpen(false);
          setPendingSplitCountRaw(null);
          setPendingDeletedSplitDistanceCount(0);
        }}
      />
    </div>
  );
}
