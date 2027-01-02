import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { NutritionPlanDocument } from "fuel-hydration-scheduler";
import type {
  CourseDetail,
  CourseForm,
  SplitDetail,
  SplitForm,
} from "../types";
import { distanceLabel, SEGMENT_COLORS } from "../utils";
import { formatIsoInTzShort } from "../timeMath";
import {
  addTotals,
  formatDurationMin,
  formatElapsedMin,
  formatFluidTotal,
  fuelingPlanStatus,
  packList,
  planCues,
  planLeftovers,
  planSchedule,
  splitDurationMin,
  UNDER_TARGET_RATIO,
  type FluidUnits,
  type FuelingPlanStatus,
  type PlanTotals,
} from "../fueling";
import type { FuelingPlannerTarget } from "./FuelingPlannerModal";
import ConfirmModal from "./ConfirmModal";
import { TitleWithHelp } from "./HelpLink";

/** Fluid display units for everything inside the Fueling tab. */
const FluidUnitsContext = createContext<FluidUnits>("ml");

interface FuelingViewProps {
  result: CourseDetail | null;
  form: CourseForm;
  /** Resolved from the rider's fluid-units preference and the course units. */
  fluidUnits?: FluidUnits;
  onEditPlan: (target: FuelingPlannerTarget) => void;
  onRemovePlan: (segIdx: number, splitIdx: number) => void;
}

interface SplitRow {
  segIdx: number;
  splitIdx: number;
  name: string;
  detail: SplitDetail;
  formSplit: SplitForm | undefined;
  durationMin: number;
  status: FuelingPlanStatus;
}

interface SegmentRows {
  segIdx: number;
  title: string;
  rows: SplitRow[];
}

const EMPTY_TOTALS: PlanTotals = {
  planned: { carbs: 0, sodium: 0, fluid: 0 },
  target: { carbs: 0, sodium: 0, fluid: 0 },
};

function fmtG(g: number) {
  return `${Math.round(g).toLocaleString()} g`;
}
function fmtMg(mg: number) {
  return `${Math.round(mg).toLocaleString()} mg`;
}

function clockTime(startIso: string, tMin: number, tz: string) {
  return new Date(Date.parse(startIso) + tMin * 60_000).toLocaleTimeString(
    undefined,
    {
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
    },
  );
}

