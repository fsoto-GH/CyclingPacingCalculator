import { useEffect, useMemo, useRef, useState } from "react";
import type { NutritionSettings } from "../nutritionSettings";
import {
  cToF,
  fitSweatModel,
  fToC,
  KG_PER_LB,
  ML_PER_FLOZ,
  nextSweatTestId,
  planSweat,
  sortSweatTests,
  SWEAT_EFFORTS,
  sweatRateLph,
  sweatTestProblem,
  todayIso,
  type SweatEffort,
  type SweatTest,
} from "../sweatLog";
import SweatChart from "./SweatChart";
import { TitleWithHelp } from "./HelpLink";

interface SweatLogModalProps {
  open: boolean;
  onClose: () => void;
  imperial: boolean;
  tests: SweatTest[];
  /** Fit settings as they stand in the Settings dialog (saved or not). */
  settings: NutritionSettings;
  onChange: (tests: SweatTest[]) => Promise<void>;
}

type Draft = Record<
  | "date"
  | "durationMin"
  | "temp"
  | "humidityPct"
  | "avgPowerW"
  | "effort"
  | "weightBefore"
  | "weightAfter"
  | "fluidIn"
  | "urine"
  | "sweatSodiumMgL"
  | "notes",
  string
>;

const round = (value: number, places: number) =>
  String(Math.round(value * 10 ** places) / 10 ** places);

function emptyDraft(): Draft {
  return {
    date: todayIso(),
    durationMin: "",
    temp: "",
    humidityPct: "",
    avgPowerW: "",
    effort: "",
    weightBefore: "",
    weightAfter: "",
    fluidIn: "",
    urine: "",
    sweatSodiumMgL: "",
    notes: "",
  };
}

function draftFromTest(test: SweatTest, imperial: boolean): Draft {
  const opt = (
    value: number | null | undefined,
    show: (n: number) => string,
  ) => (value == null ? "" : show(value));
  return {
    date: test.date,
    durationMin: String(test.durationMin),
    temp: round(imperial ? cToF(test.tempC) : test.tempC, 1),
    humidityPct: opt(test.humidityPct, String),
    avgPowerW: opt(test.avgPowerW, String),
    effort: test.effort ?? "",
    weightBefore: round(
      imperial ? test.weightBeforeKg / KG_PER_LB : test.weightBeforeKg,
      2,
    ),
    weightAfter: round(
      imperial ? test.weightAfterKg / KG_PER_LB : test.weightAfterKg,
      2,
    ),
    fluidIn: round(
      imperial ? test.fluidInMl / ML_PER_FLOZ : test.fluidInMl,
      imperial ? 1 : 0,
    ),
    urine: opt(test.urineMl, (ml) =>
      round(imperial ? ml / ML_PER_FLOZ : ml, imperial ? 1 : 0),
    ),
    sweatSodiumMgL: opt(test.sweatSodiumMgL, String),
    notes: test.notes ?? "",
  };
}

function testFromDraft(
  draft: Draft,
  imperial: boolean,
  id: string,
  excluded: boolean,
): SweatTest {
  const num = (text: string) => (text.trim() === "" ? NaN : Number(text));
  const opt = (text: string, convert = (n: number) => n) =>
    text.trim() === "" ? null : convert(Number(text));
  return {
    id,
    date: draft.date,
    durationMin: num(draft.durationMin),
    tempC: imperial ? fToC(num(draft.temp)) : num(draft.temp),
    humidityPct: opt(draft.humidityPct),
    avgPowerW: opt(draft.avgPowerW),
    effort: (draft.effort || null) as SweatEffort | null,
    weightBeforeKg: num(draft.weightBefore) * (imperial ? KG_PER_LB : 1),
    weightAfterKg: num(draft.weightAfter) * (imperial ? KG_PER_LB : 1),
    fluidInMl: num(draft.fluidIn) * (imperial ? ML_PER_FLOZ : 1),
    urineMl: opt(draft.urine, (n) => n * (imperial ? ML_PER_FLOZ : 1)),
    sweatSodiumMgL: opt(draft.sweatSodiumMgL),
    notes: draft.notes.trim() || undefined,
    excluded,
  };
}

const EFFORT_LABELS: Record<SweatEffort, string> = {
  easy: "Easy",
  steady: "Steady",
  hard: "Hard",
  race: "Race",
};

