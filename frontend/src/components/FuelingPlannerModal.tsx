import { useEffect, useRef, useState } from "react";
import type {
  NutritionPlanDocument,
  PlannerInstance,
} from "fuel-hydration-scheduler";
import { isPlanStale } from "fuel-hydration-scheduler/document";
import type { NutritionSettings } from "../nutritionSettings";
import { plannerDefaults } from "../fueling";
import ConfirmModal from "./ConfirmModal";

export interface FuelingPlannerTarget {
  segIdx: number;
  splitIdx: number;
  title: string;
  subtitle: string;
  durationMin: number;
  document?: NutritionPlanDocument;
}

interface FuelingPlannerModalProps {
  target: FuelingPlannerTarget | null;
  settings: NutritionSettings;
  onSave: (
    target: FuelingPlannerTarget,
    document: NutritionPlanDocument,
  ) => void;
  onClose: () => void;
}

/**
 * Hosts the fuel-hydration-scheduler planner for one split. The planner owns
 * its inputs and the solver; this modal owns opening, closing, and saving.
 * Save is enabled only while the planner holds a feasible optimized plan.
 * Render it with a `key` per split so its state starts fresh for each one.
 */
export default function FuelingPlannerModal({
  target,
  settings,
  onSave,
  onClose,
}: FuelingPlannerModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const plannerRef = useRef<PlannerInstance | null>(null);
  const [loading, setLoading] = useState(false);
  const [mountError, setMountError] = useState<string | null>(null);
  const [startFresh, setStartFresh] = useState(false);
  const [canSave, setCanSave] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const open = target !== null;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    const host = hostRef.current;
    if (!target || !host) return;
    let cancelled = false;
    setLoading(true);
    setMountError(null);
    setSaveError(null);
    setCanSave(false);
    setDirty(false);

    import("fuel-hydration-scheduler")
      .then(({ mountPlanner }) => {
        if (cancelled) return;
        const document = startFresh ? undefined : target.document;
        try {
          const planner = mountPlanner(host, {
            embedded: true,
            durationMin: target.durationMin,
            defaults: plannerDefaults(settings),
            document,
            onChange: () => {
              setCanSave(false);
              setDirty(true);
              setSaveError(null);
            },
            onResult: ({ status }) => {
              setCanSave(status === "feasible");
              setDirty(true);
            },
          });
          plannerRef.current = planner;
          // A saved plan that still fits the split can be re-saved as is.
          try {
            planner.getDocument();
            setCanSave(true);
          } catch {
            setCanSave(false);
          }
        } catch (error) {
          setMountError(
            error instanceof Error
              ? error.message
              : "The planner could not open.",
          );
        }
      })
      .catch(() => {
        if (!cancelled)
          setMountError(
            "The planner could not be loaded. Check your connection and try again.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      plannerRef.current?.destroy();
      plannerRef.current = null;
    };
  }, [target, startFresh, settings]);

  const requestClose = () => {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  const handleSave = () => {
    const planner = plannerRef.current;
    if (!target || !planner) return;
    let document: NutritionPlanDocument;
    try {
      document = planner.getDocument();
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : "Optimize the plan before saving.",
      );
      setCanSave(false);
      return;
    }
    if (isPlanStale(document, target.durationMin)) {
      setSaveError(
        `This plan is for ${document.config.durationMin} minutes, but the split takes ` +
          `${target.durationMin} minutes. Set the duration back to ${target.durationMin} minutes and optimize again.`,
      );
      return;
    }
    onSave(target, document);
  };

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal fueling-planner-modal"
      aria-labelledby="fueling-planner-title"
      onCancel={(e) => {
        // Escape: confirm before discarding an optimized-but-unsaved plan.
        e.preventDefault();
        requestClose();
      }}
    >
      <div className="legend-header">
        <div className="fueling-planner-heading">
          <h2 id="fueling-planner-title">{target?.title ?? "Fueling plan"}</h2>
          {target && (
            <span className="fueling-planner-sub">{target.subtitle}</span>
          )}
        </div>
        <button
          className="legend-close"
          onClick={requestClose}
          aria-label="Close"
        >
          <i className="fas fa-times" />
        </button>
      </div>
      <div className="legend-body fueling-planner-body">
        {loading && (
          <div className="fueling-planner-loading">
            <span className="btn-spinner" aria-hidden="true" /> Loading planner…
          </div>
        )}
        {mountError && (
          <div className="fueling-planner-error" role="alert">
            <p>{mountError}</p>
            {target?.document && !startFresh && (
              <button
                type="button"
                className="ghost-btn"
                onClick={() => setStartFresh(true)}
              >
                Start a new plan for this split
              </button>
            )}
          </div>
        )}
        <div ref={hostRef} className="fueling-planner-host" />
      </div>
      <div className="legend-footer fueling-planner-footer">
        <span className="fueling-planner-hint" role="status">
          {saveError ??
            (canSave
              ? "Ready to save."
              : "Optimize the plan to save it to this split.")}
        </span>
        <button type="button" className="ghost-btn" onClick={requestClose}>
          Cancel
        </button>
        <button
          type="button"
          className="action-btn action-btn-primary"
          disabled={!canSave}
          onClick={handleSave}
        >
          Save plan
        </button>
      </div>
      <ConfirmModal
        open={confirmDiscard}
        title="Discard changes?"
        message="This split’s fueling plan has unsaved changes."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </dialog>
  );
}