function NutrientMeters({
  totals,
  dimmed,
}: {
  totals: PlanTotals;
  dimmed?: boolean;
}) {
  const units = useContext(FluidUnitsContext);
  const meters = [
    {
      label: "Carbs",
      planned: totals.planned.carbs,
      target: totals.target.carbs,
      fmt: fmtG,
    },
    {
      label: "Fluid",
      planned: totals.planned.fluid,
      target: totals.target.fluid,
      fmt: (ml: number) => formatFluidTotal(ml, units),
    },
    {
      label: "Sodium",
      planned: totals.planned.sodium,
      target: totals.target.sodium,
      fmt: fmtMg,
    },
  ];
  return (
    <div className={`fueling-meters${dimmed ? " fueling-meters--dimmed" : ""}`}>
      {meters.map((m) => {
        const ratio = m.target > 0 ? m.planned / m.target : null;
        const under = ratio !== null && ratio < UNDER_TARGET_RATIO;
        return (
          <div key={m.label} className="fueling-meter">
            <div className="fueling-meter-head">
              <span>{m.label}</span>
              <span className={under ? "fueling-under" : "fueling-ok"}>
                {ratio === null ? "—" : `${Math.round(ratio * 100)}%`}
              </span>
            </div>
            <div
              className="fueling-meter-track"
              role="meter"
              aria-label={`${m.label} planned against target`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                ratio === null ? 0 : Math.min(100, Math.round(ratio * 100))
              }
            >
              <div
                className={`fueling-meter-fill${under ? " fueling-meter-fill--under" : ""}`}
                style={{
                  width: `${ratio === null ? 0 : Math.min(100, ratio * 100)}%`,
                }}
              />
            </div>
            <span className="fueling-meter-detail">
              {m.fmt(m.planned)} / {m.fmt(m.target)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function CueList({
  document,
  startIso,
  tz,
}: {
  document: NutritionPlanDocument;
  startIso: string;
  tz: string;
}) {
  const units = useContext(FluidUnitsContext);
  const [detailed, setDetailed] = useState(false);
  const cues = detailed
    ? planCues(document, true, units)
    : planSchedule(document, units);
  return (
    <details className="fueling-cues">
      <summary>
        Cue list · {cues.length} {cues.length === 1 ? "cue" : "cues"}
        {detailed ? ", every event" : ""}
      </summary>
      <div
        className="fueling-cue-modes"
        role="group"
        aria-label="Cue list detail"
      >
        <button
          type="button"
          className={`fueling-cue-mode${detailed ? "" : " fueling-cue-mode--active"}`}
          aria-pressed={!detailed}
          onClick={() => setDetailed(false)}
        >
          Simple
        </button>
        <button
          type="button"
          className={`fueling-cue-mode${detailed ? " fueling-cue-mode--active" : ""}`}
          aria-pressed={detailed}
          onClick={() => setDetailed(true)}
        >
          Every event
        </button>
      </div>
      {cues.length === 0 ? (
        <p className="fueling-muted">Nothing to take in this plan.</p>
      ) : (
        <ol className="fueling-cue-list">
          {cues.map((cue) => (
            <li key={cue.tMin}>
              <span className="fueling-cue-time">
                {formatElapsedMin(cue.tMin)}
              </span>
              <span className="fueling-cue-clock">
                {clockTime(startIso, cue.tMin, tz)}
              </span>
              <span>{cue.items.join(" · ")}</span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/**
 * What the rider packs for the whole course (carried from the start) and
 * buys on the route, from every saved plan.
 */
function PackListPanel({
  plans,
}: {
  plans: { name: string; document: NutritionPlanDocument }[];
}) {
  const units = useContext(FluidUnitsContext);
  const list = useMemo(() => packList(plans, units), [plans, units]);
  if (!list.carried.length && !list.bought.length) return null;
  const group = (title: string, lines: typeof list.carried) =>
    lines.length > 0 && (
      <>
        <h4 className="fueling-pack-title">{title}</h4>
        <ul className="fueling-pack-list">
          {lines.map((line) => (
            <li
              key={`${title}-${line.name}-${line.detail}`}
              className={
                line.status === "ok" ? undefined : `fueling-pack-${line.status}`
              }
            >
              <span className="fueling-pack-count">{line.count}</span>
              <span className="fueling-pack-item">
                <strong>{line.name}</strong>{" "}
                <span className="fueling-muted">{line.detail}</span>
                {line.note && (
                  <span className="fueling-pack-note"> · {line.note}</span>
                )}
                <span className="fueling-pack-splits">
                  {line.splits.join(", ")}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <details className="fueling-pack" open>
      <summary>Pack list</summary>
      {group("Carried from the start", list.carried)}
      {group("Bought on the route", list.bought)}
    </details>
  );
}

/** What the saved plan leaves unused at the end of the split. */
function Leftovers({ document }: { document: NutritionPlanDocument }) {
  const units = useContext(FluidUnitsContext);
  const left = planLeftovers(document, units);
  return (
    <p className="fueling-split-note fueling-leftovers">
      {left.length
        ? `Left over at the end: ${left.join(", ")}.`
        : "Everything packed gets used."}
    </p>
  );
}

function planFlags(status: FuelingPlanStatus) {
  if (status.kind !== "current" && status.kind !== "stale") return null;
  const t = status.totals;
  const ratio = (k: "carbs" | "fluid" | "sodium") =>
    t.target[k] > 0 ? t.planned[k] / t.target[k] : null;
  return {
    carbs: ratio("carbs"),
    fluid: ratio("fluid"),
    sodium: ratio("sodium"),
  };
}

/** Toggle props shared by the segment and split accordion headers. */
function accordionHeaderProps(collapsed: boolean, toggle: () => void) {
  return {
    role: "button",
    tabIndex: 0,
    "aria-expanded": !collapsed,
    onClick: toggle,
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (
        (e.key === "Enter" || e.key === " ") &&
        e.target === e.currentTarget
      ) {
        e.preventDefault();
        toggle();
      }
    },
  } as const;
}

function FuelingSegment({
  seg,
  collapseSignal,
  expandSignal,
  children,
}: {
  seg: SegmentRows;
  collapseSignal: number;
  expandSignal: number;
  children: (segColor: string) => ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const segColor = SEGMENT_COLORS[seg.segIdx % SEGMENT_COLORS.length];

  useEffect(() => {
    if (collapseSignal) setCollapsed(true);
  }, [collapseSignal]);
  useEffect(() => {
    if (expandSignal) setCollapsed(false);
  }, [expandSignal]);

  const plannable = seg.rows.filter((r) => r.status.kind !== "unplannable");
  const planned = plannable.filter(
    (r) => r.status.kind === "current" || r.status.kind === "stale",
  ).length;
  const stale = seg.rows.filter((r) => r.status.kind === "stale").length;
  const invalid = seg.rows.filter((r) => r.status.kind === "invalid").length;

  return (
    <section className="segment-form fueling-segment" aria-label={seg.title}>
      <div
        className="segment-header"
        {...accordionHeaderProps(collapsed, () => setCollapsed((c) => !c))}
      >
        <span className="collapse-icon" style={{ color: segColor }}>
          <i className={`fas fa-chevron-${collapsed ? "right" : "down"}`} />
        </span>
        <div className="split-header-left">
          <div className="split-header-title-row">
            <span className="split-header-title">{seg.title}</span>
          </div>
          <div className="split-header-meta">
            <span className="split-header-meta-item">
              {seg.rows.length} {seg.rows.length === 1 ? "split" : "splits"}
            </span>
            <span className="split-header-meta-item">
              {planned} of {plannable.length} planned
            </span>
          </div>
        </div>
        {(stale > 0 || invalid > 0) && (
          <div className="split-header-right fueling-chips">
            {stale > 0 && (
              <span className="fueling-chip fueling-chip--warn">
                {stale} to re-optimize
              </span>
            )}
            {invalid > 0 && (
              <span className="fueling-chip fueling-chip--error">
                {invalid} unreadable
              </span>
            )}
          </div>
        )}
      </div>
      {!collapsed && (
        <div className="segment-body">
          <div
            className="splits-container fueling-splits"
            style={{ borderLeftColor: `${segColor}33` }}
          >
            {children(segColor)}
          </div>
        </div>
      )}
    </section>
  );
}

function FuelingSplit({
  row,
  courseTz,
  dLabel,
  segColor,
  onEdit,
  onRemove,
}: {
  row: SplitRow;
  courseTz: string;
  dLabel: string;
  segColor: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const { status } = row;
  const startTz = row.detail.start_timezone || courseTz;
  const endTz = row.detail.end_timezone || startTz;
  const hasPlan = row.formSplit?.nutrition != null;
  const flags = planFlags(status);

  return (
    <article
      className={`split-form fueling-split fueling-split--${status.kind}`}
    >
      <div
        className="split-header"
        {...accordionHeaderProps(collapsed, () => setCollapsed((c) => !c))}
      >
        <span className="collapse-icon-sm" style={{ color: segColor }}>
          <i className={`fas fa-chevron-${collapsed ? "right" : "down"}`} />
        </span>
        <div className="planning-split-header-grid">
          <div className="split-header-left">
            <div className="split-header-title-row">
              <span className="split-header-title">{row.name}</span>
            </div>
            <div className="split-header-meta">
              <span className="split-header-meta-item">
                {row.detail.distance.toFixed(1)} {dLabel}
              </span>
              <span className="split-header-meta-item">
                {formatIsoInTzShort(row.detail.start_time, startTz)} →{" "}
                {formatIsoInTzShort(row.detail.end_time, endTz)}
              </span>
            </div>
          </div>
          <div className="split-header-right">
            <div className="fueling-chips">
              <span className="fueling-chip fueling-chip--time">
                {formatDurationMin(row.durationMin)}
              </span>
              {status.kind === "current" && (
                <span className="fueling-chip fueling-chip--ok">Planned</span>
              )}
              {status.kind === "stale" && (
                <span className="fueling-chip fueling-chip--warn">
                  Re-optimize
                </span>
              )}
              {status.kind === "invalid" && (
                <span className="fueling-chip fueling-chip--error">
                  Unreadable
                </span>
              )}
              {status.kind === "none" && (
                <button
                  type="button"
                  className="ghost-btn fueling-header-plan-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit();
                  }}
                >
                  <i className="fas fa-plus" aria-hidden="true" /> Plan
                </button>
              )}
            </div>
            {flags && (
              <div className="fueling-chips fueling-header-ratios">
                {(
                  [
                    ["C", "Carbs", flags.carbs],
                    ["F", "Fluid", flags.fluid],
                    ["Na", "Sodium", flags.sodium],
                  ] as const
                ).map(([abbr, label, ratio]) => (
                  <span
                    key={abbr}
                    className={`split-header-meta-item${ratio !== null && ratio < UNDER_TARGET_RATIO ? " fueling-under" : ""}`}
                    title={`${label}: planned against target`}
                  >
                    {abbr}{" "}
                    {ratio === null ? "—" : `${Math.round(ratio * 100)}%`}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {!collapsed && (
        <div className="split-body fueling-split-body">
          {status.kind === "stale" && (
            <p className="fueling-split-note fueling-split-note--warn">
              Split time changed from{" "}
              {formatDurationMin(status.savedDurationMin)} to{" "}
              {formatDurationMin(row.durationMin)}. Targets and inventory still
              apply; optimize again to update the schedule.
            </p>
          )}
          {status.kind === "invalid" && (
            <p className="fueling-split-note fueling-split-note--error">
              This split’s saved plan can’t be read: {status.reason}
            </p>
          )}
          {status.kind === "unplannable" && (
            <p className="fueling-split-note">{status.reason}</p>
          )}
          {status.kind === "none" && (
            <p className="fueling-split-note">No fueling plan yet.</p>
          )}

          {(status.kind === "current" || status.kind === "stale") && (
            <NutrientMeters
              totals={status.totals}
              dimmed={status.kind === "stale"}
            />
          )}
          {(status.kind === "current" || status.kind === "stale") &&
            row.formSplit?.nutrition && (
              <Leftovers document={row.formSplit.nutrition} />
            )}
          {status.kind === "current" && row.formSplit?.nutrition && (
            <CueList
              document={row.formSplit.nutrition}
              startIso={row.detail.start_time}
              tz={startTz}
            />
          )}

          <div className="fueling-split-actions">
            {(status.kind === "current" || status.kind === "stale") && (
              <button type="button" className="ghost-btn" onClick={onEdit}>
                {status.kind === "current" && (
                  <>
                    <i className="fas fa-pencil-alt" aria-hidden="true" /> Edit
                    plan
                  </>
                )}
                {status.kind === "stale" && (
                  <>
                    <i className="fas fa-sync-alt" aria-hidden="true" />{" "}
                    Re-optimize
                  </>
                )}
              </button>
            )}
            {hasPlan && (
              <button
                type="button"
                className="ghost-btn ghost-btn--danger"
                onClick={onRemove}
              >
                Remove plan
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export default function FuelingView({
  result,
  form,
  fluidUnits = "ml",
  onEditPlan,
  onRemovePlan,
}: FuelingViewProps) {
  const [removing, setRemoving] = useState<SplitRow | null>(null);
  const [collapseAllSignal, setCollapseAllSignal] = useState(0);
  const [expandAllSignal, setExpandAllSignal] = useState(0);
  const dLabel = distanceLabel(form.unitSystem);

  const segments = useMemo<SegmentRows[]>(() => {
    if (!result) return [];
    return result.segment_details.flatMap((segment, segIdx) => {
      const formSegment = form.segments[segIdx];
      // Transit segments (ferries, drives) have no riding to fuel.
      if (formSegment?.nullified || segment.nullified) return [];
      const rows = segment.split_details.map((detail, splitIdx): SplitRow => {
        const formSplit = formSegment?.splits[splitIdx];
        const durationMin = splitDurationMin(detail);
        return {
          segIdx,
          splitIdx,
          name:
            detail.name?.trim() ||
            formSplit?.name?.trim() ||
            `Split ${splitIdx + 1}`,
          detail,
          formSplit,
          durationMin,
          status: fuelingPlanStatus(formSplit?.nutrition, durationMin),
        };
      });
      return [
        {
          segIdx,
          title:
            segment.name?.trim() ||
            formSegment?.name?.trim() ||
            `Segment ${segIdx + 1}`,
          rows,
        },
      ];
    });
  }, [result, form.segments]);

  const summary = useMemo(() => {
    let eligible = 0;
    let planned = 0;
    let stale = 0;
    let under = 0;
    let totals = EMPTY_TOTALS;
    for (const seg of segments) {
      for (const row of seg.rows) {
        if (row.status.kind === "unplannable") continue;
        eligible += 1;
        if (row.status.kind === "current" || row.status.kind === "stale") {
          planned += 1;
          totals = addTotals(totals, row.status.totals);
          if (row.status.kind === "stale") stale += 1;
          const t = row.status.totals;
          if (
            (["carbs", "fluid", "sodium"] as const).some(
              (k) =>
                t.target[k] > 0 &&
                t.planned[k] / t.target[k] < UNDER_TARGET_RATIO,
            )
          ) {
            under += 1;
          }
        }
      }
    }
    return { eligible, planned, stale, under, totals };
  }, [segments]);

  // Saved plans for the pack list. A split name used in more than one
  // segment is prefixed with its segment so the list says which.
  const packPlans = useMemo(() => {
    const rows = segments.flatMap((seg) =>
      seg.rows.map((row) => ({ seg, row })),
    );
    const nameCount = new Map<string, number>();
    for (const { row } of rows)
      nameCount.set(row.name, (nameCount.get(row.name) ?? 0) + 1);
    return rows.flatMap(({ seg, row }) => {
      const document = row.formSplit?.nutrition;
      if (
        !document ||
        (row.status.kind !== "current" && row.status.kind !== "stale")
      )
        return [];
      const name =
        (nameCount.get(row.name) ?? 0) > 1
          ? `${seg.title} · ${row.name}`
          : row.name;
      return [{ name, document }];
    });
  }, [segments]);

  if (!result) {
    return (
      <div className="fueling-tab">
        <div className="fueling-tab-empty">
          <i className="fas fa-utensils" aria-hidden="true" />
          <p>
            Finish the course on the Course tab to plan fueling for each split.
          </p>
        </div>
      </div>
    );
  }

  const editTarget = (row: SplitRow): FuelingPlannerTarget => {
    const startTz = row.detail.start_timezone || form.timezone;
    const endTz = row.detail.end_timezone || startTz;
    return {
      segIdx: row.segIdx,
      splitIdx: row.splitIdx,
      title: row.name,
      subtitle: `${formatDurationMin(row.durationMin)} · ${formatIsoInTzShort(row.detail.start_time, startTz)} → ${formatIsoInTzShort(row.detail.end_time, endTz)}`,
      durationMin: row.durationMin,
      document: row.formSplit?.nutrition,
    };
  };

  return (
    <FluidUnitsContext.Provider value={fluidUnits}>
      <div className="fueling-tab">
        <section
          className="fueling-panel fueling-summary"
          aria-labelledby="fueling-summary-title"
        >
          <div className="fueling-panel-header">
            <div className="fueling-panel-titles">
              <TitleWithHelp help="fueling-tab">
                <h3 id="fueling-summary-title" className="fueling-panel-title">
                  Course fueling
                </h3>
              </TitleWithHelp>
              <span className="fueling-muted">
                {summary.planned} of {summary.eligible}{" "}
                {summary.eligible === 1 ? "split" : "splits"} planned
              </span>
            </div>
            <div className="fueling-chips">
              {summary.stale > 0 && (
                <span className="fueling-chip fueling-chip--warn">
                  {summary.stale}{" "}
                  {summary.stale === 1 ? "plan needs" : "plans need"}{" "}
                  re-optimizing
                </span>
              )}
              {summary.under > 0 && (
                <span className="fueling-chip fueling-chip--warn">
                  {summary.under} {summary.under === 1 ? "split" : "splits"}{" "}
                  under target
                </span>
              )}
            </div>
          </div>
          <div className="fueling-panel-body">
            {summary.planned > 0 ? (
              <>
                <NutrientMeters totals={summary.totals} />
                <PackListPanel plans={packPlans} />
              </>
            ) : (
              <p className="fueling-muted fueling-summary-hint">
                Plan each split’s bottles, gels, chews, and salt against hourly
                targets. Plans are saved with the course. If a split’s time
                changes later, its targets and inventory are kept and only the
                schedule needs optimizing again. Sip cadence and spacing
                defaults come from Settings.
              </p>
            )}
          </div>
        </section>

        <div className="segments-toolbar fueling-toolbar">
          <div className="segments-toolbar-left">
            <button
              type="button"
              className="segments-toggle-btn"
              onClick={() => setCollapseAllSignal((n) => n + 1)}
              title="Collapse all segments and their splits"
            >
              <i className="fa-solid fa-angles-up"></i> Collapse
            </button>
            <button
              type="button"
              className="segments-toggle-btn"
              onClick={() => setExpandAllSignal((n) => n + 1)}
              title="Expand all segments (splits stay collapsed)"
            >
              <i className="fa-solid fa-angles-down"></i> Expand
            </button>
          </div>
        </div>

        {segments.map((seg) => (
          <FuelingSegment
            key={seg.segIdx}
            seg={seg}
            collapseSignal={collapseAllSignal}
            expandSignal={expandAllSignal}
          >
            {(segColor) =>
              seg.rows.map((row) => (
                <FuelingSplit
                  key={`${row.segIdx}-${row.splitIdx}`}
                  row={row}
                  courseTz={form.timezone}
                  dLabel={dLabel}
                  segColor={segColor}
                  onEdit={() => onEditPlan(editTarget(row))}
                  onRemove={() => setRemoving(row)}
                />
              ))
            }
          </FuelingSegment>
        ))}

        <ConfirmModal
          open={removing !== null}
          title="Remove fueling plan?"
          message={`The fueling plan for ${removing?.name ?? "this split"} will be removed from the course.`}
          confirmLabel="Remove"
          onConfirm={() => {
            if (removing) onRemovePlan(removing.segIdx, removing.splitIdx);
            setRemoving(null);
          }}
          onCancel={() => setRemoving(null)}
        />
      </div>
    </FluidUnitsContext.Provider>
  );
}