export default function SweatLogModal({
  open,
  onClose,
  imperial,
  tests,
  settings,
  onChange,
}: SweatLogModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const today = todayIso();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    if (!open) {
      setEditing(null);
      setError(null);
      setConfirmDelete(null);
    }
  }, [open]);

  const sorted = useMemo(() => sortSweatTests(tests), [tests]);
  const model = useMemo(
    () =>
      fitSweatModel(tests, {
        today,
        halfLifeDays: settings.sweatLogHalfLifeDays,
        slopeOverride: settings.sweatHeatSlopeLphPerC,
      }),
    [
      tests,
      today,
      settings.sweatLogHalfLifeDays,
      settings.sweatHeatSlopeLphPerC,
    ],
  );
  const plan = planSweat(settings, tests, today);

  const tempUnit = imperial ? "°F" : "°C";
  const weightUnit = imperial ? "lb" : "kg";
  const fluidUnit = imperial ? "fl oz" : "ml";
  const showTemp = (c: number) => Math.round(imperial ? cToF(c) : c);
  const showRate = (lph: number) =>
    imperial
      ? `${((lph * 1000) / ML_PER_FLOZ).toFixed(0)} fl oz/h · ${lph.toFixed(2)} L/h`
      : `${lph.toFixed(2)} L/h`;

  const preview = editing
    ? testFromDraft(draft, imperial, "preview", false)
    : null;
  const previewRate = preview ? sweatRateLph(preview) : null;

  async function persist(next: SweatTest[]) {
    try {
      await onChange(next);
      setError(null);
      return true;
    } catch {
      setError(
        "Saved on this device, but could not sync to your account. It will sync the next time the app loads while you are signed in.",
      );
      return true;
    }
  }

  async function saveDraft() {
    const existing = tests.find((test) => test.id === editing);
    const test = testFromDraft(
      draft,
      imperial,
      existing?.id ?? nextSweatTestId(tests),
      existing?.excluded ?? false,
    );
    const problem = sweatTestProblem(test);
    if (problem) {
      setError(problem);
      return;
    }
    const next = existing
      ? tests.map((item) => (item.id === existing.id ? test : item))
      : [...tests, test];
    if (await persist(next)) setEditing(null);
  }

  function startEdit(test: SweatTest | null) {
    setError(null);
    setConfirmDelete(null);
    setEditing(test ? test.id : "new");
    setDraft(test ? draftFromTest(test, imperial) : emptyDraft());
  }

  const field = (
    key: keyof Draft,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <div className="field" key={key}>
      <label htmlFor={`sweat-${key}`}>{label}</label>
      <input
        id={`sweat-${key}`}
        type="number"
        value={draft[key]}
        onChange={(e) =>
          setDraft((prev) => ({ ...prev, [key]: e.target.value }))
        }
        {...props}
      />
    </div>
  );

  let summary: string;
  if (!model) summary = "Log a sweat test to see your sweat rate here.";
  else if (plan.rateSource === "settings")
    summary = `New plans use the ${plan.rateLph} L/h typed in Settings, not this log. Clear it there to use the log.`;
  else {
    const at = plan.atTempC ?? model.refTempC;
    const how = model.fitted
      ? "from the line through your tests"
      : settings.sweatHeatSlopeLphPerC != null
        ? "using the heat sensitivity you set"
        : model.testCount === 1
          ? "from your one test"
          : "from your tests' average";
    summary = `New plans use ${showRate(plan.rateLph ?? 0)} at ${showTemp(at)} ${tempUnit}, ${how}.`;
    if (plan.outsideRange && model.fitted)
      summary += ` That's outside the ${showTemp(model.minTempC)}–${showTemp(model.maxTempC)} ${tempUnit} you've tested, so the line is held at its nearest end.`;
  }

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal sweat-log-modal"
      // Opened from inside Settings: keep its close from closing Settings too.
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onCancel={(e) => e.stopPropagation()}
      aria-labelledby="sweat-log-title"
    >
      <div className="legend-header">
        <TitleWithHelp help="sweat-log">
          <h2 id="sweat-log-title">Sweat log</h2>
        </TitleWithHelp>
        <button className="legend-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="legend-body sweat-log-body">
        <p className="user-settings-hint">
          Weigh yourself before and after a ride of an hour or more, and note
          what you drank. Each test gives a sweat rate; tests on hotter and
          cooler days show how heat changes it.
        </p>
        <p className="sweat-log-summary" aria-live="polite">
          {summary}
        </p>
        {model?.warnings.map((warning) => (
          <p className="sweat-log-warning" key={warning}>
            {warning}
          </p>
        ))}

        <SweatChart
          tests={tests}
          model={model}
          planTempC={plan.rateSource === "log" ? plan.atTempC : null}
          imperial={imperial}
          today={today}
          halfLifeDays={settings.sweatLogHalfLifeDays}
        />

        {sorted.length > 0 && (
          <div className="sweat-log-table-wrap">
            <table className="sweat-log-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Temp</th>
                  <th className="sweat-col-time">Time</th>
                  <th>Sweat rate</th>
                  <th>Sodium</th>
                  <th>In line</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((test) => {
                  const rate = sweatRateLph(test);
                  return (
                    <tr
                      key={test.id}
                      className={
                        test.excluded ? "sweat-log-row--out" : undefined
                      }
                    >
                      <td>{test.date}</td>
                      <td>
                        {showTemp(test.tempC)} {tempUnit}
                      </td>
                      <td className="sweat-col-time">
                        {Math.floor(test.durationMin / 60)}:
                        {String(Math.round(test.durationMin % 60)).padStart(
                          2,
                          "0",
                        )}
                      </td>
                      <td>{rate == null ? "—" : `${rate.toFixed(2)} L/h`}</td>
                      <td>
                        {test.sweatSodiumMgL == null
                          ? "—"
                          : `${test.sweatSodiumMgL} mg/L`}
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Use the ${test.date} test in the line`}
                          checked={!test.excluded}
                          onChange={(e) =>
                            void persist(
                              tests.map((item) =>
                                item.id === test.id
                                  ? { ...item, excluded: !e.target.checked }
                                  : item,
                              ),
                            )
                          }
                        />
                      </td>
                      <td className="sweat-log-actions">
                        {confirmDelete === test.id ? (
                          <>
                            <button
                              type="button"
                              className="sweat-text-btn sweat-text-btn--danger"
                              onClick={() => {
                                setConfirmDelete(null);
                                void persist(
                                  tests.filter((item) => item.id !== test.id),
                                );
                              }}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="sweat-text-btn"
                              onClick={() => setConfirmDelete(null)}
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="sweat-text-btn"
                              onClick={() => startEdit(test)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="sweat-text-btn"
                              onClick={() => setConfirmDelete(test.id)}
                              aria-label={`Delete the ${test.date} test`}
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {editing ? (
          <section
            className="sweat-log-form"
            aria-label={
              editing === "new" ? "New sweat test" : "Edit sweat test"
            }
          >
            <h3 className="nutrition-settings-heading">
              {editing === "new" ? "New test" : "Edit test"}
            </h3>
            <div className="fields-grid fields-grid--2col">
              <div className="field">
                <label htmlFor="sweat-date">Date</label>
                <input
                  id="sweat-date"
                  type="date"
                  value={draft.date}
                  max={today}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, date: e.target.value }))
                  }
                />
              </div>
              {field("durationMin", "Duration (min)", { min: 20, step: 1 })}
              {field("temp", `Average temperature (${tempUnit})`, {
                step: 0.5,
              })}
              {field("humidityPct", "Humidity (%), optional", {
                min: 0,
                max: 100,
                step: 1,
              })}
              {field("weightBefore", `Weight before (${weightUnit})`, {
                min: 0,
                step: 0.05,
              })}
              {field("weightAfter", `Weight after (${weightUnit})`, {
                min: 0,
                step: 0.05,
              })}
              {field("fluidIn", `Fluid drunk (${fluidUnit})`, {
                min: 0,
                step: imperial ? 1 : 10,
              })}
              {field("urine", `Urine (${fluidUnit}), optional`, {
                min: 0,
                step: imperial ? 1 : 10,
              })}
              {field("avgPowerW", "Average power (W), optional", {
                min: 0,
                step: 1,
              })}
              <div className="field">
                <label htmlFor="sweat-effort">Effort, optional</label>
                <select
                  id="sweat-effort"
                  value={draft.effort}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, effort: e.target.value }))
                  }
                >
                  <option value="">Not set</option>
                  {SWEAT_EFFORTS.map((effort) => (
                    <option key={effort} value={effort}>
                      {EFFORT_LABELS[effort]}
                    </option>
                  ))}
                </select>
              </div>
              {field("sweatSodiumMgL", "Sweat sodium (mg/L), optional", {
                min: 0,
                step: 10,
              })}
              <div className="field">
                <label htmlFor="sweat-notes">Notes, optional</label>
                <input
                  id="sweat-notes"
                  type="text"
                  maxLength={500}
                  value={draft.notes}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, notes: e.target.value }))
                  }
                />
              </div>
            </div>
            <p className="sweat-log-preview" aria-live="polite">
              {previewRate == null
                ? "Sweat rate appears here once the numbers add up."
                : `Sweat rate: ${showRate(previewRate)}`}
            </p>
            <div className="sweat-log-form-actions">
              <button
                type="button"
                className="action-btn"
                onClick={() => {
                  setEditing(null);
                  setError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="action-btn action-btn-export"
                onClick={() => void saveDraft()}
              >
                {editing === "new" ? "Add test" : "Save test"}
              </button>
            </div>
          </section>
        ) : (
          <button
            type="button"
            className="action-btn sweat-log-add"
            onClick={() => startEdit(null)}
          >
            + Add a sweat test
          </button>
        )}
        {error && (
          <p className="fnm-validation-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </dialog>
  );
}
