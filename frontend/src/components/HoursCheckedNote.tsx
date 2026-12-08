import type { RestStopForm } from "../types";
import { hoursCheckNote } from "../calculator/hoursCheck";

/** Race Sheet note when a stop's hours haven't been confirmed lately. */
export function HoursCheckedNote({
  stop,
}: {
  stop: Pick<RestStopForm, "hoursCheckedAt" | "googlePlaceId">;
}) {
  const note = hoursCheckNote(stop);
  if (!note) return null;
  return (
    <div
      className="split-results-rs-checked"
      title="Opening hours change with the seasons. Check them before the race: open the stop on the Course tab and use Check for changes, or edit the hours."
    >
      <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" /> {note}
    </div>
  );
}
