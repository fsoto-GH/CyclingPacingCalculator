import { useEffect, useRef, useState } from "react";
import type { RestStopForm, UnitSystem } from "../types";
import { useAppSettings } from "../AppSettingsContext";
import { fetchPlaceDetails } from "../api";
import {
  diffStopWithPlace,
  type StopChange,
  type StopPlaceDiff,
} from "../calculator/stopPlaceDiff";

interface Props {
  stop: RestStopForm;
  unitSystem: UnitSystem;
  onApply: (patch: Partial<RestStopForm>) => void;
}

/**
 * "Check for changes" on a stop picked from Google: looks its place up again
 * and lets the rider accept what changed. Nothing is saved without "Apply".
 */
export default function CheckPlaceChanges({
  stop,
  unitSystem,
  onApply,
}: Props) {
  const { user, enableServerFunctions, enableGooglePlaces } = useAppSettings();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<StopPlaceDiff | "error" | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  if (
    !stop.googlePlaceId ||
    !user ||
    !enableServerFunctions ||
    !enableGooglePlaces
  )
    return null;
  const placeId = stop.googlePlaceId;

  const check = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const place = await fetchPlaceDetails(placeId, ctrl.signal);
      if (!ctrl.signal.aborted)
        setResult(diffStopWithPlace(stop, place, unitSystem));
    } catch {
      if (!ctrl.signal.aborted) setResult("error");
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="rs-open-in-google rs-check-changes"
        onClick={check}
        disabled={loading}
        title="Compare this stop with Google's current details"
      >
        <i
          className={`fa-solid ${loading ? "fa-spinner fa-spin" : "fa-rotate"}`}
          aria-hidden="true"
        />
        {loading ? "Checking…" : "Check for changes"}
      </button>
      {result && (
        <PlaceChangesDialog
          stopName={stop.name}
          result={result}
          onApply={onApply}
          onClose={() => setResult(null)}
        />
      )}
    </>
  );
}

function PlaceChangesDialog({
  stopName,
  result,
  onApply,
  onClose,
}: {
  stopName: string;
  result: StopPlaceDiff | "error";
  onApply: (patch: Partial<RestStopForm>) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const changes: StopChange[] = result === "error" ? [] : result.changes;
  const [picked, setPicked] = useState<Set<StopChange["key"]>>(
    () => new Set(changes.map((c) => c.key)),
  );

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal?.();
  }, []);

  const close = () => {
    ref.current?.close();
    onClose();
  };
  const quiet: Partial<RestStopForm> =
    result === "error" || result.gone ? {} : result.quiet;
  const apply = () => {
    const accepted = changes.filter((c) => picked.has(c.key));
    const patch = accepted.reduce<Partial<RestStopForm>>(
      (p, c) => ({ ...p, ...c.patch }),
      { ...quiet },
    );
    // The hours count as checked only when Google's match the saved ones or
    // the rider took Google's. A lookup without hours, or an hours change
    // left unticked, leaves them unconfirmed (and Race Sheet still warns).
    const hoursConfirmed =
      result !== "error" &&
      !result.gone &&
      (result.hoursConfirmed || accepted.some((c) => c.key === "hours"));
    if (hoursConfirmed) patch.hoursCheckedAt = new Date().toISOString();
    if (Object.keys(patch).length > 0) onApply(patch);
    close();
  };
  const toggle = (key: StopChange["key"]) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <dialog ref={ref} className="legend-modal place-changes" onClose={onClose}>
      <div className="legend-header">
        <h2>Changes on Google</h2>
        <button className="legend-close" onClick={close} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="legend-body place-changes__body">
        {result === "error" ? (
          <p>Couldn&rsquo;t reach Google. Try again in a moment.</p>
        ) : result.gone ? (
          <p className="place-changes__warn" role="alert">
            <i
              className="fa-solid fa-triangle-exclamation"
              aria-hidden="true"
            />{" "}
            Google no longer lists this place. <strong>{stopName}</strong> keeps
            its saved details; search near it on the map to pick it again.
          </p>
        ) : (
          <>
            {result.closedNotice && (
              <p className="place-changes__warn" role="alert">
                <i
                  className="fa-solid fa-triangle-exclamation"
                  aria-hidden="true"
                />{" "}
                {result.closedNotice}
              </p>
            )}
            {changes.length === 0 ? (
              <p>No changes since you saved this stop.</p>
            ) : (
              <>
                <p className="place-changes__intro">
                  Pick the changes to apply to <strong>{stopName}</strong>.
                </p>
                <ul className="place-changes__list">
                  {changes.map((c) => (
                    <li key={c.key}>
                      <label className="place-changes__row">
                        <input
                          type="checkbox"
                          checked={picked.has(c.key)}
                          onChange={() => toggle(c.key)}
                        />
                        <span className="place-changes__field">{c.label}</span>
                        <span className="place-changes__vals">
                          <span className="place-changes__saved">
                            Saved: <s>{c.saved || "—"}</s>
                          </span>
                          <span className="place-changes__now">
                            Google now: {c.now}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <div className="legend-footer">
        {changes.length > 0 ? (
          <>
            <button type="button" className="action-btn" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="action-btn action-btn-export"
              onClick={apply}
              disabled={picked.size === 0}
            >
              Apply selected
            </button>
          </>
        ) : (
          <button
            type="button"
            className="action-btn action-btn-export"
            onClick={apply}
          >
            Done
          </button>
        )}
      </div>
    </dialog>
  );
}
