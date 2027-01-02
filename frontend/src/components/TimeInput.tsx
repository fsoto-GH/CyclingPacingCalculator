import { minutesToHms } from "../utils";
import { FieldError } from "./FieldError";
import NumberInput from "./NumberInput";
import { FieldLabel } from "./HelpLink";

interface TimeInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (val: string) => void;
  optional?: boolean;
  allowNegative?: boolean;
  disabled?: boolean;
  disabledTitle?: string;
  /** Guide section for a help link beside the label. */
  help?: string;
}

export default function TimeInput({
  id,
  label,
  value,
  onChange,
  allowNegative,
  disabled,
  disabledTitle,
  help,
}: TimeInputProps) {
  const hms = minutesToHms(value);
  return (
    <div className="field">
      {help ? (
        <FieldLabel
          htmlFor={id}
          help={help}
          title={disabled ? disabledTitle : undefined}
        >
          {label} (min)
        </FieldLabel>
      ) : (
        <label htmlFor={id} title={disabled ? disabledTitle : undefined}>
          {label} (min)
        </label>
      )}
      <NumberInput
        id={id}
        step="any"
        {...(allowNegative ? {} : { min: "0" })}
        value={disabled ? "" : value}
        onChange={(v) => onChange(v)}
        placeholder={disabled ? "N/A" : "0"}
        disabled={disabled}
        title={disabled ? disabledTitle : undefined}
      />
      <FieldError fieldId={id} />
      {hms && !disabled && <span className="time-aside">{hms}</span>}
    </div>
  );
}
