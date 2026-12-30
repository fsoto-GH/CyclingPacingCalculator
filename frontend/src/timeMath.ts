import type { DayHoursEntry, SegmentForm, SplitGpxProfile } from "./types";

const WEEKDAY_INDEX: Record<string, number> = {
  Monday: 0,
  Tuesday: 1,
  Wednesday: 2,
  Thursday: 3,
  Friday: 4,
  Saturday: 5,
  Sunday: 6,
};

/** "13:30" → "1:30 PM". "24:00" (closing at the end of the day) is midnight: "12:00 AM". */
export function formatTime24To12h(time24: string): string {
  const [hStr, mStr] = time24.split(":");
  const h24 = parseInt(hStr, 10) % 24;
  const ampm = h24 >= 12 ? "PM" : "AM";
  return `${h24 % 12 || 12}:${mStr} ${ampm}`;
}

export function dayNameInTimezone(iso: string, tz: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: tz,
    weekday: "long",
  });
}

export function dayIndexInTimezone(iso: string, tz: string): number {
  return WEEKDAY_INDEX[dayNameInTimezone(iso, tz)] ?? 0;
}

export function hoursLabelForEntry(entry: DayHoursEntry): string {
  if (entry.mode === "24h") return "24 hours";
  if (entry.mode === "closed") return "Closed";
  return `${formatTime24To12h(entry.opens)} – ${formatTime24To12h(entry.closes)}`;
}

export function formatIsoInTzShort(iso: string, tz: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
    timeZoneName: "short",
  });
}

export function timezoneAbbreviationAt(iso: string, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    timeZoneName: "short",
  }).formatToParts(new Date(iso));
  return parts.find((p) => p.type === "timeZoneName")?.value ?? tz;
}

export function formatArrivalTimeWithTz(
  arrivalIso: string,
  tz: string,
): string {
  const arrival = new Date(arrivalIso);
  const time = arrival.toLocaleTimeString("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${time} ${timezoneAbbreviationAt(arrivalIso, tz)}`;
}

export function formatRawHours(hours: number): string {
  return `${hours.toFixed(1)}h`;
}

export function formatRawRatio(numerator: number, denominator: number): string {
  return `${formatRawHours(numerator)} / ${formatRawHours(denominator)}`;
}

export function formatRawDualRatio(
  numerator: number,
  activeDenominator: number,
  elapsedDenominator: number,
): string {
  return `${formatRawRatio(numerator, activeDenominator)} (${formatRawRatio(numerator, elapsedDenominator)})`;
}

export function formatRatioPercent(
  numerator: number,
  denominator: number,
): string {
  return denominator > 0
    ? `${((numerator / denominator) * 100).toFixed(1)}%`
    : "-";
}

export interface TimezoneSequenceItem {
  tz: string;
  abbr: string;
}

/**
 * Build ordered, adjacent-deduplicated TZ abbreviation shifts for a segment,
 * using each split's configured/effective timezone at that split end time.
 */
export function getSegmentTimezoneAbbreviationShifts(
  formSeg: SegmentForm,
  courseTz: string,
  splitEndTimes: string[],
): string[] {
  const result: string[] = [];
  let prev: string | null = null;

  formSeg.splits.forEach((split, i) => {
    const tz =
      split.differentTimezone && split.timezone ? split.timezone : courseTz;
    const endIso = splitEndTimes[i];
    if (!endIso) return;
    const abbr = timezoneAbbreviationAt(endIso, tz);
    if (abbr !== prev) {
      result.push(abbr);
      prev = abbr;
    }
  });

  return result;
}

/**
 * Build the display sequence of timezone badges for a segment header.
 * Mirrors SplitForm auto-detection logic and drops a leading course-TZ entry.
 */
export function buildSegmentTimezoneSequence(
  splits: SegmentForm["splits"],
  courseTz: string,
  gpxProfiles?: (SplitGpxProfile | null)[] | null,
  referenceIso = new Date().toISOString(),
): TimezoneSequenceItem[] {
  const courseTzAbbr = timezoneAbbreviationAt(referenceIso, courseTz);

  const result: TimezoneSequenceItem[] = [];
  let prevAbbr: string | null = null;

  splits.forEach((split, j) => {
    let tz: string;
    if (split.tzManuallySet) {
      tz =
        split.differentTimezone && split.timezone ? split.timezone : courseTz;
    } else {
      const detectedTz = gpxProfiles?.[j]?.endTimezone ?? null;
      tz = detectedTz && detectedTz !== courseTz ? detectedTz : courseTz;
    }

    const abbr = timezoneAbbreviationAt(referenceIso, tz);
    if (abbr !== prevAbbr) {
      result.push({ tz, abbr });
      prevAbbr = abbr;
    }
  });

  if (result.length > 0 && result[0].abbr === courseTzAbbr) {
    return result.slice(1);
  }

  return result;
}
