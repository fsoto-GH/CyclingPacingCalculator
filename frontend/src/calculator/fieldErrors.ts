/**
 * Field-level validation for the course form.
 *
 * Errors are keyed by the id of the input that shows them (e.g.
 * `seg0-split1-distance`), so the form can mark that field red. Keys with no
 * matching input (stop hours) still count toward the validation status icon.
 */
import type { CourseForm, SubSplitMode } from "../types";
import { distanceLabel } from "../utils";
import {
  isNumeric,
  isValidHttpUrl,
  isValidLocalDateTime,
  isValidStopHours,
  isValidTimeZone,
  toNumber,
} from "./validators";

export {
  isNumeric,
  isValidDayHoursEntry,
  isValidHttpUrl,
  isValidLocalDateTime,
  isValidStopHours,
  isValidTimeZone,
  toNumber,
} from "./validators";

/** Float tolerance when comparing summed distances. */
const EPS = 1e-6;

const round2 = (n: number) => parseFloat(n.toFixed(2));

/** Parse a custom sub-split list; null when any entry is blank or not a number. */
function parseCustomDistances(raw: string): number[] | null {
  const parts = raw.split(",").map((s) => s.trim());
  if (parts.length === 0 || parts.some((p) => p === "" || !isNumeric(p)))
    return null;
  return parts.map(Number);
}

/**
 * Length of every split (the distance it covers), in the order of
 * `f.segments[i].splits[j]`. In Target Distance mode split distances are
 * course markers, so a split's length is its marker minus the previous
 * split's marker — across segment boundaries too, as normalizeSplitDistances
 * does. NaN when a length can't be worked out.
 */
function splitLengths(f: CourseForm): number[][] {
  let prevTarget = 0;
  return f.segments.map((seg) =>
    seg.splits.map((split) => {
      const d = toNumber(split.distance);
      if (f.mode !== "target_distance") return d;
      const len = d - prevTarget;
      prevTarget = d;
      return len;
    }),
  );
}

interface SubSplitFields {
  mode: SubSplitMode;
  count: string;
  distance: string;
  threshold: string;
  distances: string;
}

/** Sub-split checks shared by the course defaults and split overrides. */
function checkSubSplitFields(
  e: Record<string, string>,
  prefix: string,
  ss: SubSplitFields,
): number[] | null {
  if (ss.mode === "even") {
    const ct = toNumber(ss.count);
    if (isNaN(ct) || ct < 1) e[`${prefix}-ss-count`] = "Must be ≥ 1";
    else if (!Number.isInteger(ct))
      e[`${prefix}-ss-count`] = "Must be a whole number";
  } else if (ss.mode === "fixed") {
    const sd = toNumber(ss.distance);
    if (isNaN(sd) || sd <= 0) e[`${prefix}-ss-distance`] = "Must be > 0";
    const thr = toNumber(ss.threshold);
    if (isNaN(thr) || thr <= 0) e[`${prefix}-ss-threshold`] = "Must be > 0";
  } else if (ss.mode === "custom") {
    const parts = parseCustomDistances(ss.distances);
    if (!parts) {
      e[`${prefix}-ss-distances`] = "Must be a comma-separated list of numbers";
    } else if (parts.some((p) => p <= 0)) {
      e[`${prefix}-ss-distances`] = "Each distance must be > 0";
    } else {
      return parts;
    }
  }
  return null;
}

