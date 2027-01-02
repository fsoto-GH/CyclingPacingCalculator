import { describe, expect, it } from "vitest";
import type { CourseForm } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import { serializeCourse } from "../serialization";
import { CalcError, processCourse } from "../calculator/courseProcessor";
import {
  applyEditOps,
  isNumeric,
  parseProposeEditsInput,
  type EditOp,
} from "./editOps";

/** validate = processCourse, as the panel's caller wires it (plus field errors). */
function processValidate(f: CourseForm): string[] {
  try {
    processCourse(serializeCourse(f, []));
    return [];
  } catch (e) {
    if (e instanceof CalcError)
      return e.validationErrors.length ? e.validationErrors : [e.message];
    return [String(e)];
  }
}

const noValidate = () => [];

function riding(name: string, splits: { name: string; distance: string }[]) {
  const seg = makeDefaultSegment();
  seg.name = name;
  seg.splits = splits.map((s) => ({
    ...makeDefaultSplit(),
    name: s.name,
    distance: s.distance,
    down_time: "15",
    adjustment_time: "5",
  }));
  seg.splitCount = String(seg.splits.length);
  return seg;
}

/** Seg 0: 3 splits; Seg 1: transit (ferry); Seg 2: 2 splits. */
function makeForm(): CourseForm {
  const ferry = makeDefaultSegment();
  ferry.name = "Ferry";
  ferry.nullified = true;
  ferry.fixed_elapsed_time = "120";
  ferry.splits = [{ ...makeDefaultSplit(), distance: "10" }];
  return {
    name: "Test",
    unitSystem: "imperial",
    mode: "distance",
    timezone: "America/Chicago",
    sub_split_mode: "hour",
    init_moving_speed: "16",
    min_moving_speed: "12",
    down_time_ratio: "0.1",
    split_delta: "-0.2",
    start_time: "2026-07-10T06:00",
    segmentCount: "3",
    segments: [
      riding("Day 1", [
        { name: "A → B", distance: "60" },
        { name: "B → C", distance: "50" },
        { name: "C → D", distance: "40" },
      ]),
      ferry,
      riding("Day 2", [
        { name: "E → F", distance: "70" },
        { name: "F → G", distance: "30" },
      ]),
    ],
  };
}

const clearAll: EditOp = {
  op: "set_split_fields",
  where: { segment: "all", split: "all" },
  fields: { down_time: null, adjustment_time: "" },
};

describe("isNumeric", () => {
  it("accepts plain numbers only", () => {
    for (const s of ["15", "-0.2", "1.", ".5", " 3 "])
      expect(isNumeric(s)).toBe(true);
    for (const s of ["", "15 min", "1,5", "abc", "-"])
      expect(isNumeric(s)).toBe(false);
  });
});

