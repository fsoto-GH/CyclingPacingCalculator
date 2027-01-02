import { useState } from "react";
import { removeRide } from "../../realtime/rideStore";
import type { RideSummaryDto } from "../../realtime/types";
import { usePlanRide } from "../../realtime/usePlanRide";
import type { GpxTrackPoint } from "../../types";
import ConfirmModal from "../ConfirmModal";
import RideLive from "./RideLive";

export interface RealtimeTabProps {
  userId: string | null;
  etaMarginOpen: number;
  etaMarginClose: number;
  /** The route that is loaded, for the map. */
  gpxTrack: GpxTrackPoint[] | null;
  /** The plan that is loaded, or null if it was never saved. */
  plan: { id: string; name: string; isMine: boolean } | null;
  /** Why a ride can't be started from it right now, or null. */
  startBlocked: string | null;
  /** Loading another plan would lose something. */
  hasUnsavedChanges: boolean;
  /** Asks to start a ride, saving the plan first if need be. */
  onStart: () => void;
  /** Loads another plan. Rejects if it can't. */
  onOpenPlan: (planId: string) => Promise<void>;
}

/** The ride of the plan that is loaded, or a way to start one. */
export default function RealtimeTab(props: RealtimeTabProps) {
  // Another account or plan starts over with its own ride.
  return <PlanRide key={`${props.userId} ${props.plan?.id}`} {...props} />;
}

function PlanRide({
  userId,
  etaMarginOpen,
  etaMarginClose,
  gpxTrack,
  plan,
  startBlocked,
  hasUnsavedChanges,
  onStart,
  onOpenPlan,
}: RealtimeTabProps) {
  const { ride, known, others, loading, error, refresh } = usePlanRide(
    userId,
    plan?.id ?? null,
  );
  /** Another plan's ride, shown on its own as the plan couldn't be loaded. */
  const [apart, setApart] = useState<string | null>(null);
  const [asking, setAsking] = useState<RideSummaryDto | null>(null);
  const [opening, setOpening] = useState(false);

  const open = async (other: RideSummaryDto) => {
    setAsking(null);
    setOpening(true);
    try {
      await onOpenPlan(other.plan_id);
    } catch {
      setApart(other.id);
    } finally {
      setOpening(false);
    }
  };

  const showId = apart ?? ride?.id;
  // With a ride of its own under way, other rides would only distract.
  const links = apart || (ride && !ride.finished_at) ? [] : others;
  return (
    <>
      {apart && (
        <p className="ride-tab ride-aside ride-muted">
          This plan couldn&apos;t be loaded, so only its ride is shown.
        </p>
      )}
      {links.length > 0 && (
        <div className="ride-tab ride-aside">
          {links.map((other) => (
            <button
              key={other.id}
              type="button"
              className="ride-link-btn"
              disabled={opening}
              onClick={() =>
                hasUnsavedChanges ? setAsking(other) : void open(other)
              }
            >
              <i className="fas fa-stopwatch" aria-hidden="true" /> {other.name}
              : ride in progress. {opening ? "Opening…" : "Open"}
            </button>
          ))}
        </div>
      )}
      {showId ? (
        <RideLive
          key={showId}
          userId={userId}
          rideId={showId}
          etaMarginOpen={etaMarginOpen}
          etaMarginClose={etaMarginClose}
          gpxTrack={gpxTrack}
          onBack={apart ? () => setApart(null) : undefined}
          onDelete={async (id) => {
            if (userId) await removeRide(userId, id);
            setApart(null);
          }}
        />
      ) : plan && !known ? (
        <div className="ride-tab">
          {error && !loading ? (
            <div className="error-banner ride-error" role="alert">
              <p className="ride-error-text">{error}</p>
              <button type="button" className="ghost-btn" onClick={refresh}>
                Try again
              </button>
            </div>
          ) : (
            <div className="map-loading" role="status">
              Loading ride…
            </div>
          )}
        </div>
      ) : (
        <NoRide plan={plan} startBlocked={startBlocked} onStart={onStart} />
      )}
      <ConfirmModal
        open={asking !== null}
        title={`Open ${asking?.name ?? ""}?`}
        message={`This loads that plan. Unsaved changes to ${plan?.name ?? "the plan you have open"} will be lost.`}
        confirmLabel="Open without saving"
        onConfirm={() => asking && void open(asking)}
        onCancel={() => setAsking(null)}
      />
    </>
  );
}

function NoRide({
  plan,
  startBlocked,
  onStart,
}: Pick<RealtimeTabProps, "plan" | "startBlocked" | "onStart">) {
  return (
    <div className="ride-tab">
      <div className="projections-empty ride-empty">
        <i className="fas fa-stopwatch" aria-hidden="true" />
        <p>
          {plan ? (
            <>
              <b>{plan.name}</b> has no ride yet.
            </>
          ) : (
            "This plan has no ride yet."
          )}{" "}
          Start one when you&apos;re ready to go. You log your times at each
          checkpoint and see how far ahead or behind you are.
        </p>
        {!plan && <p className="ride-muted">The plan has to be saved first.</p>}
        {plan && !plan.isMine && (
          <p className="ride-muted">
            This is someone else&apos;s plan, so you&apos;ll save your own copy
            first.
          </p>
        )}
        <button
          type="button"
          className="ghost-btn"
          disabled={startBlocked !== null}
          onClick={onStart}
        >
          Start ride
        </button>
        {startBlocked && (
          <p className="ride-muted ride-blocked">{startBlocked}</p>
        )}
      </div>
    </div>
  );
}
