/**
 * Bulk edit operations proposed by the AI planning assistant, and the pure
 * function that applies them to a copy of the course form.
 *
 * Indexes are 0-based (the UI shows them 1-based: "Seg 1 / Split 1").
 * A field that is left out is not touched. An empty string (or null) clears a
 * field so the inherited value applies. No React, no DOM.
 */
import type { CourseForm, SegmentForm, SplitForm } from "../types";
import { isNumeric } from "../calculator/validators";

// ── Types ────────────────────────────────────────────────────────────────────

/** A 0-based index, every item, or the first or last one (transit segments skipped). */
export type Selector = number | "all" | "first" | "last";

/** New value: a string, or "" / null to clear it so the inherited value applies. */
export type FieldValue = string | null;

export interface SetSplitFieldsOp {
  op: "set_split_fields";
  where: { segment: Selector; split: Selector };
  fields: {
    down_time?: FieldValue;
    adjustment_time?: FieldValue;
    moving_speed?: FieldValue;
    notes?: FieldValue;
  };
}

export interface SetSegmentFieldsOp {
  op: "set_segment_fields";
  where: { segment: Selector };
  fields: {
    sleep_time?: FieldValue;
    down_time_ratio?: FieldValue;
    split_delta?: FieldValue;
    moving_speed?: FieldValue;
    min_moving_speed?: FieldValue;
    include_end_down_time?: boolean;
  };
}

export interface SetCourseFieldsOp {
  op: "set_course_fields";
  fields: {
    init_moving_speed?: string;
    min_moving_speed?: string;
    down_time_ratio?: string;
    split_delta?: string;
    /** Local wall-clock time in the course timezone, "YYYY-MM-DDTHH:MM". */
    start_time?: string;
  };
}

export interface SetRestStopOp {
  op: "set_rest_stop";
  where: { segment: Selector; split: Selector };
  fields: { enabled: boolean };
}

export type EditOp =
  | SetSplitFieldsOp
  | SetSegmentFieldsOp
  | SetCourseFieldsOp
  | SetRestStopOp;

/** The input of the propose_edits tool. */
export interface ProposeEditsInput {
  summary: string;
  ops: EditOp[];
}

/** One value that actually changes. `""` means "inherit". */
export interface Change {
  /** e.g. "Seg 2 (Day 2) / Split 4 (Start → Sparta)", 1-based. */
  path: string;
  field: string;
  from: string;
  to: string;
  /** For a cleared value: what applies now, e.g. "uses 10% of moving time". */
  note?: string;
}

export type ApplyResult =
  | { ok: true; form: CourseForm; changes: Change[] }
  | { ok: false; errors: string[] };

// ── Value rules ──────────────────────────────────────────────────────────────

export { isNumeric };

type Rule =
  | "minutes_nonneg" // down time, sleep: number >= 0
  | "minutes" // adjustment: any number, negative allowed
  | "speed" // number > 0
  | "number" // any number (ratios and deltas; ranges left to validate)
  | "text";

const SPLIT_RULES: Record<keyof SetSplitFieldsOp["fields"], Rule> = {
  down_time: "minutes_nonneg",
  adjustment_time: "minutes",
  moving_speed: "speed",
  notes: "text",
};

const SEGMENT_RULES: Record<
  Exclude<keyof SetSegmentFieldsOp["fields"], "include_end_down_time">,
  Rule
> = {
  sleep_time: "minutes_nonneg",
  down_time_ratio: "number",
  split_delta: "number",
  moving_speed: "speed",
  min_moving_speed: "speed",
};

const COURSE_RULES: Record<
  Exclude<keyof SetCourseFieldsOp["fields"], "start_time">,
  Rule
> = {
  init_moving_speed: "speed",
  min_moving_speed: "speed",
  down_time_ratio: "number",
  split_delta: "number",
};

const LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Checks a new value; returns the normalised string or an error message. */
function checkValue(
  rule: Rule,
  raw: FieldValue,
  label: string,
  clearable: boolean,
): { value: string } | { error: string } {
  if (raw !== null && typeof raw !== "string") {
    return {
      error: `${label}: expected a string or null, got ${JSON.stringify(raw)}.`,
    };
  }
  const v = raw === null ? "" : rule === "text" ? raw : raw.trim();
  if (v === "") {
    return clearable
      ? { value: "" }
      : { error: `${label} can't be cleared: it has no inherited value.` };
  }
  if (rule === "text") return { value: v };
  if (!isNumeric(v)) {
    return {
      error: `${label}: "${raw}" is not a plain number (e.g. "15", no units).`,
    };
  }
  const n = Number(v);
  if (rule === "minutes_nonneg" && n < 0) {
    return { error: `${label}: must be 0 or more, got ${v}.` };
  }
  if (rule === "speed" && n <= 0) {
    return { error: `${label}: must be greater than 0, got ${v}.` };
  }
  return { value: v };
}

