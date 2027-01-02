import { useContext, useEffect, useRef, useState } from "react";
import { AmenityContext } from "../amenityContext";
import { AMENITY_LIST } from "../calculator/nearbyStops";
import { useAppSettings } from "../AppSettingsContext";
import type { UnitSystem } from "../types";
import { TitleWithHelp } from "./HelpLink";
import { StopTypeChecks } from "./StopTypeChecks";
import {
  WARN_INDEX,
  closestStepIndex,
  fmtStep,
  stepsForUnit,
} from "../calculator/searchRadius";

interface FindNearbyModalProps {
  unitSystem: UnitSystem;
  onClose: () => void;
  /** Called with the saved params so the caller can immediately re-search. */
  onSave?: (radiusM: number, types: Set<string>, textQuery: string) => void;
}

export default function FindNearbyModal({
  unitSystem,
  onClose,
  onSave,
}: FindNearbyModalProps) {
  const {
    searchMode,
    setSearchMode,
    selectedTypes,
    textQuery,
    radiusM,
    setSelectedTypes,
    setTextQuery,
    setRadiusM,
  } = useContext(AmenityContext);
  const { enableGooglePlaces } = useAppSettings();
  const steps = stepsForUnit(unitSystem);
  const [sliderIndex, setSliderIndex] = useState(() =>
    closestStepIndex(radiusM, steps),
  );
  const currentRadiusM = steps[sliderIndex];
  const dialogRef = useRef<HTMLDialogElement>(null);
  // The text counts only while the shared search mode is Text.
  const activeText = searchMode === "text" ? textQuery : "";
  const [validationError, setValidationError] = useState<string | null>(null);

  // Open the native dialog on mount
  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  function handleSelectAll() {
    const allSelected = AMENITY_LIST.every((t) => selectedTypes.has(t));
    setSelectedTypes(allSelected ? new Set() : new Set(AMENITY_LIST));
  }

  function handleSave() {
    const hasText = enableGooglePlaces && activeText.trim().length > 0;
    if (!hasText && selectedTypes.size === 0) {
      setValidationError("Select at least one stop type.");
      return;
    }
    setValidationError(null);
    setRadiusM(currentRadiusM);
    onSave?.(
      currentRadiusM,
      selectedTypes,
      enableGooglePlaces ? activeText : "",
    );
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal find-nearby-modal"
      onClose={onClose}
    >
      <div className="legend-header">
        <TitleWithHelp help="nearby-stops">
          <h2>Stop Search Criteria</h2>
        </TitleWithHelp>
        <button className="legend-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="legend-body">
        <div className="fnm-radius-row">
          <label className="fnm-radius-label" htmlFor="fnm-radius-slider">
            Search radius:{" "}
            <strong>{fmtStep(currentRadiusM, unitSystem)}</strong>
          </label>
          <input
            id="fnm-radius-slider"
            type="range"
            className="fnm-radius-slider"
            min={0}
            max={steps.length - 1}
            step={1}
            value={sliderIndex}
            onChange={(e) => setSliderIndex(Number(e.target.value))}
          />
          <div className="fnm-radius-ticks">
            {steps.map((s, i) => (
              <span
                key={i}
                className={i === sliderIndex ? "fnm-tick-active" : ""}
              >
                {fmtStep(s, unitSystem)}
              </span>
            ))}
          </div>
          {sliderIndex >= WARN_INDEX ? (
            <p className="fnm-radius-warn">
              ⚠ Large radius — search may take a while.
            </p>
          ) : (
            <p
              className="fnm-radius-warn fnm-radius-warn--hidden"
              aria-hidden="true"
            >
              &nbsp;
            </p>
          )}
        </div>

        <div className="fnm-checks-header">
          <span className="fnm-checks-title">Stop Types</span>
          <button
            type="button"
            className="action-btn action-btn-export fnm-select-all-btn"
            onClick={handleSelectAll}
            disabled={activeText.trim().length > 0}
          >
            {AMENITY_LIST.every((t) => selectedTypes.has(t))
              ? "Deselect All"
              : "Select All"}
          </button>
        </div>
        <StopTypeChecks
          selected={selectedTypes}
          onChange={setSelectedTypes}
          disabled={activeText.trim().length > 0}
          googlePlaces={enableGooglePlaces}
        />

        {enableGooglePlaces && (
          <div className="fnm-text-search-section">
            <label className="fnm-custom-label" htmlFor="fnm-text-query-input">
              Google Places text search
              <span className="fnm-custom-hint">
                {" "}
                — disables type checkboxes
              </span>
            </label>
            <input
              id="fnm-text-query-input"
              type="text"
              className="fnm-custom-input"
              value={activeText}
              onChange={(e) => {
                setTextQuery(e.target.value);
                setSearchMode(e.target.value.trim() ? "text" : "types");
              }}
              placeholder="e.g. Walmart, Starbucks, bike shop"
            />
          </div>
        )}
      </div>

      <div className="legend-footer">
        {validationError && (
          <p className="fnm-validation-error">{validationError}</p>
        )}
        <button
          type="button"
          className="action-btn action-btn-export"
          onClick={handleSave}
        >
          Save
        </button>
      </div>
    </dialog>
  );
}
