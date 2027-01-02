import { useState } from "react";
import {
  checkinProblem,
  inferCheckinInstant,
  leftBeforeArriving,
} from "../../calculator/realtimeRide";
import type { Checkin, Checkins, RideSnapshot } from "../../realtime/types";
import { tzLocalStringToUtcIso } from "../../utils";
import { localDate, localTime, zoneAbbr } from "./rideFormat";
import RideDialog from "./RideDialog";

type Field = "arrivedAt" | "departedAt";

/**
 * A time being edited. "exact" keeps a stored or "Now" instant, seconds
 * included, until the rider types over it. A typed time takes the date
 * nearest the expected one unless the rider picks a date; `date` then holds
 * what the field shows, which while typing may be "" or the year 0002.
 */
type Draft =
  | { kind: "exact"; iso: string | null }
  | { kind: "typed"; time: string; date: string | null };

const HOUR_MS = 3_600_000;

/**
 * The instant a draft means, or null when it's empty or not valid yet.
 * `afterIso` is the latest time logged before this one, if any.
 */
function draftIso(
  d: Draft,
  tz: string,
  expectedIso: string,
  afterIso: string | null,
): string | null {
  if (d.kind === "exact") return d.iso;
  if (!d.time) return null;
  try {
    if (d.date !== null)
      return Number(d.date.split("-")[0]) >= 1000
        ? tzLocalStringToUtcIso(`${d.date}T${d.time}`, tz)
        : null;
    const nearest = inferCheckinInstant(d.time, tz, expectedIso);
    const now = Date.now();
    // A little ahead is a fast watch or a slip, not a day ago: it keeps its
    // date, and the form says it's in the future.
    if (Date.parse(nearest) <= now + HOUR_MS) return nearest;
    // It has happened already, so take the last time the clock read this.
    // The nearest to 12 hours ago is that one, but for a day that isn't 24 h.
    const last = [12, 36]
      .map((h) =>
        inferCheckinInstant(
          d.time,
          tz,
          new Date(now - h * HOUR_MS).toISOString(),
        ),
      )
      .find((iso) => Date.parse(iso) <= now);
    // Not if that is before a time already logged.
    return last && (!afterIso || Date.parse(last) >= Date.parse(afterIso))
      ? last
      : nearest;
  } catch {
    return null;
  }
}

/** Something is typed that can't be saved as it stands. */
const unfinished = (d: Draft, iso: string | null) =>
  d.kind === "typed" && d.time !== "" && iso === null;

export interface CheckinEditorProps {
  snapshot: RideSnapshot;
  checkins: Checkins;
  idx: number;
  /** The ride's current delay, to expect times by. */
  delaySec: number | null;
  /** The time to put the cursor in. */
  focus?: Field;
  onSave: (checkin: Checkin) => void;
  onClear: () => void;
  onClose: () => void;
}