function checkStartTime(raw: unknown): { value: string } | { error: string } {
  if (typeof raw !== "string" || !LOCAL_DATETIME_RE.test(raw.trim())) {
    return {
      error: `start_time: expected local time "YYYY-MM-DDTHH:MM", got ${JSON.stringify(raw)}.`,
    };
  }
  const v = raw.trim();
  const d = new Date(`${v}:00Z`);
  // Reject impossible dates such as 2026-02-31 (Date would roll them over).
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 16) !== v) {
    return { error: `start_time: "${v}" is not a valid date and time.` };
  }
  return { value: v };
}

// ── Paths ────────────────────────────────────────────────────────────────────

function named(prefix: string, n: number, name: string | undefined): string {
  const t = name?.trim();
  return t ? `${prefix} ${n} (${t})` : `${prefix} ${n}`;
}

function segPath(si: number, seg: SegmentForm): string {
  return named("Seg", si + 1, seg.name);
}

function splitPath(
  si: number,
  seg: SegmentForm,
  pi: number,
  split: SplitForm,
): string {
  return `${segPath(si, seg)} / ${named("Split", pi + 1, split.name)}`;
}

// ── Selection ────────────────────────────────────────────────────────────────

function isIndex(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= 0;
}

function isSelector(x: unknown): x is Selector {
  return x === "all" || x === "first" || x === "last" || isIndex(x);
}

/** Segments an op targets: "all" skips transit; naming a transit one is an error. */
function selectSegments(
  form: CourseForm,
  sel: Selector,
  errors: string[],
): number[] {
  const n = form.segments.length;
  if (sel === "all" || sel === "first" || sel === "last") {
    const riding = form.segments.flatMap((s, i) => (s.nullified ? [] : [i]));
    if (sel === "all") return riding;
    return sel === "first" ? riding.slice(0, 1) : riding.slice(-1);
  }
  if (!isIndex(sel) || sel >= n) {
    errors.push(
      `Segment index ${JSON.stringify(sel)} is out of range: the plan has ${n} segment${n === 1 ? "" : "s"} (0-based indexes 0–${n - 1}).`,
    );
    return [];
  }
  const seg = form.segments[sel];
  if (seg.nullified) {
    errors.push(
      `${segPath(sel, seg)} (index ${sel}) is a transit segment; transit segments can't be edited.`,
    );
    return [];
  }
  return [sel];
}

function selectSplits(
  form: CourseForm,
  where: { segment: Selector; split: Selector },
  errors: string[],
): [number, number][] {
  const out: [number, number][] = [];
  for (const si of selectSegments(form, where.segment, errors)) {
    const seg = form.segments[si];
    const m = seg.splits.length;
    if (where.split === "all") {
      seg.splits.forEach((_, pi) => out.push([si, pi]));
    } else if (where.split === "first" || where.split === "last") {
      if (m > 0) out.push([si, where.split === "first" ? 0 : m - 1]);
    } else if (!isIndex(where.split) || where.split >= m) {
      errors.push(
        `Split index ${JSON.stringify(where.split)} is out of range in ${segPath(si, seg)} (index ${si}): it has ${m} split${m === 1 ? "" : "s"} (0-based indexes 0–${m - 1}).`,
      );
    } else {
      out.push([si, where.split]);
    }
  }
  return out;
}

// ── Input shape check (tool input is untrusted model output) ────────────────

const OP_NAMES = new Set<EditOp["op"]>([
  "set_split_fields",
  "set_segment_fields",
  "set_course_fields",
  "set_rest_stop",
]);

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/**
 * Checks that `raw` has the shape of a propose_edits input. Value rules are
 * checked later by applyEditOps; this only guards against malformed input.
 */
