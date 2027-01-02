import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  computeRideStatus,
  leftBeforeArriving,
  timeAdvice,
} from "../../calculator/realtimeRide";
import { findPlace, placeOf, withPlaceNames } from "../../realtime/ridePlan";
import { useRide } from "../../realtime/useRide";
import type {
  Checkin,
  RideDto,
  RideSnapshot,
  RideStatus,
} from "../../realtime/types";
import type { GpxTrackPoint } from "../../types";
import ConfirmModal from "../ConfirmModal";
import CheckinEditor from "./CheckinEditor";
import CheckpointList from "./CheckpointList";
import { messageOf } from "./errorMessage";
import RideCard, { type CardAction } from "./RideCard";
// Not lazy: losing signal before it is first opened must not break the tab.
import RideMap from "./RideMap";
import RideResult from "./RideResult";
import RideUndoToast, { type LoggedTap } from "./RideUndoToast";
import RideWarning from "./RideWarning";
import StrayTimes from "./StrayTimes";
import SyncStatus from "./SyncStatus";
import {
  checkpointCount,
  clock,
  clockFrom,
  dateText,
  deltaMinutes,
  deltaWords,
  earlyArrival,
  firstUnmentioned,
  paceHeadline,
  rideDayText,
  syncText,
  timeAdviceText,
  warningText,
  zoneAbbr,
} from "./rideFormat";
import { useNow } from "./useNow";

/** A second tap this soon after the first is taken as an accident. */
const DOUBLE_TAP_MS = 1000;

export interface RideLiveProps {
  userId: string | null;
  rideId: string;
  etaMarginOpen: number;
  etaMarginClose: number;
  /** The route that is loaded, which may not be this ride's. */
  gpxTrack: GpxTrackPoint[] | null;
  /** Out of a ride whose plan isn't the one that is loaded. */
  onBack?: () => void;
  /** Deletes the ride and leaves this view. Rejects without a connection. */
  onDelete: (rideId: string) => Promise<void>;
}

export default function RideLive(props: RideLiveProps) {
  const store = useRide(props.userId, props.rideId);
  if (store.ride) return <RideBoard {...props} {...store} ride={store.ride} />;
  return (
    <div className="ride-tab">
      {props.onBack && <BackButton onBack={props.onBack} />}
      {store.error ? (
        <div className="error-banner" role="alert">
          <p className="ride-error-text">{store.error}</p>
          <button type="button" className="ghost-btn" onClick={store.retry}>
            Try again
          </button>
        </div>
      ) : (
        <div className="map-loading" role="status">
          Loading ride…
        </div>
      )}
    </div>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="ride-link-btn ride-back" onClick={onBack}>
      <i className="fas fa-chevron-left" aria-hidden="true" /> Back
    </button>
  );
}

