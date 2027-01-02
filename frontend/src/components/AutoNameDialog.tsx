import { useEffect, useMemo, useRef, useState } from "react";
import type { AutoNameOptions, AutoNameSettings, CourseForm } from "../types";
import {
  AUTO_NAME_PRESETS,
  AUTO_NAME_TOKENS,
  DEFAULT_AUTO_NAME_SETTINGS,
  buildAutoNameItems,
  defaultPlaceName,
  isSelectedByDefault,
  isTownship,
  isUserNamed,
  placeKey,
  splitPlaceLabel,
  type AutoNameItem,
} from "../calculator/autoName";
import { TitleWithHelp } from "./HelpLink";

type TemplateField = "segmentTemplate" | "splitTemplate" | "transitTemplate";

const OPTION_LABELS: [keyof AutoNameOptions, string][] = [
  ["separateTransit", "Number transit separately (legs skip it)"],
  ["dropTownship", "Drop “Township” from place names"],
  ["mergeSamePlace", "Same start and end → “Around X”"],
  ["skipSoleSplit", "Skip a split that is its whole segment"],
  ["statesOnCrossing", "Add the state when crossing a state line"],
];

const FIELD_LABELS: Record<TemplateField, string> = {
  segmentTemplate: "segment",
  splitTemplate: "split",
  transitTemplate: "transit",
};

export interface AutoNameDialogProps {
  open: boolean;
  form: CourseForm;
  cityLabels: (string | null)[][];
  startCity: string | null;
  /** Some places are still being looked up. */
  labelsLoading: boolean;
  /** Places the course needs that have no name: lookups that failed. */
  missingPlaces: number;
  /** Look up again the places that weren't found. */
  onRetryLookups: () => void;
  onCancel: () => void;
  onApply: (
    items: AutoNameItem[],
    selectedIds: Set<string>,
    settings: AutoNameSettings,
  ) => void;
}

export function AutoNameDialog(props: AutoNameDialogProps) {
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
      className="legend-modal an-modal"
      onClose={props.onCancel}
    >
      {props.open && <AutoNameBody {...props} />}
    </dialog>
  );
}

function itemLabel(it: AutoNameItem): string {
  return it.kind === "segment"
    ? `Segment ${it.segIdx + 1}`
    : `Split ${it.segIdx + 1}.${(it.splitIdx ?? 0) + 1}`;
}

function skipText(it: AutoNameItem): string {
  if (it.skipReason === "sole-split")
    return it.isTransit
      ? "Not named: same as its transit"
      : "Not named: same as its segment";
  if (it.skipReason === "missing-place") return "Place not found yet";
  return "No change";
}