export function parseProposeEditsInput(
  raw: unknown,
): { ok: true; input: ProposeEditsInput } | { ok: false; error: string } {
  if (!isPlainObject(raw))
    return { ok: false, error: "Input must be an object." };
  if (typeof raw.summary !== "string" || raw.summary.trim() === "") {
    return { ok: false, error: "`summary` must be a non-empty string." };
  }
  if (!Array.isArray(raw.ops) || raw.ops.length === 0) {
    return { ok: false, error: "`ops` must be a non-empty array." };
  }
  for (const [k, op] of raw.ops.entries()) {
    if (!isPlainObject(op) || !OP_NAMES.has(op.op as EditOp["op"])) {
      return {
        ok: false,
        error: `ops[${k}]: \`op\` must be one of ${[...OP_NAMES].join(", ")}.`,
      };
    }
    if (!isPlainObject(op.fields)) {
      return { ok: false, error: `ops[${k}]: \`fields\` must be an object.` };
    }
    if (op.op !== "set_course_fields") {
      const where = op.where;
      if (!isPlainObject(where) || !isSelector(where.segment)) {
        return {
          ok: false,
          error: `ops[${k}]: \`where.segment\` must be a 0-based integer index, "all", "first" or "last".`,
        };
      }
      if (
        (op.op === "set_split_fields" || op.op === "set_rest_stop") &&
        !isSelector(where.split)
      ) {
        return {
          ok: false,
          error: `ops[${k}]: \`where.split\` must be a 0-based integer index, "all", "first" or "last".`,
        };
      }
    }
    if (op.op === "set_rest_stop" && typeof op.fields.enabled !== "boolean") {
      return {
        ok: false,
        error: `ops[${k}]: \`fields.enabled\` must be true or false.`,
      };
    }
  }
  return { ok: true, input: raw as unknown as ProposeEditsInput };
}

// ── Apply ────────────────────────────────────────────────────────────────────

/** Records net changes per path+field, so later ops override earlier ones. */
class ChangeLog {
  private map = new Map<string, Change>();
  record(path: string, field: string, from: string, to: string): void {
    const key = `${path}\u0000${field}`;
    const prev = this.map.get(key);
    if (prev) prev.to = to;
    else this.map.set(key, { path, field, from, to });
  }
  list(): Change[] {
    return [...this.map.values()].filter((c) => c.from !== c.to);
  }
}

const onOff = (b: boolean) => (b ? "on" : "off");

/** Says what applies where a value was cleared, from the edited form. */
function addClearedNotes(form: CourseForm, changes: Change[]): void {
  const notes = new Map<string, string>();
  const ratio = (r: string) =>
    r.trim() ? `${Math.round(Number(r) * 1000) / 10}%` : "the down-time ratio";
  form.segments.forEach((seg, si) => {
    const path = segPath(si, seg);
    notes.set(`${path}\u0000sleep_time`, "no sleep");
    notes.set(
      `${path}\u0000down_time_ratio`,
      `uses the course's ${ratio(form.down_time_ratio)}`,
    );
    notes.set(
      `${path}\u0000split_delta`,
      `uses the course's ${form.split_delta || "0"}`,
    );
    notes.set(`${path}\u0000moving_speed`, "follows the course pace");
    notes.set(
      `${path}\u0000min_moving_speed`,
      `uses the course's ${form.min_moving_speed}`,
    );
    seg.splits.forEach((split, pi) => {
      const at = splitPath(si, seg, pi, split);
      const noEndDown =
        pi === seg.splits.length - 1 && !seg.include_end_down_time;
      notes.set(
        `${at}\u0000down_time`,
        noEndDown
          ? "no down time at the segment's end"
          : `uses ${ratio(seg.down_time_ratio || form.down_time_ratio)} of moving time`,
      );
      notes.set(`${at}\u0000adjustment_time`, "0 min");
      notes.set(`${at}\u0000moving_speed`, "uses the calculated pace");
    });
  });
  for (const c of changes) {
    if (c.to !== "") continue;
    const note = notes.get(`${c.path}\u0000${c.field}`);
    if (note) c.note = note;
  }
}

/** Unknown keys in `fields`: reported so the model notices a typo. */
function unknownFields(
  fields: Record<string, unknown>,
  allowed: readonly string[],
  k: number,
  errors: string[],
): void {
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) {
      errors.push(
        `ops[${k}]: unknown field "${key}" (allowed: ${allowed.join(", ")}).`,
      );
    }
  }
}

/**
 * Applies `ops` to a copy of `form`. Nothing is applied if any op is invalid
 * or the result fails `validate` (which returns [] when the form is fine).
 */
