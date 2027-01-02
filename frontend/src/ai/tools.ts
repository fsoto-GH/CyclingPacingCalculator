/**
 * Tool definitions for the planning assistant. Kept as one constant array so
 * the bytes are identical on every request (tools sit in the cached prefix).
 *
 * Strict mode (`strict: true`) is on for every tool. Its grammar limits,
 * summed over every strict tool in a request (Claude 5.5 and earlier):
 * at most 24 optional properties and 16 properties using a union (`anyOf` or
 * a type array such as ["string","null"]).
 * - Fields are optional (left out = unchanged): 4 + 6 + 5 = 15 optional.
 * - Clearing uses "" rather than null, so value fields need no union type.
 *   Making each field nullable would add 15 unions and break the limit.
 *   (applyEditOps still accepts null as "clear", for robustness.)
 * - Unions: the ops item anyOf (1) and the int-or-name selectors (5) = 6.
 * applyEditOps re-validates everything anyway: strict guarantees shape only.
 */
import type Anthropic from "@anthropic-ai/sdk";

type Tool = Anthropic.Beta.BetaTool;
type Schema = Record<string, unknown>;

const selector = (what: string): Schema => ({
  description:
    what === "segment"
      ? '0-based segment index, "all", "first" or "last" (all, first and last skip transit segments).'
      : '0-based split index, "all", or "first" / "last" split of each selected segment.',
  anyOf: [
    { type: "integer" },
    { type: "string", enum: ["all", "first", "last"] },
  ],
});

const value = (description: string): Schema => ({
  type: "string",
  description,
});

const CLEAR = 'Use "" to clear it so the inherited value applies.';

const SET_SPLIT_FIELDS: Schema = {
  type: "object",
  description: "Set fields on one or more riding splits.",
  additionalProperties: false,
  required: ["op", "where", "fields"],
  properties: {
    op: { type: "string", enum: ["set_split_fields"] },
    where: {
      type: "object",
      additionalProperties: false,
      required: ["segment", "split"],
      properties: { segment: selector("segment"), split: selector("split") },
    },
    fields: {
      type: "object",
      description: "Only the fields to change; leave the rest out.",
      additionalProperties: false,
      properties: {
        down_time: value(
          `Down time at the split end, minutes (>= 0). ${CLEAR}`,
        ),
        adjustment_time: value(
          `Adjustment, minutes (negative allowed). "" clears it to 0 (no inherited value).`,
        ),
        moving_speed: value(
          `Moving speed override in the rider's units. ${CLEAR}`,
        ),
        notes: value('Rider notes text. "" clears them.'),
      },
    },
  },
};

const SET_SEGMENT_FIELDS: Schema = {
  type: "object",
  description: "Set fields on one or more riding segments.",
  additionalProperties: false,
  required: ["op", "where", "fields"],
  properties: {
    op: { type: "string", enum: ["set_segment_fields"] },
    where: {
      type: "object",
      additionalProperties: false,
      required: ["segment"],
      properties: { segment: selector("segment") },
    },
    fields: {
      type: "object",
      description: "Only the fields to change; leave the rest out.",
      additionalProperties: false,
      properties: {
        sleep_time: value(
          'Sleep after the segment, minutes (>= 0). "" means none.',
        ),
        down_time_ratio: value(`Down-time ratio override, 0 to 1. ${CLEAR}`),
        split_delta: value(
          `Speed ∆ override (speed change per split). ${CLEAR}`,
        ),
        moving_speed: value(
          `Starting moving speed override, rider's units. ${CLEAR}`,
        ),
        min_moving_speed: value(
          `Minimum moving speed override, rider's units. ${CLEAR}`,
        ),
        include_end_down_time: {
          type: "boolean",
          description: "Whether the segment's last split gets down time.",
        },
      },
    },
  },
};

const SET_COURSE_FIELDS: Schema = {
  type: "object",
  description:
    "Set course-level settings. These have no inherited value, so they can't be cleared.",
  additionalProperties: false,
  required: ["op", "fields"],
  properties: {
    op: { type: "string", enum: ["set_course_fields"] },
    fields: {
      type: "object",
      description: "Only the fields to change; leave the rest out.",
      additionalProperties: false,
      properties: {
        init_moving_speed: value("Starting moving speed, rider's units (> 0)."),
        min_moving_speed: value("Minimum moving speed, rider's units (> 0)."),
        down_time_ratio: value("Down-time ratio, 0 to 1."),
        split_delta: value("Speed ∆: speed change per split."),
        start_time: value(
          'Start, local time in the course timezone: "YYYY-MM-DDTHH:MM".',
        ),
      },
    },
  },
};

const SET_REST_STOP: Schema = {
  type: "object",
  description:
    "Turn the rest stop at the end of splits on or off. A stop needs a name and address to be on.",
  additionalProperties: false,
  required: ["op", "where", "fields"],
  properties: {
    op: { type: "string", enum: ["set_rest_stop"] },
    where: {
      type: "object",
      additionalProperties: false,
      required: ["segment", "split"],
      properties: { segment: selector("segment"), split: selector("split") },
    },
    fields: {
      type: "object",
      additionalProperties: false,
      required: ["enabled"],
      properties: { enabled: { type: "boolean" } },
    },
  },
};

export const TOOLS: Tool[] = [
  {
    name: "get_plan",
    description:
      "Return the rider's current plan: course settings, segments and splits " +
      "(0-based indexes), calculated arrival times and totals, and the rider's " +
      "settings and what features they can use. Read-only.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "check_plan",
    description:
      "Run the app's fixed checks on the rider's current plan: stops closed or " +
      "close to opening or closing on arrival, split distances against the " +
      "loaded route, long stretches with no open stop, time without sleep, " +
      "night riding and unlikely values. The limits used are the rider's own " +
      "and come back in the result. Indexes are 0-based. A check that was " +
      "skipped says why. Read-only.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "read_guide",
    description:
      "Return the full text of Guide sections by id (ids are listed in the " +
      "system prompt). At most 6 sections per call. Read-only.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["section_ids"],
      properties: {
        section_ids: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "propose_edits",
    description:
      "Propose changes to the plan. The rider sees a preview and chooses Apply " +
      "or Discard; the result says which (or lists errors to fix, without " +
      "bothering the rider). Indexes are 0-based. Leave out any field that " +
      'should stay as it is; use "" to clear a field so the inherited value ' +
      "applies. Transit segments can't be edited.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "ops"],
      properties: {
        summary: {
          type: "string",
          description:
            'One line shown to the rider, e.g. "Clear down time on all 14 splits".',
        },
        ops: {
          type: "array",
          minItems: 1,
          items: {
            anyOf: [
              SET_SPLIT_FIELDS,
              SET_SEGMENT_FIELDS,
              SET_COURSE_FIELDS,
              SET_REST_STOP,
            ],
          },
        },
      },
    },
  },
];
