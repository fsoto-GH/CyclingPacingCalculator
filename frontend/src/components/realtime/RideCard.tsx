import type { ReactNode } from "react";
import { hasPlannedStop } from "../../calculator/realtimeRide";
import type { Checkins, RideSnapshot, RideStatus } from "../../realtime/types";
import {
  clock,
  clockFrom,
  dateText,
  deltaMinutes,
  deltaWords,
  distanceText,
  localDate,
  minutesText,
  rideDayText,
  shownMinutesBetween,
  zoneAbbr,
} from "./rideFormat";
import { MainStop, WayStop } from "./StopStatus";

export type CardAction =
  | { kind: "log"; idx: number; field: "arrivedAt" | "departedAt" }
  | { kind: "finish" };

interface RideCardProps {
  snapshot: RideSnapshot;
  checkins: Checkins;
  status: RideStatus;
  nowMs: number;
  /** Where the rider is, for which day it is there. */
  nowTz: string;
  busy: boolean;
  onAction: (action: CardAction) => void;
  onEdit: (idx: number, field: "arrivedAt" | "departedAt") => void;
}

/** One of the two large figures on the card, and what it is. */
interface Figure {
  value: string;
  unit?: string;
  label: string;
  /** "Wed, Dec 30 · Day 3", when it isn't today. */
  date?: string | null;
}

function Figures({ items }: { items: (Figure | false | null)[] }) {
  const shown = items.filter((f): f is Figure => !!f);
  if (shown.length === 0) return null;
  return (
    <div className="ride-figures">
      {shown.map((f) => (
        <div key={f.label}>
          {f.date && <span className="ride-figure-date">{f.date}</span>}{" "}
          <strong>
            {f.value}
            {f.unit && <small> {f.unit}</small>}
          </strong>{" "}
          <span>{f.label}</span>
        </div>
      ))}
    </div>
  );
}

/** The date to put with a time, unless it is today where the rider is. */
function otherDay(
  iso: string,
  tz: string,
  { snapshot, checkins, nowMs, nowTz }: RideCardProps,
): string | null {
  const nowIso = new Date(nowMs).toISOString();
  if (localDate(iso, tz) === localDate(nowIso, nowTz)) return null;
  return [dateText(iso, tz, nowIso), rideDayText(iso, tz, snapshot, checkins)]
    .filter(Boolean)
    .join(" · ");
}

interface CardParts {
  kicker: string;
  title: string;
  body: ReactNode;
  button: string;
  action: CardAction;
  after?: ReactNode;
}

/**
 * The one thing to do next: start, log an arrival, leave a stop or finish.
 * The main button stays the same element in every state, so the keyboard
 * focus isn't lost when a tap moves the card on.
 */
export default function RideCard(props: RideCardProps) {
  const parts =
    props.status.phase === "arrived" || props.status.nextIdx === null
      ? arrivedParts(props)
      : props.status.phase === "stopped" && props.status.latestIdx !== null
        ? stoppedParts(props, props.status.latestIdx, props.status.nextIdx)
        : nextParts(props, props.status.nextIdx);
  return (
    <section className="ride-card" aria-label="What to do next">
      <div className="ride-kicker">{parts.kicker}</div>
      <h3 className="ride-card-title">{parts.title}</h3>
      {parts.body}
      <button
        type="button"
        className="action-btn action-btn-primary ride-main-btn"
        disabled={props.busy}
        // Holding Enter must not log one checkpoint after another.
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        onClick={() => props.onAction(parts.action)}
      >
        <span>{parts.button}</span>
      </button>
      {parts.after}
    </section>
  );
}

function nextParts(props: RideCardProps, idx: number): CardParts {
  const { snapshot, checkins, status, busy, onAction, onEdit } = props;
  const cp = snapshot.checkpoints[idx];
  const st = status.checkpoints[idx];
  const tz = cp.timezone;
  const isStart = idx === 0;
  const field = isStart ? "departedAt" : "arrivedAt";
  const plan = isStart ? cp.plannedDeparture : cp.plannedArrival;
  const eta = isStart ? st.departure : st.arrival;
  const moved = !isStart && plan && eta && shownMinutesBetween(plan, eta) !== 0;
  const from = snapshot.checkpoints[status.latestIdx ?? 0];
  // Past the next checkpoint's time with no departure logged: they have
  // probably left, but may have overslept.
  const last = checkins[status.latestIdx ?? -1];
  const maybeStillThere =
    hasPlannedStop(from) && !!last?.arrivedAt && !last.departedAt;
  const time = eta ?? plan;
  const planLabel = () => {
    if (isStart || !plan || !time)
      return isStart ? "planned start" : "expected";
    if (!moved) return "on plan";
    const zone = zoneAbbr(plan, tz);
    return `plan ${clockFrom(plan, tz, time)}${zone === zoneAbbr(time, tz) ? "" : ` ${zone}`}`;
  };
  const mid = cp.intermediateStop;
  const midState = st.intermediateStop;

  return {
    kicker: isStart
      ? "Start"
      : `Next · ${idx} of ${snapshot.checkpoints.length - 1}`,
    title: cp.name,
    body: (
      <>
        <Figures
          items={[
            !!time && {
              value: clock(time, tz),
              unit: zoneAbbr(time, tz),
              label: planLabel(),
              date: otherDay(time, tz, props),
            },
            !isStart && {
              value: distanceText(
                cp.courseDistance - from.courseDistance,
                snapshot.unitSystem,
              ),
              label: `from ${from.name}`,
            },
          ]}
        />
        {cp.stop && (
          <MainStop
            stop={cp.stop}
            evaluation={st.stop}
            departure={st.departure}
          />
        )}
        {mid && midState && (
          <WayStop
            stop={mid}
            evaluation={midState}
            where={[
              mid.courseDistance !== null &&
                `${distanceText(mid.courseDistance - from.courseDistance, snapshot.unitSystem)} in`,
              midState.eta &&
                `~${clockFrom(midState.eta, mid.timezone, time ?? midState.eta)}`,
            ]
              .filter(Boolean)
              .join(", ")}
          />
        )}
        {status.overdue && (
          <p className="ride-note">
            <i className="fa-solid fa-clock" aria-hidden="true" />{" "}
            {isStart
              ? "The planned start has passed. Already started? Enter the time."
              : "Not logged yet. Already there? Enter the time."}
          </p>
        )}
      </>
    ),
    button: isStart ? "I've started" : `I'm at ${cp.name}`,
    action: { kind: "log", idx, field },
    after: (
      <>
        <button
          type="button"
          className="ride-link-btn ride-card-alt"
          onClick={() => onEdit(idx, field)}
        >
          {status.overdue ? "Enter the time" : "Enter a different time"}
        </button>
        {maybeStillThere && status.latestIdx !== null && (
          <button
            type="button"
            className="ride-link-btn ride-card-alt"
            disabled={busy}
            onClick={() =>
              onAction({
                kind: "log",
                idx: status.latestIdx!,
                field: "departedAt",
              })
            }
          >
            Still at {from.name}? Log leaving now
          </button>
        )}
      </>
    ),
  };
}

