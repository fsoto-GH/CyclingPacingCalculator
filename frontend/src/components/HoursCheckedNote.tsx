import type { RestStopForm } from "../types";
import { hoursCheckNote } from "../calculator/hoursCheck";

const STALE_TIP =
  "Opening hours change with the seasons. Check them before the race: open the stop on the Course tab and use Check for changes, or edit the hours.";

/**
 * Race Sheet note on when a stop's hours were last confirmed: quiet when
 * recent, amber when old or never checked. Hover for the exact date.
 */
export function HoursCheckedNote({
  stop,
}: {
  stop: Pick<RestStopForm, "hoursCheckedAt" | "googlePlaceId">;
}) {
  const note = hoursCheckNote(stop);
  if (!note) return null;
  const on = note.checkedOn
    ? `Checked ${note.checkedOn.toLocaleDateString(undefined, {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      })}.`
    : null;
  const title = note.stale ? [on, STALE_TIP].filter(Boolean).join(" ") : on!;
  return (
    <div
      className={`split-results-rs-checked${note.stale ? "" : " split-results-rs-checked--recent"}`}
      title={title}
    >
      <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" />{" "}
      {note.text}
    </div>
  );
}