function AutoNameBody({
  form,
  cityLabels,
  startCity,
  labelsLoading,
  missingPlaces,
  onRetryLookups,
  onCancel,
  onApply,
}: AutoNameDialogProps) {
  // Opening the dialog tries once more for places an earlier lookup missed.
  useEffect(() => {
    if (missingPlaces > 0 && !labelsLoading) onRetryLookups();
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [settings, setSettings] = useState<AutoNameSettings>(
    () => form.autoName ?? DEFAULT_AUTO_NAME_SETTINGS,
  );
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [focusField, setFocusField] = useState<TemplateField>("splitTemplate");
  const [showAllPlaces, setShowAllPlaces] = useState(false);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const inputs = {
    segmentTemplate: useRef<HTMLInputElement>(null),
    splitTemplate: useRef<HTMLInputElement>(null),
    transitTemplate: useRef<HTMLInputElement>(null),
  };

  const hasTransit = form.segments.some((s) => !!s.nullified);
  const showTransitField = hasTransit && settings.options.separateTransit;
  const unit = form.unitSystem === "imperial" ? "mi" : "km";

  const items = useMemo(
    () => buildAutoNameItems({ form, cityLabels, startCity, settings }),
    [form, cityLabels, startCity, settings],
  );
  const isSelected = (it: AutoNameItem) =>
    it.proposed !== null &&
    it.proposed !== it.currentName &&
    (toggled[it.id] ?? isSelectedByDefault(it));
  const selectedIds = new Set(items.filter(isSelected).map((it) => it.id));
  const changeable = items.filter(
    (it) => it.proposed !== null && it.proposed !== it.currentName,
  );
  const allOn = changeable.length > 0 && changeable.every(isSelected);
  const rows = onlyChanges ? changeable : items;

  // Distinct places in course order, with how many splits use each.
  const places = useMemo(() => {
    const out = new Map<string, { label: string; uses: number }>();
    for (const it of items) {
      if (it.kind !== "split") continue;
      for (const l of [it.fromLabel, it.toLabel]) {
        if (!l) continue;
        const k = placeKey(l);
        const p = out.get(k);
        if (p) p.uses++;
        else out.set(k, { label: l, uses: 1 });
      }
    }
    return [...out.values()];
  }, [items]);
  const overrideFor = (label: string): string | undefined => {
    const k = placeKey(label);
    for (const [key, v] of Object.entries(settings.placeOverrides))
      if (placeKey(key) === k) return v;
    return undefined;
  };
  const flagged = places.filter(
    (p) =>
      isTownship(splitPlaceLabel(p.label).city) ||
      overrideFor(p.label) !== undefined,
  );
  const shownPlaces = showAllPlaces ? places : flagged;

  const setTemplate = (field: TemplateField, value: string) =>
    setSettings((s) => ({ ...s, [field]: value }));
  const setOption = (key: keyof AutoNameOptions, value: boolean) =>
    setSettings((s) => ({ ...s, options: { ...s.options, [key]: value } }));
  const setOverride = (label: string, value: string) =>
    setSettings((s) => {
      const k = placeKey(label);
      const next: Record<string, string> = {};
      for (const [key, v] of Object.entries(s.placeOverrides))
        if (placeKey(key) !== k) next[key] = v;
      next[label] = value;
      return { ...s, placeOverrides: next };
    });

  const insertToken = (token: string) => {
    const field =
      focusField === "transitTemplate" && !showTransitField
        ? "splitTemplate"
        : focusField;
    const el = inputs[field].current;
    const value = settings[field];
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    setTemplate(field, next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const templateRow = (field: TemplateField, label: string, id: string) => (
    <>
      <label
        htmlFor={id}
        className={field === "transitTemplate" ? "an-transit-label" : undefined}
      >
        {label}
      </label>
      <input
        id={id}
        ref={inputs[field]}
        type="text"
        className={`an-template${field === "transitTemplate" ? " an-template--transit" : ""}`}
        value={settings[field]}
        maxLength={200}
        spellCheck={false}
        onFocus={() => setFocusField(field)}
        onChange={(e) => setTemplate(field, e.target.value)}
      />
    </>
  );

  return (
    <>
      <div className="legend-header">
        <TitleWithHelp help="auto-name">
          <h2>Auto-Name</h2>
        </TitleWithHelp>
        <button className="legend-close" onClick={onCancel} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="legend-body an-body">
        <section className="an-section">
          <div className="an-presets" role="group" aria-label="Presets">
            <span className="an-row-label">Presets</span>
            {AUTO_NAME_PRESETS.map((p) => {
              const active =
                settings.segmentTemplate === p.segmentTemplate &&
                settings.splitTemplate === p.splitTemplate &&
                (!showTransitField ||
                  settings.transitTemplate === p.transitTemplate);
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`an-preset${active ? " an-preset--active" : ""}`}
                  aria-pressed={active}
                  onClick={() =>
                    setSettings((s) => ({
                      ...s,
                      segmentTemplate: p.segmentTemplate,
                      splitTemplate: p.splitTemplate,
                      transitTemplate: p.transitTemplate,
                    }))
                  }
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="an-templates">
            {templateRow("segmentTemplate", "Segment", "an-tpl-seg")}
            {templateRow("splitTemplate", "Split", "an-tpl-split")}
            {showTransitField &&
              templateRow("transitTemplate", "Transit", "an-tpl-transit")}
          </div>
          <div className="an-tokens">
            <span className="an-tokens-hint">
              Insert into{" "}
              {
                FIELD_LABELS[
                  focusField === "transitTemplate" && !showTransitField
                    ? "splitTemplate"
                    : focusField
                ]
              }
              :
            </span>
            {AUTO_NAME_TOKENS.map((t) => (
              <button
                key={t.token}
                type="button"
                className="an-token"
                title={t.help}
                // Keep the caret in the template while clicking.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertToken(t.token)}
              >
                {t.token}
              </button>
            ))}
          </div>
          <div className="an-options">
            {OPTION_LABELS.filter(
              ([k]) => k !== "separateTransit" || hasTransit,
            ).map(([k, label]) => (
              <label key={k} className="an-option">
                <input
                  type="checkbox"
                  checked={settings.options[k]}
                  onChange={(e) => setOption(k, e.target.checked)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </section>

        {places.length > 0 && (
          <section className="an-section">
            <div className="an-section-head">
              <h3>
                {showAllPlaces
                  ? `All place names (${places.length})`
                  : `Place names to check (${flagged.length} of ${places.length})`}
              </h3>
              <span className="an-muted">
                Edit a name once to change it in every split that uses it. Saved
                with the plan.
              </span>
            </div>
            <div className="an-places">
              {shownPlaces.map((p) => {
                const override = overrideFor(p.label);
                const value =
                  override ?? defaultPlaceName(p.label, settings.options);
                const flag =
                  isTownship(splitPlaceLabel(p.label).city) ||
                  override !== undefined;
                return (
                  <div
                    key={placeKey(p.label)}
                    className={`an-place${flag ? " an-place--flag" : ""}`}
                  >
                    <input
                      type="text"
                      aria-label={`Name for ${p.label}`}
                      title={`Looked up as ${p.label}`}
                      value={value}
                      maxLength={80}
                      size={Math.min(24, Math.max(6, value.length + 1))}
                      onChange={(e) => setOverride(p.label, e.target.value)}
                    />
                    <span
                      className="an-place-uses"
                      title={`Used by ${p.uses} split ends`}
                    >
                      ×{p.uses}
                    </span>
                  </div>
                );
              })}
              {flagged.length === 0 && !showAllPlaces && (
                <span className="an-muted">Nothing looks off.</span>
              )}
              {places.length > flagged.length && (
                <button
                  type="button"
                  className="an-link-btn"
                  onClick={() => setShowAllPlaces((v) => !v)}
                >
                  {showAllPlaces
                    ? "Show only ones to check"
                    : `Show all ${places.length}`}
                </button>
              )}
            </div>
          </section>
        )}

        <section className="an-section an-section--preview">
          <div className="an-section-head">
            <h3>Preview</h3>
            <label className="an-option an-option--small">
              <input
                type="checkbox"
                checked={onlyChanges}
                onChange={(e) => setOnlyChanges(e.target.checked)}
              />
              <span>Only changes</span>
            </label>
            <span className="an-muted an-push">
              {selectedIds.size} of {items.length} will be renamed
            </span>
          </div>
          <div className="an-table-wrap">
            <table className="an-table">
              <thead>
                <tr>
                  <th scope="col" className="an-col-check">
                    <input
                      type="checkbox"
                      aria-label="Select all changes"
                      checked={allOn}
                      disabled={changeable.length === 0}
                      onChange={() => {
                        const next: Record<string, boolean> = {};
                        for (const it of changeable) next[it.id] = !allOn;
                        setToggled(next);
                      }}
                    />
                  </th>
                  <th scope="col" className="an-col-item">
                    Item
                  </th>
                  <th scope="col">Current name</th>
                  <th scope="col">New name</th>
                  <th scope="col" className="an-col-dist">
                    Dist
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((it) => {
                  const canChange =
                    it.proposed !== null && it.proposed !== it.currentName;
                  const on = isSelected(it);
                  return (
                    <tr
                      key={it.id}
                      className={`${it.kind === "segment" ? "an-row-seg" : ""}${it.isTransit ? " an-row-transit" : ""}`}
                    >
                      <td className="an-col-check">
                        <input
                          type="checkbox"
                          aria-label={`Rename ${itemLabel(it)}`}
                          checked={on}
                          disabled={!canChange}
                          onChange={(e) =>
                            setToggled((t) => ({
                              ...t,
                              [it.id]: e.target.checked,
                            }))
                          }
                        />
                      </td>
                      <th scope="row" className="an-col-item">
                        {itemLabel(it)}
                        {it.isTransit && it.kind === "segment" && (
                          <span className="an-badge an-badge--transit">
                            Transit
                          </span>
                        )}
                      </th>
                      <td
                        className={`an-name${on ? " an-name--old" : ""}`}
                        title={it.currentName}
                      >
                        {it.currentName || <span className="an-muted">—</span>}
                        {canChange && isUserNamed(it) && (
                          <span
                            className="an-badge"
                            title="Typed by you; not ticked unless you tick it"
                          >
                            Yours
                          </span>
                        )}
                      </td>
                      <td
                        className={`an-name${on ? " an-name--new" : " an-name--none"}`}
                        title={it.proposed ?? undefined}
                      >
                        {canChange ? it.proposed : skipText(it)}
                      </td>
                      <td className="an-col-dist">
                        {it.distance !== null && it.distance > 0
                          ? `${Math.round(it.distance)} ${unit}`
                          : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <div className="legend-footer an-footer">
        <span className="an-muted">
          {labelsLoading ? (
            "Some places are still being looked up; their rows can't be named yet."
          ) : missingPlaces > 0 ? (
            <>
              {missingPlaces === 1
                ? "1 place couldn't be found."
                : `${missingPlaces} places couldn't be found.`}
              <button
                type="button"
                className="an-link-btn"
                onClick={onRetryLookups}
              >
                Look up again
              </button>
            </>
          ) : (
            "You can undo this for a few seconds after renaming."
          )}
        </span>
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
          disabled={selectedIds.size === 0}
          onClick={() => onApply(items, selectedIds, settings)}
        >
          {selectedIds.size
            ? `Rename ${selectedIds.size}`
            : "Nothing to rename"}
        </button>
      </div>
    </>
  );
}