export default function CheckinEditor({
  snapshot,
  checkins,
  idx,
  delaySec,
  focus,
  onSave,
  onClear,
  onClose,
}: CheckinEditorProps) {
  const cp = snapshot.checkpoints[idx];
  const tz = cp.timezone;
  const saved = checkins[idx] ?? null;
  const isStart = idx === 0;
  const isFinish = idx === snapshot.checkpoints.length - 1;

  const [arrival, setArrival] = useState<Draft>({
    kind: "exact",
    iso: saved?.arrivedAt ?? null,
  });
  const [departure, setDeparture] = useState<Draft>({
    kind: "exact",
    iso: saved?.departedAt ?? null,
  });

  // The plan moved by the delay. Not the estimate on show: once a checkpoint
  // is overdue that is always "now", which may be the wrong day.
  const expect = (planned: string | null) =>
    new Date(
      planned ? Date.parse(planned) + (delaySec ?? 0) * 1000 : Date.now(),
    ).toISOString();
  const expectedArrival = saved?.arrivedAt ?? expect(cp.plannedArrival);
  let lastLogged: string | null = null;
  for (let i = 0; i < idx; i++)
    for (const t of [checkins[i]?.arrivedAt, checkins[i]?.departedAt])
      if (t && (!lastLogged || Date.parse(t) > Date.parse(lastLogged)))
        lastLogged = t;
  const arrivedAt = isStart
    ? null
    : draftIso(arrival, tz, expectedArrival, lastLogged);
  // A departure is expected the planned stop after the arrival being typed.
  const plannedStopMs =
    cp.plannedArrival && cp.plannedDeparture
      ? Math.max(
          0,
          Date.parse(cp.plannedDeparture) - Date.parse(cp.plannedArrival),
        )
      : 0;
  const expectedDeparture = arrivedAt
    ? new Date(Date.parse(arrivedAt) + plannedStopMs).toISOString()
    : (saved?.departedAt ?? expect(cp.plannedDeparture));
  const departedAt = isFinish
    ? null
    : draftIso(departure, tz, expectedDeparture, arrivedAt ?? lastLogged);

  const draft: Checkin = { arrivedAt, departedAt };
  const empty = !arrivedAt && !departedAt;
  const impossible = leftBeforeArriving(draft);
  const blocked =
    unfinished(arrival, arrivedAt) ||
    unfinished(departure, departedAt) ||
    impossible ||
    (empty && !saved);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    if (empty) onClear();
    else onSave(draft);
    onClose();
  };

  const field = (
    key: Field,
    label: string,
    value: Draft,
    iso: string | null,
    expected: string,
    set: (d: Draft) => void,
  ) => {
    const problem = iso
      ? checkinProblem(
          snapshot,
          { ...checkins, [idx]: draft },
          idx,
          key,
          iso,
          Date.now(),
        )
      : null;
    const id = `ride-${key}`;
    const time =
      value.kind === "typed" ? value.time : iso ? localTime(iso, tz) : "";
    return (
      <fieldset className="ride-edit-field">
        <legend>{label}</legend>
        <div className="ride-edit-inputs">
          <div className="field">
            <label htmlFor={id}>Time ({zoneAbbr(iso ?? expected, tz)})</label>
            <input
              id={id}
              type="time"
              value={time}
              data-autofocus={focus === key || undefined}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(e) =>
                set({
                  kind: "typed",
                  time: e.target.value,
                  date: value.kind === "typed" ? value.date : null,
                })
              }
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-date`}>Date</label>
            <input
              id={`${id}-date`}
              type="date"
              value={
                value.kind === "typed" && value.date !== null
                  ? value.date
                  : iso
                    ? localDate(iso, tz)
                    : ""
              }
              disabled={!time}
              onChange={(e) =>
                set({ kind: "typed", time, date: e.target.value })
              }
              // Left empty: back to the date worked out from the time.
              onBlur={() => {
                if (value.kind === "typed" && value.date === "")
                  set({ ...value, date: null });
              }}
            />
          </div>
          <button
            type="button"
            className="ghost-btn"
            onClick={() =>
              set({ kind: "exact", iso: new Date().toISOString() })
            }
          >
            Now
          </button>
        </div>
        {problem && (
          <p
            className={`ride-note${impossible ? " ride-note--error" : ""}`}
            id={`${id}-problem`}
            role="status"
          >
            <i
              className="fa-solid fa-triangle-exclamation"
              aria-hidden="true"
            />{" "}
            {problem}
          </p>
        )}
      </fieldset>
    );
  };

  return (
    <RideDialog title={cp.name} onClose={onClose}>
      <form onSubmit={submit}>
        {!isStart &&
          field(
            "arrivedAt",
            "Arrived",
            arrival,
            arrivedAt,
            expectedArrival,
            setArrival,
          )}
        {!isFinish &&
          field(
            "departedAt",
            isStart ? "Started" : "Left (optional)",
            departure,
            departedAt,
            expectedDeparture,
            setDeparture,
          )}
        <div className="confirm-modal__actions ride-dialog-actions">
          {saved && (
            <button
              type="button"
              className="ghost-btn confirm-modal__confirm-btn ride-dialog-clear"
              onClick={() => {
                onClear();
                onClose();
              }}
            >
              Clear
            </button>
          )}
          <button type="button" className="ghost-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="action-btn action-btn-primary"
            disabled={blocked}
          >
            Save
          </button>
        </div>
      </form>
    </RideDialog>
  );
}
