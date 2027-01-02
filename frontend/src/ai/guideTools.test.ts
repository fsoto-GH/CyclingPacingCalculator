import { describe, expect, it } from "vitest";
import { GUIDE_CATEGORIES } from "../guide/guideContent";
import { guideIndex, readGuide, READ_GUIDE_MAX } from "./guideTools";
import { buildSystem } from "./systemPrompt";

const indexIds = () =>
  guideIndex()
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2, l.indexOf(":")));

describe("guideIndex", () => {
  it("lists every section and is the same on every call", () => {
    const ids = indexIds();
    const all = GUIDE_CATEGORIES.flatMap((c) => c.sections.map((s) => s.id));
    expect(ids).toEqual(all);
    expect(guideIndex()).toBe(guideIndex());
  });

  it("keeps the system prompt byte-stable with one cache breakpoint at the end", () => {
    const a = buildSystem();
    const b = buildSystem();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a[a.length - 1].cache_control).toEqual({ type: "ephemeral" });
    expect(a[0].text).toContain(guideIndex());
  });
});

describe("Realtime in the system prompt", () => {
  it("says the assistant can't see or change rides, and names the settings it gets", () => {
    const [{ text }] = buildSystem();
    expect(text).toContain("you can't see or change a ride");
    for (const word of [
      "enableRealtime",
      "planRide",
      "in_progress",
      "finished",
    ])
      expect(text).toContain(word);
  });
});

describe("readGuide", () => {
  it("resolves every id in the index", () => {
    const ids = indexIds();
    for (let k = 0; k < ids.length; k += READ_GUIDE_MAX) {
      const batch = ids.slice(k, k + READ_GUIDE_MAX);
      const r = readGuide(batch);
      expect(r.unknown).toBeUndefined();
      expect(r.sections.map((s) => s.id)).toEqual(batch);
      for (const s of r.sections) expect(s.body.length).toBeGreaterThan(20);
    }
  });

  it("reports unknown ids with the valid ones", () => {
    const first = indexIds()[0];
    const r = readGuide([first, "no-such-section"]);
    expect(r.sections.map((s) => s.id)).toEqual([first]);
    expect(r.unknown).toEqual(["no-such-section"]);
    expect(r.valid_ids).toContain(first);
  });

  it("caps sections per call", () => {
    const ids = indexIds().slice(0, READ_GUIDE_MAX + 2);
    const r = readGuide(ids);
    expect(r.sections).toHaveLength(READ_GUIDE_MAX);
    expect(r.not_read).toEqual(ids.slice(READ_GUIDE_MAX));
  });
});
