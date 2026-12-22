import { describe, expect, it } from "vitest";
import { EXAMPLES } from "./examples";
import { serializeCourse } from "./serialization";
import type { CourseForm, SplitForm } from "./types";

const SUB_SPLIT_FIELDS = [
  "sub_split_mode",
  "sub_split_count",
  "sub_split_distance",
  "last_sub_split_threshold",
  "sub_split_distances",
] as const;

// Same fallbacks serializeCourse uses for the course-level sub-split settings.
function courseSubSplitDefaults(form: CourseForm) {
  return {
    sub_split_mode: form.sub_split_mode ?? "hour",
    sub_split_count: form.sub_split_count ?? "1",
    sub_split_distance: form.sub_split_distance ?? "",
    last_sub_split_threshold: form.last_sub_split_threshold ?? "20",
    sub_split_distances: form.sub_split_distances ?? "",
  };
}

function exampleForm(urlName: string): CourseForm {
  const entry = EXAMPLES.find((e) => e.url_name === urlName);
  if (!entry) throw new Error(`No example "${urlName}"`);
  return entry.form;
}

describe("examples", () => {
  it.each(EXAMPLES.map((e) => [e.url_name, e] as const))(
    "%s: splits with their own sub-split settings set sub_split_override",
    (_name, entry) => {
      const defaults = courseSubSplitDefaults(entry.form);
      const offenders: string[] = [];
      entry.form.segments.forEach((seg, segIdx) => {
        // A nullified (transit) segment always serializes as hourly.
        if (seg.nullified) return;
        seg.splits.forEach((split: SplitForm, splitIdx) => {
          if (split.sub_split_override) return;
          const differing = SUB_SPLIT_FIELDS.filter(
            (f) => (split[f] ?? "") !== defaults[f],
          );
          if (differing.length > 0) {
            offenders.push(
              `segment ${segIdx + 1} split ${splitIdx + 1}: ${differing.join(", ")}`,
            );
          }
        });
      });
      expect(offenders).toEqual([]);
    },
  );

  it("simple: serializes even (3) then fixed (20 mi) sub-splits", () => {
    const payload = serializeCourse(exampleForm("simple"), []);
    const [first, second] = payload.segments[0].splits;
    expect(first.sub_split_mode).toBe("even");
    expect(first.sub_split_count).toBe(3);
    expect(second.sub_split_mode).toBe("fixed");
    expect(second.sub_split_distance).toBe(20);
    expect(second.last_sub_split_threshold).toBe(20);
  });

  it("complex: serializes even and fixed sub-split modes", () => {
    const payload = serializeCourse(exampleForm("complex"), []);
    const modes = payload.segments.flatMap((s) =>
      s.splits.map((sp) => sp.sub_split_mode),
    );
    expect(modes).toEqual(["even", "even", "fixed", "fixed"]);
  });

  it("mishigami: every ridden split serializes fixed 50 mi sub-splits", () => {
    const form = exampleForm("mishigami-2025");
    const payload = serializeCourse(form, []);
    const ridden = payload.segments
      .filter((_, i) => !form.segments[i].nullified)
      .flatMap((s) => s.splits);
    expect(ridden).toHaveLength(10);
    for (const split of ridden) {
      expect(split.sub_split_mode).toBe("fixed");
      expect(split.sub_split_distance).toBe(50);
      expect(split.last_sub_split_threshold).toBe(15);
    }
  });
});