function stoppedParts(
  props: RideCardProps,
  idx: number,
  nextIdx: number,
): CardParts {
  const { snapshot, status, onAction, onEdit, busy } = props;
  const cp = snapshot.checkpoints[idx];
  const next = snapshot.checkpoints[nextIdx];
  const planned =
    hasPlannedStop(cp) && cp.plannedArrival && cp.plannedDeparture
      ? shownMinutesBetween(cp.plannedArrival, cp.plannedDeparture)
      : 0;
  return {
    kicker: `Stopped${planned > 0 ? ` · ${minutesText(planned)} planned` : ""}`,
    title: cp.name,
    body: (
      <>
        {cp.plannedDeparture && (
          <Figures
            items={leaveFigures(
              cp.plannedDeparture,
              deltaMinutes(cp, status.checkpoints[idx]) ?? 0,
              cp.timezone,
              props,
            )}
          />
        )}
        {cp.stop && (
          <MainStop
            stop={cp.stop}
            evaluation={status.checkpoints[idx].stop}
            departure={status.checkpoints[idx].departure}
            here
          />
        )}
      </>
    ),
    button: "I'm leaving",
    action: { kind: "log", idx, field: "departedAt" },
    after: (
      <>
        <button
          type="button"
          className="ride-link-btn ride-card-alt"
          onClick={() => onEdit(idx, "departedAt")}
        >
          Enter a different time
        </button>
        <button
          type="button"
          className="ride-link-btn ride-card-alt"
          disabled={busy}
          onClick={() =>
            onAction({ kind: "log", idx: nextIdx, field: "arrivedAt" })
          }
        >
          Skip, I&apos;ve reached {next.name}
        </button>
      </>
    ),
  };
}

/** When to leave to be on plan, and to keep the delay (or lead) as it is. Once
 *  both have passed, what leaving now means. */
function leaveFigures(
  plannedIso: string,
  delayMin: number,
  tz: string,
  props: RideCardProps,
): Figure[] {
  const nowIso = new Date(props.nowMs).toISOString();
  const holdIso = new Date(
    Date.parse(plannedIso) + delayMin * 60_000,
  ).toISOString();
  const past = (iso: string) => shownMinutesBetween(iso, nowIso) > 0;
  const at = (iso: string, label: string): Figure => ({
    value: clock(iso, tz),
    unit: zoneAbbr(iso, tz),
    label,
    date: otherDay(iso, tz, props),
  });
  const plan = at(
    plannedIso,
    past(plannedIso) ? "was the plan" : "leave by, to be on plan",
  );
  const hold =
    delayMin !== 0 &&
    !past(holdIso) &&
    at(
      holdIso,
      `${past(plannedIso) ? "leave by, " : ""}to stay ${minutesText(delayMin)} ${delayMin > 0 ? "behind" : "ahead"}`,
    );
  // What can still be done goes first.
  if (!past(plannedIso)) return hold ? [plan, hold] : [plan];
  if (hold) return [hold, plan];
  const late = deltaWords(shownMinutesBetween(plannedIso, nowIso));
  const split = late.lastIndexOf(" ");
  return [
    {
      value: late.slice(0, split),
      unit: late.slice(split + 1),
      label: "if you leave now",
    },
    plan,
  ];
}

function arrivedParts({
  snapshot,
  status,
  checkins,
  nowMs,
  busy,
  onEdit,
}: RideCardProps): CardParts {
  const idx = snapshot.checkpoints.length - 1;
  const cp = snapshot.checkpoints[idx];
  const arrived = checkins[idx]?.arrivedAt ?? status.checkpoints[idx].arrival;
  return {
    kicker: "Finish",
    title: cp.name,
    body: (
      <p className="ride-card-time">
        You made it
        {arrived &&
          ` at ${clockFrom(arrived, cp.timezone, new Date(nowMs).toISOString())} ${zoneAbbr(arrived, cp.timezone)}`}
        . Finish the ride to see the result.
      </p>
    ),
    button: busy ? "Finishing…" : "Finish ride",
    action: { kind: "finish" },
    after: (
      <button
        type="button"
        className="ride-link-btn ride-card-alt"
        onClick={() => onEdit(idx, "arrivedAt")}
      >
        Change the time
      </button>
    ),
  };
}
