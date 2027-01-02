/**
 * The assistant's model and effort choices: the list shown in Settings, and
 * the chip under the chat box that opens the same list for one chat.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  EFFORTS,
  MODEL_KEYS,
  MODELS,
  type Effort,
  type ModelKey,
} from "../ai/models";

export interface ModelChoice {
  model: ModelKey;
  effort: Effort;
}

interface PickerProps extends ModelChoice {
  onChange: (next: ModelChoice) => void;
}

export function ModelPicker({ model, effort, onChange }: PickerProps) {
  const id = useId();
  return (
    <>
      <fieldset className="assistant-choices">
        <legend>Model</legend>
        {MODEL_KEYS.map((k) => (
          <label key={k} className="assistant-choice">
            <input
              type="radio"
              name={`${id}-model`}
              checked={model === k}
              onChange={() => onChange({ model: k, effort })}
            />
            <span>
              <strong>{MODELS[k].name}</strong>
              <span className="assistant-choice-tier">{MODELS[k].tier}</span>
              <span className="assistant-choice-blurb">{MODELS[k].blurb}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="assistant-choices">
        <legend>Effort</legend>
        {EFFORTS.map((e) => (
          <label key={e.key} className="assistant-choice">
            <input
              type="radio"
              name={`${id}-effort`}
              checked={effort === e.key}
              onChange={() => onChange({ model, effort: e.key })}
            />
            <span>
              <strong>{e.name}</strong>
              <span className="assistant-choice-blurb">{e.blurb}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </>
  );
}

export function ModelChip({
  model,
  effort,
  onChange,
  disabled,
  started,
}: PickerProps & {
  disabled: boolean;
  /** The chat has messages, so a new model re-reads them at full price. */
  started: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const effortName = EFFORTS.find((e) => e.key === effort)!.name;
  return (
    <div
      className="assistant-chip-wrap"
      ref={rootRef}
      onKeyDown={(e) => {
        // Esc closes the menu, not the panel.
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }}
    >
      <button
        type="button"
        ref={buttonRef}
        className="legend-guide-btn assistant-chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        title="Model and effort for this chat"
        onClick={() => setOpen((o) => !o)}
      >
        {MODELS[model].name} · {effortName}{" "}
        <i
          className={`fa-solid ${open ? "fa-chevron-down" : "fa-chevron-up"}`}
          aria-hidden="true"
        />
      </button>
      {open && !disabled && (
        <div
          className="assistant-chip-menu"
          role="dialog"
          aria-label="Model and effort for this chat"
        >
          <ModelPicker model={model} effort={effort} onChange={onChange} />
          <p className="assistant-choice-note">
            For this chat only; Settings sets what new chats start with.
            {started &&
              " Changing the model re-sends this chat once at full price."}
          </p>
        </div>
      )}
    </div>
  );
}