export function applyEditOps(
  form: CourseForm,
  ops: EditOp[],
  validate: (f: CourseForm) => string[],
): ApplyResult {
  const next = structuredClone(form);
  const errors: string[] = [];
  const log = new ChangeLog();

  ops.forEach((op, k) => {
    const fields = (op.fields ?? {}) as Record<string, unknown>;
    switch (op.op) {
      case "set_split_fields": {
        const keys = Object.keys(SPLIT_RULES) as (keyof typeof SPLIT_RULES)[];
        unknownFields(fields, keys, k, errors);
        for (const [si, pi] of selectSplits(next, op.where, errors)) {
          const seg = next.segments[si];
          const split = seg.splits[pi];
          for (const key of keys) {
            if (!(key in fields) || fields[key] === undefined) continue;
            const r = checkValue(
              SPLIT_RULES[key],
              fields[key] as FieldValue,
              key,
              true,
            );
            if ("error" in r) {
              errors.push(
                `ops[${k}] ${splitPath(si, seg, pi, split)}: ${r.error}`,
              );
              continue;
            }
            const from = split[key] ?? "";
            log.record(splitPath(si, seg, pi, split), key, from, r.value);
            split[key] = r.value;
          }
        }
        break;
      }
      case "set_segment_fields": {
        const keys = Object.keys(
          SEGMENT_RULES,
        ) as (keyof typeof SEGMENT_RULES)[];
        unknownFields(fields, [...keys, "include_end_down_time"], k, errors);
        for (const si of selectSegments(next, op.where?.segment, errors)) {
          const seg = next.segments[si];
          const path = segPath(si, seg);
          for (const key of keys) {
            if (!(key in fields) || fields[key] === undefined) continue;
            const r = checkValue(
              SEGMENT_RULES[key],
              fields[key] as FieldValue,
              key,
              true,
            );
            if ("error" in r) {
              errors.push(`ops[${k}] ${path}: ${r.error}`);
              continue;
            }
            log.record(path, key, seg[key] ?? "", r.value);
            seg[key] = r.value;
          }
          const ied = fields.include_end_down_time;
          if (ied !== undefined) {
            if (typeof ied !== "boolean") {
              errors.push(
                `ops[${k}] ${path}: include_end_down_time must be true or false.`,
              );
            } else {
              log.record(
                path,
                "include_end_down_time",
                onOff(seg.include_end_down_time),
                onOff(ied),
              );
              seg.include_end_down_time = ied;
            }
          }
        }
        break;
      }
      case "set_course_fields": {
        const keys = Object.keys(COURSE_RULES) as (keyof typeof COURSE_RULES)[];
        unknownFields(fields, [...keys, "start_time"], k, errors);
        for (const key of keys) {
          if (!(key in fields) || fields[key] === undefined) continue;
          const r = checkValue(
            COURSE_RULES[key],
            fields[key] as FieldValue,
            key,
            false,
          );
          if ("error" in r) {
            errors.push(`ops[${k}] Course: ${r.error}`);
            continue;
          }
          log.record("Course", key, next[key] ?? "", r.value);
          next[key] = r.value;
        }
        if (fields.start_time !== undefined) {
          const r = checkStartTime(fields.start_time);
          if ("error" in r) errors.push(`ops[${k}] Course: ${r.error}`);
          else {
            log.record("Course", "start_time", next.start_time ?? "", r.value);
            next.start_time = r.value;
          }
        }
        break;
      }
      case "set_rest_stop": {
        unknownFields(fields, ["enabled"], k, errors);
        const enabled = fields.enabled;
        if (typeof enabled !== "boolean") {
          errors.push(`ops[${k}]: fields.enabled must be true or false.`);
          break;
        }
        for (const [si, pi] of selectSplits(next, op.where, errors)) {
          const seg = next.segments[si];
          const split = seg.splits[pi];
          log.record(
            splitPath(si, seg, pi, split),
            "rest_stop",
            onOff(split.rest_stop.enabled),
            onOff(enabled),
          );
          split.rest_stop.enabled = enabled;
        }
        break;
      }
      default:
        errors.push(
          `ops[${k}]: unknown op ${JSON.stringify((op as { op?: unknown }).op)}.`,
        );
    }
  });

  if (errors.length > 0) return { ok: false, errors };

  const changes = log.list();
  addClearedNotes(next, changes);
  if (changes.length === 0) {
    return {
      ok: false,
      errors: [
        'No changes: every targeted value already has the requested value (or the selection matched nothing; "all" skips transit segments).',
      ],
    };
  }

  const invalid = validate(next);
  if (invalid.length > 0) return { ok: false, errors: invalid };

  return { ok: true, form: next, changes };
}