/** Every field error in the form, keyed by input id. Empty when valid. */
export function computeFieldErrors(f: CourseForm): Record<string, string> {
  const e: Record<string, string> = {};
  const unit = distanceLabel(f.unitSystem);
  const initSpeed = toNumber(f.init_moving_speed);
  const minSpeed = toNumber(f.min_moving_speed);
  const dtr = toNumber(f.down_time_ratio);
  const splitDelta = toNumber(f.split_delta);

  if (isNaN(initSpeed) || initSpeed <= 0)
    e["course-init-speed"] = "Must be > 0";
  if (isNaN(minSpeed) || minSpeed <= 0) e["course-min-speed"] = "Must be > 0";
  if (!isNaN(initSpeed) && !isNaN(minSpeed) && initSpeed < minSpeed)
    e["course-init-speed"] = "Must be ≥ Overall Min Speed";
  if (isNaN(dtr) || dtr < 0 || dtr > 1)
    e["course-dtr"] = "Must be between 0 and 1";
  if (isNaN(splitDelta)) e["course-split-delta"] = "Must be a number";

  if (!(f.start_time ?? "").trim()) e["course-start-time"] = "Required";
  else if (!isValidLocalDateTime(f.start_time))
    e["course-start-time"] = "Invalid date";
  if (!(f.timezone ?? "").trim()) e["course-tz"] = "Required";
  else if (!isValidTimeZone(f.timezone)) e["course-tz"] = "Unknown timezone";

  // Course-level sub-split defaults, with the fallbacks serializeCourse uses.
  const courseCustom = checkSubSplitFields(e, "course", {
    mode: f.sub_split_mode ?? "hour",
    count: f.sub_split_count ?? "1",
    distance: f.sub_split_distance ?? "",
    threshold: f.last_sub_split_threshold ?? "20",
    distances: f.sub_split_distances ?? "",
  });
  const courseCustomSum = courseCustom
    ? courseCustom.reduce((a, b) => a + b, 0)
    : null;

  const segCount = parseInt(f.segmentCount, 10);
  if (isNaN(segCount) || segCount < 1)
    e["course-seg-count"] = "Must be at least 1";

  const lengths = splitLengths(f);

  f.segments.forEach((seg, i) => {
    const sp = `seg${i}`;
    const sleepVal = toNumber(seg.sleep_time);
    if (seg.sleep_time.trim() !== "" && (isNaN(sleepVal) || sleepVal < 0))
      e[`${sp}-sleep-time`] = "Must be non-negative";

    // Cross-segment distance validation in target_distance mode
    if (f.mode === "target_distance" && i > 0) {
      const prevSeg = f.segments[i - 1];
      const prevLastSplit = prevSeg.splits[prevSeg.splits.length - 1];
      const prevLastDist = toNumber(prevLastSplit?.distance);
      if (seg.nullified) {
        // Transit segment: validate the transit distance input
        const transitDist = toNumber(seg.splits[0]?.distance);
        if (
          !isNaN(prevLastDist) &&
          !isNaN(transitDist) &&
          transitDist <= prevLastDist
        )
          e[`${sp}-transit-dist`] =
            `Must be > ${prevLastDist} (previous segment's last split)`;
      } else {
        const firstDist = toNumber(seg.splits[0]?.distance);
        if (
          !isNaN(prevLastDist) &&
          !isNaN(firstDist) &&
          firstDist <= prevLastDist
        )
          e[`${sp}-split0-distance`] =
            `Must be > ${prevLastDist} (previous segment's last split)`;
      }
    }

    if (seg.nullified) {
      // serializeSegment drops every speed, down time, adjustment and
      // sub-split override on a transit segment, so only these fields matter.
      const transitSplit = seg.splits[0];
      const transitTime = toNumber(seg.fixed_elapsed_time ?? "");
      if (isNaN(transitTime) || transitTime <= 0) {
        e[`${sp}-transit-time`] = "Must be > 0";
      }

      const transitDist = toNumber(transitSplit?.distance);
      if (isNaN(transitDist) || transitDist <= 0) {
        e[`${sp}-transit-dist`] = "Must be > 0";
      }

      if (seg.splits.length !== 1) {
        e[`${sp}-transit-dist`] =
          "Transit segment must contain exactly one split";
      }

      const rs = transitSplit?.rest_stop;
      if (rs?.enabled) {
        const rp = `${sp}-transit-rs`;
        if (!rs.name.trim()) e[`${rp}-name`] = "Required";
        if (!rs.address.trim()) e[`${rp}-address`] = "Required";
        if (rs.alt.trim() && !isValidHttpUrl(rs.alt.trim())) {
          e[`${rp}-alt`] = "Must be a valid http/https URL";
        }
        if (!isValidStopHours(rs)) {
          e[`${rp}-hours`] = "Provide valid open hours";
        }
      }

      return;
    }

    if (seg.down_time_ratio.trim() !== "") {
      const sdtr = toNumber(seg.down_time_ratio);
      if (isNaN(sdtr) || sdtr < 0 || sdtr > 1)
        e[`${sp}-dtr`] = "Must be between 0 and 1";
    }
    if (seg.split_delta.trim() !== "" && !isNumeric(seg.split_delta))
      e[`${sp}-split-delta`] = "Must be a number";
    if (seg.moving_speed.trim() !== "") {
      const sms = toNumber(seg.moving_speed);
      const effectiveMin =
        seg.min_moving_speed.trim() !== ""
          ? toNumber(seg.min_moving_speed)
          : minSpeed;
      if (isNaN(sms) || sms <= 0) e[`${sp}-moving-speed`] = "Must be > 0";
      else if (!isNaN(effectiveMin) && sms < effectiveMin)
        e[`${sp}-moving-speed`] =
          `Must be ≥ ${effectiveMin} (${seg.min_moving_speed.trim() !== "" ? "segment" : "overall"} minimum)`;
    }
    if (seg.min_moving_speed.trim() !== "") {
      const segMin = toNumber(seg.min_moving_speed);
      if (isNaN(segMin) || segMin <= 0) e[`${sp}-min-speed`] = "Must be > 0";
    }

    // Effective minimum for splits in this segment
    const segMinSpeed =
      seg.min_moving_speed.trim() !== ""
        ? toNumber(seg.min_moving_speed)
        : minSpeed;

    const splitCount = parseInt(seg.splitCount, 10);
    if (isNaN(splitCount) || splitCount < 1)
      e[`${sp}-split-count`] = "Must be at least 1";

    seg.splits.forEach((split, j) => {
      const pp = `${sp}-split${j}`;
      const dist = toNumber(split.distance);
      if (isNaN(dist) || dist <= 0) e[`${pp}-distance`] = "Must be > 0";

      if (f.mode === "target_distance" && j > 0) {
        const prevDist = toNumber(seg.splits[j - 1].distance);
        if (!isNaN(dist) && !isNaN(prevDist) && dist <= prevDist)
          e[`${pp}-distance`] =
            `Must be > ${prevDist} (increasing in Target Distance mode)`;
      }

      if (split.moving_speed.trim() !== "") {
        const spd = toNumber(split.moving_speed);
        if (isNaN(spd) || spd <= 0) e[`${pp}-moving-speed`] = "Must be > 0";
        else if (!isNaN(segMinSpeed) && spd < segMinSpeed)
          e[`${pp}-moving-speed`] =
            `Must be ≥ ${segMinSpeed} (${seg.min_moving_speed.trim() !== "" ? "segment" : "overall"} minimum)`;
      }

      // The last split's down time is ignored (and its input disabled) when
      // the segment excludes end down time, so don't flag a hidden value.
      const downTimeUsed =
        j !== seg.splits.length - 1 || seg.include_end_down_time;
      if (downTimeUsed && split.down_time.trim() !== "") {
        const dt = toNumber(split.down_time);
        if (isNaN(dt) || dt < 0) e[`${pp}-down-time`] = "Must be ≥ 0";
      }
      // Negative adjustment is allowed (it takes time off).
      if (
        split.adjustment_time.trim() !== "" &&
        !isNumeric(split.adjustment_time)
      )
        e[`${pp}-adj-time`] = "Must be a number";

      // Sub-split fields: a split's own only apply when it overrides the
      // course mode; otherwise it inherits the course defaults.
      const splitLen = lengths[i][j];
      if (split.sub_split_override) {
        const custom = checkSubSplitFields(e, pp, {
          mode: split.sub_split_mode,
          count: split.sub_split_count,
          distance: split.sub_split_distance,
          threshold: split.last_sub_split_threshold,
          distances: split.sub_split_distances,
        });
        if (custom && Number.isFinite(splitLen) && splitLen > 0) {
          const sum = custom.reduce((a, b) => a + b, 0);
          if (sum > splitLen + EPS)
            e[`${pp}-ss-distances`] =
              `Total (${round2(sum)}) must not exceed the split distance (${splitLen.toFixed(2)} ${unit})`;
        }
      } else if (
        courseCustomSum != null &&
        Number.isFinite(splitLen) &&
        splitLen > 0 &&
        courseCustomSum > splitLen + EPS &&
        !e["course-ss-distances"]
      ) {
        const segName = seg.name?.trim() || `Segment ${i + 1}`;
        const splitName = split.name?.trim() || `Split ${j + 1}`;
        e["course-ss-distances"] =
          `Total (${round2(courseCustomSum)}) exceeds ${segName}, ${splitName} (${splitLen.toFixed(2)} ${unit})`;
      }

      if (split.rest_stop.enabled) {
        const rp = `${pp}-rs`;
        if (!split.rest_stop.name.trim()) e[`${rp}-name`] = "Required";
        if (!split.rest_stop.address.trim()) e[`${rp}-address`] = "Required";
        if (
          split.rest_stop.alt?.trim() &&
          !isValidHttpUrl(split.rest_stop.alt.trim())
        )
          e[`${rp}-alt`] = "Must be a valid http/https URL";
        if (!isValidStopHours(split.rest_stop))
          e[`${rp}-hours`] = "Provide valid open hours";
      }
      if (split.intermediate_stop?.enabled) {
        const ip = `${pp}-interm-rs`;
        if (!split.intermediate_stop.name.trim()) e[`${ip}-name`] = "Required";
        // The form has no distance field for this stop: its distance comes from
        // its location, so a problem with it shows on the address.
        const hasCoords =
          Number.isFinite(split.intermediate_stop.lat) &&
          Number.isFinite(split.intermediate_stop.lon);
        const iDist = toNumber(split.intermediate_stop.distance);
        if (!split.intermediate_stop.address.trim()) {
          e[`${ip}-address`] = "Required";
        } else if (!hasCoords && !split.intermediate_stop.distance.trim()) {
          e[`${ip}-address`] =
            "No map location for this address yet. Check the address, pick the stop on the map, or enter its coordinates";
        } else if (
          split.intermediate_stop.distance.trim() &&
          (!Number.isFinite(iDist) || iDist <= 0)
        ) {
          e[`${ip}-address`] =
            "This location is at the start of the split. Choose one further along";
        } else {
          let iSplitLen = dist;
          let iDistForRangeCheck = iDist;
          if (f.mode === "target_distance") {
            const prevSplit = seg.splits[j - 1];
            const prevTarget = prevSplit ? toNumber(prevSplit.distance) : 0;
            if (Number.isFinite(prevTarget) && Number.isFinite(iSplitLen)) {
              iSplitLen -= prevTarget;
            }
            if (
              Number.isFinite(prevTarget) &&
              Number.isFinite(iDistForRangeCheck)
            ) {
              iDistForRangeCheck -= prevTarget;
            }
          }
          if (
            Number.isFinite(iSplitLen) &&
            iSplitLen > 0 &&
            Number.isFinite(iDistForRangeCheck) &&
            iDistForRangeCheck > iSplitLen
          ) {
            e[`${ip}-address`] =
              `This location is past the end of the split (${iSplitLen.toFixed(2)} ${unit})`;
          }
        }
        if (
          split.intermediate_stop.alt?.trim() &&
          !isValidHttpUrl(split.intermediate_stop.alt.trim())
        )
          e[`${ip}-alt`] = "Must be a valid http/https URL";
        if (!isValidStopHours(split.intermediate_stop))
          e[`${ip}-hours`] = "Provide valid open hours";
      }
    });
  });

  return e;
}

/**
 * Internal-consistency problems the form UI doesn't show: a segment or split
 * count that disagrees with the array it describes. While someone is typing a
 * count the field can be blank or not yet a whole number, and the arrays only
 * resize for a valid count, so unparseable counts are skipped here (they are
 * already field errors). For programmatic callers such as imports or the AI
 * assistant; returns an empty list when consistent.
 */
export function checkFormConsistency(f: CourseForm): string[] {
  const problems: string[] = [];
  const segCount = parseInt(f.segmentCount, 10);
  if (!isNaN(segCount) && segCount !== f.segments.length)
    problems.push(
      `segmentCount is ${segCount} but there are ${f.segments.length} segments.`,
    );
  f.segments.forEach((seg, i) => {
    if (seg.nullified) return; // transit legs always hold one split
    const splitCount = parseInt(seg.splitCount, 10);
    if (!isNaN(splitCount) && splitCount !== seg.splits.length)
      problems.push(
        `Segment ${i + 1}: splitCount is ${splitCount} but there are ${seg.splits.length} splits.`,
      );
  });
  return problems;
}