describe("applyEditOps", () => {
  it("clears down time and adjustment on every riding split", () => {
    const form = makeForm();
    const r = applyEditOps(form, [clearAll], processValidate);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const si of [0, 2]) {
      for (const sp of r.form.segments[si].splits) {
        expect(sp.down_time).toBe("");
        expect(sp.adjustment_time).toBe("");
      }
    }
    expect(r.changes).toHaveLength(10);
    expect(r.changes[0]).toEqual({
      path: "Seg 1 (Day 1) / Split 1 (A → B)",
      field: "down_time",
      from: "15",
      to: "",
      note: "uses 10% of moving time",
    });
    // The input form is untouched.
    expect(form.segments[0].splits[0].down_time).toBe("15");

    // The calculation now uses ratio-derived down time and zero adjustment.
    const detail = processCourse(serializeCourse(r.form, []));
    const sd = detail.segment_details[0].split_details[0];
    expect(sd.down_time_hours).toBeCloseTo(sd.moving_time_hours * 0.1, 9);
    expect(sd.adjustment_time_hours).toBe(0);
  });

  it("leaves omitted fields untouched", () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: 1 },
          fields: { down_time: "20" },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sp = r.form.segments[0].splits[1];
    expect(sp.down_time).toBe("20");
    expect(sp.adjustment_time).toBe("5");
    expect(sp.moving_speed).toBe("");
    expect(r.form.segments[0].splits[0].down_time).toBe("15");
    expect(r.changes).toEqual([
      {
        path: "Seg 1 (Day 1) / Split 2 (B → C)",
        field: "down_time",
        from: "15",
        to: "20",
      },
    ]);
  });

  it('skips transit segments with "all"', () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: "all", split: "all" },
          fields: { moving_speed: "14" },
        },
        {
          op: "set_segment_fields",
          where: { segment: "all" },
          fields: { down_time_ratio: "0.2" },
        },
      ],
      processValidate,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.form.segments[1].splits[0].moving_speed).toBe("");
    expect(r.form.segments[1].down_time_ratio).toBe("");
    expect(r.form.segments[2].down_time_ratio).toBe("0.2");
    expect(r.changes.some((c) => c.path.startsWith("Seg 2"))).toBe(false);
  });

  it("rejects a transit segment named directly", () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_segment_fields",
          where: { segment: 1 },
          fields: { sleep_time: "60" },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatch(/transit/);
  });

  it("rejects out-of-range indexes and applies nothing", () => {
    const form = makeForm();
    const before = JSON.stringify(form);
    const r = applyEditOps(
      form,
      [
        clearAll,
        {
          op: "set_split_fields",
          where: { segment: 9, split: 0 },
          fields: { down_time: "20" },
        },
        {
          op: "set_split_fields",
          where: { segment: 0, split: 7 },
          fields: { down_time: "20" },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toMatch(/Segment index 9 is out of range/);
    expect(r.errors[1]).toMatch(/Split index 7 is out of range/);
    expect(JSON.stringify(form)).toBe(before);
  });

  it('rejects non-numeric values such as "15 min"', () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: 0 },
          fields: { down_time: "15 min" },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatch(/not a plain number/);
  });

  it("rejects negative down time but allows negative adjustment", () => {
    const bad = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: 0 },
          fields: { down_time: "-5" },
        },
      ],
      noValidate,
    );
    expect(bad.ok).toBe(false);
    const ok = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: 0 },
          fields: { adjustment_time: "-10" },
        },
      ],
      processValidate,
    );
    expect(ok.ok).toBe(true);
  });

  it("returns validatePayload's message for a down-time ratio of 1.5", () => {
    const r = applyEditOps(
      makeForm(),
      [{ op: "set_course_fields", fields: { down_time_ratio: "1.5" } }],
      processValidate,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toContain(
      "Invalid down_time_ratio '1.5'. Must be between 0 and 1.",
    );
  });

  it("won't clear course settings, which have no inherited value", () => {
    const r = applyEditOps(
      makeForm(),
      [{ op: "set_course_fields", fields: { init_moving_speed: "" } }],
      noValidate,
    );
    expect(r.ok).toBe(false);
  });

  it("checks the start time format", () => {
    const good = applyEditOps(
      makeForm(),
      [{ op: "set_course_fields", fields: { start_time: "2026-07-11T05:30" } }],
      processValidate,
    );
    expect(good.ok).toBe(true);
    for (const bad of ["2026-07-11 05:30", "2026-02-31T05:30", "tomorrow"]) {
      const r = applyEditOps(
        makeForm(),
        [{ op: "set_course_fields", fields: { start_time: bad } }],
        noValidate,
      );
      expect(r.ok).toBe(false);
    }
  });

  it("reports no changes when nothing would change", () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: 0 },
          fields: { down_time: "15" },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatch(/^No changes/);
  });

  it("records the net change when ops overlap", () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: "all" },
          fields: { down_time: "30" },
        },
        {
          op: "set_split_fields",
          where: { segment: 0, split: 0 },
          fields: { down_time: "15" },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.changes.map((c) => c.path)).toEqual([
      "Seg 1 (Day 1) / Split 2 (B → C)",
      "Seg 1 (Day 1) / Split 3 (C → D)",
    ]);
  });

  it("toggles segment end down time and rest stops", () => {
    const form = makeForm();
    form.segments[0].splits[0].rest_stop.name = "Casey's";
    form.segments[0].splits[0].rest_stop.address = "1 Main St";
    const r = applyEditOps(
      form,
      [
        {
          op: "set_segment_fields",
          where: { segment: 0 },
          fields: { include_end_down_time: true },
        },
        {
          op: "set_rest_stop",
          where: { segment: 0, split: 0 },
          fields: { enabled: true },
        },
      ],
      processValidate,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.form.segments[0].include_end_down_time).toBe(true);
    expect(r.form.segments[0].splits[0].rest_stop.enabled).toBe(true);
    expect(r.changes.find((c) => c.field === "rest_stop")).toMatchObject({
      from: "off",
      to: "on",
    });
  });

  it("passes validate's errors through (a stop with no name or address)", () => {
    // Riding-split stop names are a field check (computeFieldErrors), not validatePayload's.
    const validate = (f: CourseForm) =>
      f.segments.flatMap((s) =>
        s.splits
          .filter((p) => p.rest_stop.enabled && !p.rest_stop.name.trim())
          .map(() => "Name is required"),
      );
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_rest_stop",
          where: { segment: 0, split: 1 },
          fields: { enabled: true },
        },
      ],
      validate,
    );
    expect(r).toEqual({ ok: false, errors: ["Name is required"] });
  });

  it("reports unknown fields", () => {
    const r = applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: 0 },
          fields: { downtime: "5" } as unknown as { down_time: string },
        },
      ],
      noValidate,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatch(/unknown field "downtime"/);
  });
});