function RideBoard({
  ride,
  checkins,
  strays,
  error,
  sync,
  setCheckin,
  clearCheckin,
  takeStray,
  discardStray,
  retry,
  setFinished,
  etaMarginOpen,
  etaMarginClose,
  gpxTrack,
  onBack,
  onDelete,
}: RideLiveProps &
  Omit<ReturnType<typeof useRide>, "ride"> & { ride: RideDto }) {
  const snapshot = useMemo(
    () => withPlaceNames(ride.snapshot),
    [ride.snapshot],
  );
  const { nowMs, touch } = useNow();
  const status = useMemo(
    () =>
      computeRideStatus(snapshot, checkins, nowMs, {
        etaMarginOpen,
        etaMarginClose,
      }),
    [snapshot, checkins, nowMs, etaMarginOpen, etaMarginClose],
  );

  const [editing, setEditing] = useState<{
    idx: number;
    focus?: "arrivedAt" | "departedAt";
  } | null>(null);
  const [tap, setTap] = useState<LoggedTap | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    message: string;
    label: string;
    /** Red, unless it loses nothing. */
    tone?: "primary";
    onYes: () => void;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const lastTapRef = useRef(-Infinity);
  const listRef = useRef<HTMLDivElement>(null);

  const finished = ride.finished_at !== null;

  // The plan changed, perhaps on another device, and its checkpoints have other
  // numbers now. What is open or can be undone goes along, or is dropped.
  const [shown, setShown] = useState({ revision: ride.revision, snapshot });
  if (shown.revision !== ride.revision) {
    const move = <T extends { idx: number }>(at: T | null): T | null => {
      const idx =
        at && findPlace(snapshot, placeOf(shown.snapshot, at.idx), at.idx);
      return at && idx !== null ? { ...at, idx } : null;
    };
    setShown({ revision: ride.revision, snapshot });
    setEditing(move);
    setTap(move);
    setConfirm(null);
  }

  // Nothing is still to come on a finished ride.
  const rows = finished
    ? status.checkpoints.map((st) =>
        st.state === "logged"
          ? st
          : {
              ...st,
              state: "skipped" as const,
              stop: null,
              intermediateStop: null,
            },
      )
    : status.checkpoints;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await work();
    } catch (err) {
      setActionError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const finish = () => {
    setTap(null);
    void run(() => setFinished(true));
  };

  const save = (idx: number, checkin: Checkin | null) => {
    if (checkin) setCheckin(idx, checkin);
    else clearCheckin(idx);
    setActionError(null);
    touch();
  };

  const act = (action: CardAction) => {
    const now = Date.now();
    const since = now - lastTapRef.current;
    if (since >= 0 && since < DOUBLE_TAP_MS) return;
    lastTapRef.current = now;
    if (action.kind === "finish") return finish();

    const iso = new Date(now).toISOString();
    const why = earlyArrival(snapshot, checkins, status.latestIdx, action, iso);
    if (!why) return log(action, iso);
    setConfirm({
      title: `Already at ${snapshot.checkpoints[action.idx].name}?`,
      message: why,
      label: "Yes, I'm there",
      tone: "primary",
      onYes: () => log(action, iso),
    });
  };

  const askToDelete = () => {
    const logged = Object.keys(checkins).length;
    setConfirm({
      title: "Delete ride?",
      message: `${logged === 0 ? "The ride" : `The ride and its times at ${checkpointCount(logged)}`} will be deleted for good. The plan stays, and you can start a new ride from it.`,
      label: "Delete",
      onYes: () => void run(() => onDelete(ride.id)),
    });
  };

  const log = ({ idx, field }: CardAction & { kind: "log" }, iso: string) => {
    const cp = snapshot.checkpoints[idx];
    const before = checkins[idx] ?? null;
    const after = {
      arrivedAt: before?.arrivedAt ?? null,
      departedAt: before?.departedAt ?? null,
      [field]: iso,
    };
    if (leftBeforeArriving(after)) {
      // The arrival was typed in, for later than now.
      setActionError(
        `You can't leave ${cp.name} yet: its arrival is set to ${clockFrom(after.arrivedAt!, cp.timezone, iso)}. Correct that first.`,
      );
      setEditing({ idx, focus: "arrivedAt" });
      return;
    }
    save(idx, after);
    const what =
      idx === 0
        ? "Started"
        : field === "departedAt"
          ? `Left ${cp.name}`
          : `Arrived ${cp.name}`;
    setTap({ idx, before, text: `${what}, ${clock(iso, cp.timezone)}` });
  };

  const showMore = () => {
    const key = firstUnmentioned(status);
    const el =
      (key &&
        listRef.current?.querySelector<HTMLElement>(`[data-stop="${key}"]`)) ||
      listRef.current;
    const calm = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el?.scrollIntoView?.({
      block: "center",
      behavior: calm ? "auto" : "smooth",
    });
    el?.focus({ preventScroll: true });
  };

  // Read out only when the state changes: it holds no time that ticks.
  const announcement = [
    paceHeadline(status, snapshot),
    status.warning &&
      warningText(status.warning, snapshot, status.latestIdx).title,
    (sync.kind === "error" || sync.kind === "pending") && syncText(sync),
  ]
    .filter(Boolean)
    .join(". ");

  // The day and time where the rider last was, not where the phone thinks it is.
  const nowIso = new Date(nowMs).toISOString();
  const nowTz = snapshot.checkpoints[status.latestIdx ?? 0].timezone;

  return (
    <div className="ride-tab">
      <div className={`ride-head${finished ? " ride-head--finished" : ""}`}>
        {onBack && <BackButton onBack={onBack} />}
        <h2 className="ride-name">{ride.name}</h2>
        {!finished && (
          <p className="ride-today">
            {[
              dateText(nowIso, nowTz, nowIso),
              rideDayText(nowIso, nowTz, snapshot, checkins),
            ]
              .filter(Boolean)
              .join(" · ")}{" "}
            <small>
              {clock(nowIso, nowTz)} {zoneAbbr(nowIso, nowTz)}
            </small>
          </p>
        )}
        <SyncStatus sync={sync} onRetry={retry} />
      </div>
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      {(actionError ?? error) && (
        <div className="error-banner ride-error" role="alert">
          {actionError ?? error}
        </div>
      )}
      {sync.kind !== "synced" && sync.memoryOnly && (
        <div className="error-banner ride-error" role="alert">
          <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
          This device can&apos;t save your times. Keep this page open until
          they&apos;re sent.
        </div>
      )}
      <div className="ride-columns">
        <div className="ride-main">
          <StrayTimes
            strays={strays}
            snapshot={snapshot}
            nowMs={nowMs}
            onUse={(stray, idx) => {
              takeStray(stray.key, idx);
              touch();
            }}
            onDiscard={(stray) =>
              setConfirm({
                title: "Discard this time?",
                message: `The time you logged at ${stray.place.name} will be deleted for good.`,
                label: "Discard",
                onYes: () => discardStray(stray.key),
              })
            }
          />
          {finished ? (
            <RideResult
              snapshot={snapshot}
              status={status}
              nowMs={nowMs}
              busy={busy}
              onReopen={() => void run(() => setFinished(false))}
              onDelete={askToDelete}
            />
          ) : (
            <>
              <PaceStatus status={status} snapshot={snapshot} nowMs={nowMs} />
              <RideWarning
                status={status}
                snapshot={snapshot}
                onShowMore={showMore}
              />
              <RideCard
                snapshot={snapshot}
                checkins={checkins}
                status={status}
                nowMs={nowMs}
                nowTz={nowTz}
                busy={busy}
                onAction={act}
                onEdit={(idx, focus) => setEditing({ idx, focus })}
              />
              <RideMap
                snapshot={snapshot}
                latestIdx={status.latestIdx}
                nextIdx={status.nextIdx}
                gpxTrack={gpxTrack}
                leftAt={
                  status.checkpoints[status.latestIdx ?? 0].departure ?? null
                }
                dueAt={
                  status.nextIdx === null
                    ? null
                    : status.checkpoints[status.nextIdx].arrival
                }
              />
            </>
          )}
        </div>
        <div className="ride-side">
          <CheckpointList
            ref={listRef}
            snapshot={snapshot}
            checkins={checkins}
            checkpoints={rows}
            nowMs={nowMs}
            onEdit={(idx) => setEditing({ idx })}
          />
          {!finished && (
            <div className="ride-card-actions">
              {status.phase !== "arrived" && (
                <button
                  type="button"
                  className="ghost-btn ride-finish-btn"
                  disabled={busy}
                  onClick={() =>
                    setConfirm({
                      title: "Finish ride?",
                      message:
                        "The finish isn't logged yet. You can still finish the ride now, and reopen it later.",
                      label: "Finish ride",
                      tone: "primary",
                      onYes: finish,
                    })
                  }
                >
                  Finish ride
                </button>
              )}
              <button
                type="button"
                className="ghost-btn ghost-btn--danger"
                disabled={busy}
                onClick={askToDelete}
              >
                <i className="fas fa-trash" aria-hidden="true" /> Delete ride
              </button>
            </div>
          )}
        </div>
      </div>

      {editing && (
        <CheckinEditor
          key={editing.idx}
          snapshot={snapshot}
          checkins={checkins}
          idx={editing.idx}
          delaySec={status.delaySec}
          focus={editing.focus}
          onSave={(c) => {
            save(editing.idx, c);
            setTap(null);
          }}
          onClear={() => {
            save(editing.idx, null);
            setTap(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmModal
        open={confirm !== null}
        title={confirm?.title ?? ""}
        message={confirm?.message ?? ""}
        confirmLabel={confirm?.label}
        tone={confirm?.tone}
        onConfirm={() => {
          setConfirm(null);
          confirm?.onYes();
        }}
        onCancel={() => setConfirm(null)}
      />
      <RideUndoToast
        tap={tap}
        onUndo={(t) => {
          save(t.idx, t.before);
          setTap(null);
        }}
        onExpired={() => setTap(null)}
      />
    </div>
  );
}

/** The big ahead / on time / behind line, and what it's based on. */
function PaceStatus({
  status,
  snapshot,
  nowMs,
}: {
  status: RideStatus;
  snapshot: RideSnapshot;
  nowMs: number;
}) {
  const nowIso = new Date(nowMs).toISOString();
  const { latestIdx, pace } = status;
  let offPlan = "";
  let detail: ReactNode = null;
  if (latestIdx !== null) {
    const cp = snapshot.checkpoints[latestIdx];
    const st = status.checkpoints[latestIdx];
    const c = st.checkin;
    const at = c?.departedAt ?? c?.arrivedAt;
    const verb =
      latestIdx === 0
        ? "started"
        : c?.departedAt
          ? `left ${cp.name}`
          : `arrived ${cp.name}`;
    const delta = deltaMinutes(cp, st);
    if (pace === "on-time" && delta) offPlan = deltaWords(delta);
    if (at)
      detail = (
        <>
          {verb}{" "}
          <span className="ride-status-time">
            {clockFrom(at, cp.timezone, nowIso)}
          </span>
        </>
      );
  }
  const advice = timeAdvice(snapshot, status, nowMs);
  const icon =
    pace === "behind"
      ? "fa-arrow-down"
      : pace === "ahead"
        ? "fa-arrow-up"
        : pace === "on-time"
          ? "fa-check"
          : "fa-flag";
  return (
    <section
      className={`ride-status ride-status--${pace ?? "none"}`}
      aria-label="Status"
    >
      <div className="ride-headline">
        <i className={`fa-solid ${icon}`} aria-hidden="true" />{" "}
        {paceHeadline(status, snapshot)}
      </div>
      {detail && (
        <div className="ride-status-detail">
          {offPlan && <strong>{offPlan}</strong>} <span>{detail}</span>
        </div>
      )}
      {advice && (
        <p className="ride-status-advice">
          {timeAdviceText(advice, snapshot, status)}
        </p>
      )}
    </section>
  );
}
