import {
  STOP_CATEGORIES,
  STOP_GROUPS,
  type StopCategory,
} from "../calculator/stopCategories";

interface StopTypeChecksProps {
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  disabled?: boolean;
  /** Shows the note that Google files fast food and cafés under Restaurant. */
  googlePlaces?: boolean;
}

/**
 * The stop-type checkboxes, grouped (Food & drink, Water & rest, Bike,
 * Overnight), each group with its own select-all toggle.
 */
export function StopTypeChecks({
  selected,
  onChange,
  disabled = false,
  googlePlaces = false,
}: StopTypeChecksProps) {
  function toggle(keys: readonly string[], on: boolean) {
    const next = new Set(selected);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    onChange(next);
  }

  return (
    <div className="stop-type-groups">
      {STOP_GROUPS.map((group) => {
        const items: StopCategory[] = STOP_CATEGORIES.filter(
          (c) => c.group === group.key,
        );
        const keys = items.map((c) => c.key);
        const allOn = keys.every((k) => selected.has(k));
        return (
          <fieldset
            key={group.key}
            className="stop-type-group"
            disabled={disabled}
          >
            <legend className="stop-type-group-legend">
              <span>{group.label}</span>
              <button
                type="button"
                className="stop-type-group-toggle"
                onClick={() => toggle(keys, !allOn)}
                aria-label={`${allOn ? "Clear" : "Select all"} ${group.label}`}
              >
                {allOn ? "Clear" : "All"}
              </button>
            </legend>
            <div className="fnm-checks">
              {items.map((c) => (
                <label
                  key={c.key}
                  className={`fnm-check-label${disabled ? " fnm-check-label--disabled" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(c.key)}
                    onChange={(e) => toggle([c.key], e.target.checked)}
                  />
                  <span className="fnm-check-icon">
                    <i className={`fa-solid ${c.faIcon}`} aria-hidden="true" />
                  </span>
                  <span className="fnm-check-text">{c.label}</span>
                </label>
              ))}
            </div>
            {group.key === "food" && googlePlaces && (
              <p className="stop-type-note">
                On Google, Restaurant also finds fast food and cafés.
              </p>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