describe("parseProposeEditsInput", () => {
  it("accepts a well-formed input", () => {
    const r = parseProposeEditsInput({ summary: "x", ops: [clearAll] });
    expect(r.ok).toBe(true);
  });

  it("rejects malformed inputs with a message", () => {
    const cases: unknown[] = [
      null,
      { summary: "", ops: [clearAll] },
      { summary: "x", ops: [] },
      { summary: "x", ops: [{ op: "delete_split", fields: {} }] },
      {
        summary: "x",
        ops: [
          {
            op: "set_split_fields",
            where: { segment: "2", split: 0 },
            fields: {},
          },
        ],
      },
      {
        summary: "x",
        ops: [
          { op: "set_rest_stop", where: { segment: 0, split: 0 }, fields: {} },
        ],
      },
    ];
    for (const c of cases) {
      const r = parseProposeEditsInput(c);
      expect(r.ok).toBe(false);
    }
  });
});

describe("first and last", () => {
  const set = (segment: unknown, split: unknown) =>
    applyEditOps(
      makeForm(),
      [
        {
          op: "set_split_fields",
          where: { segment, split },
          fields: { down_time: "0" },
        } as EditOp,
      ],
      noValidate,
    );
  const paths = (r: ReturnType<typeof set>) =>
    r.ok ? r.changes.map((c) => c.path) : r.errors;

  it("picks the last split of every riding segment", () => {
    const got = paths(set("all", "last"));
    expect(got).toHaveLength(2);
    expect(got[0]).toMatch(/^Seg 1 .*Split 3/);
    expect(got[1]).toMatch(/^Seg 3 .*Split 2/);
  });

  it("picks the first or last riding segment, skipping transit", () => {
    const form = makeForm();
    form.segments.push(form.segments.splice(1, 1)[0]); // the ferry is now last
    const r = applyEditOps(
      form,
      [
        {
          op: "set_split_fields",
          where: { segment: "last", split: "last" },
          fields: { down_time: "0" },
        },
      ],
      noValidate,
    );
    expect(r.ok && r.changes.map((c) => c.path)).toEqual([
      expect.stringMatching(/^Seg 2 .*Split 2/),
    ]);
  });

  it("follows the plan: after a split is added, last is the new one", () => {
    const form = makeForm();
    form.segments[0].splits.push({
      ...makeDefaultSplit(),
      distance: "20",
      down_time: "15",
    });
    const r = applyEditOps(
      form,
      [
        {
          op: "set_split_fields",
          where: { segment: 0, split: "last" },
          fields: { down_time: "0" },
        },
      ],
      noValidate,
    );
    expect(r.ok && r.changes[0].path).toMatch(/Split 4/);
  });

  it("accepts them in the tool input", () => {
    const op = {
      op: "set_rest_stop",
      where: { segment: "first", split: "last" },
      fields: { enabled: true },
    };
    expect(parseProposeEditsInput({ summary: "x", ops: [op] }).ok).toBe(true);
  });
});

it("says what applies where a value was cleared", () => {
  const form = makeForm();
  form.segments[2].down_time_ratio = "0.15";
  form.segments.forEach((s) => {
    s.include_end_down_time = true;
  });
  const r = applyEditOps(
    form,
    [
      {
        op: "set_split_fields",
        where: { segment: "all", split: "first" },
        fields: { down_time: "", adjustment_time: "" },
      },
    ],
    noValidate,
  );
  expect(r.ok && r.changes.map((c) => c.note)).toEqual([
    "uses 10% of moving time",
    "0 min",
    "uses 15% of moving time",
    "0 min",
  ]);
});
