import { describe, expect, it } from "vitest";
import { GUIDE_CATEGORIES } from "./guideContent";
import { buildGuideMarkdown, buildLlmsTxt } from "./guideExport";
import { parseBlocks, parseInline, toSearchText, toStandardMarkdown } from "./markdown";
import { resolveGuideTarget } from "./guideRoute";

const sections = GUIDE_CATEGORIES.flatMap((c) => c.sections);

describe("guide markdown dialect", () => {
  it("parses inline marks and custom tokens", () => {
    expect(parseInline("**Save** the `x` {{icon fa-solid fa-gear}} {{color #fff Green}} {{kbd Ctrl+P}}")).toEqual([
      { kind: "bold", children: [{ kind: "text", text: "Save" }] },
      { kind: "text", text: " the " },
      { kind: "code", text: "x" },
      { kind: "text", text: " " },
      { kind: "icon", className: "fa-solid fa-gear" },
      { kind: "text", text: " " },
      { kind: "color", color: "#fff", text: "Green" },
      { kind: "text", text: " " },
      { kind: "kbd", text: "Ctrl+P" },
    ]);
  });

  it("parses headings, nested lists, ordered lists, tables and code", () => {
    const blocks = parseBlocks(
      [
        "#### Title",
        "",
        "One line",
        "and more.",
        "",
        "1. First",
        "  - nested",
        "2. Second",
        "",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "```",
        "x = 1",
        "```",
      ].join("\n"),
    );
    expect(blocks).toEqual([
      { kind: "heading", text: "Title" },
      { kind: "paragraph", text: "One line and more." },
      {
        kind: "list",
        ordered: true,
        items: [
          {
            text: "First",
            children: [{ kind: "list", ordered: false, items: [{ text: "nested", children: [] }] }],
          },
          { text: "Second", children: [] },
        ],
      },
      { kind: "table", header: ["A", "B"], rows: [["1", "2"]] },
      { kind: "code", text: "x = 1" },
    ]);
  });

  it("indents nested lists to the parent item's text", () => {
    expect(toStandardMarkdown("1. First\n  - nested\n2. Second")).toBe(
      "1. First\n   - nested\n2. Second",
    );
  });

  it("drops icons and colours from standard Markdown", () => {
    expect(toStandardMarkdown("**Go** ({{icon fas fa-arrow-down}}) {{color #a855f7 purple}} {{kbd Ctrl+P}}")).toBe(
      "**Go** purple `Ctrl+P`",
    );
  });
});

describe("guide content", () => {
  it("has unique, URL-safe ids", () => {
    const ids = [...GUIDE_CATEGORIES.map((c) => c.id), ...sections.map((s) => s.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("gives every section a title, a summary and a body", () => {
    for (const section of sections) {
      expect(section.title.trim(), section.id).not.toBe("");
      expect(section.summary.trim(), section.id).not.toBe("");
      expect(parseBlocks(section.body).length, section.id).toBeGreaterThan(0);
    }
  });

  it("leaves no unparsed tokens or stray markers in the published text", () => {
    for (const section of sections) {
      const md = toStandardMarkdown(section.body);
      expect(md, section.id).not.toContain("{{");
      expect(toSearchText(section.body), section.id).not.toMatch(/\*\*/);
    }
  });

  it("does not mention the Realtime tab", () => {
    expect(buildGuideMarkdown().toLowerCase()).not.toContain("realtime");
  });
  it("points every in-guide link at a real section or category", () => {
    const targets = sections.flatMap((s) => [...s.body.matchAll(/\]\(#guide\/([\w-]+)\)/g)].map((m) => m[1]));
    expect(targets.length).toBeGreaterThan(0);
    for (const id of targets) expect(resolveGuideTarget(id), id).not.toBeNull();
  });
});

describe("guide export", () => {
  it("turns in-app Guide links into guide.md anchors", () => {
    expect(toStandardMarkdown("See [Split](#guide/split).")).toBe("See [Split](#split).");
    expect(buildGuideMarkdown()).not.toContain("](#guide/");
  });

  it("puts every section, with an anchor, in guide.md", () => {
    const md = buildGuideMarkdown({ version: "9.9.9" });
    expect(md).toContain("App version 9.9.9");
    for (const section of sections) {
      expect(md).toContain(`<a id="${section.id}"></a>\n\n### ${section.title}`);
    }
  });

  it("links every section from llms.txt", () => {
    const txt = buildLlmsTxt();
    for (const section of sections) {
      expect(txt).toContain(`(guide.md#${section.id}): ${section.summary}`);
    }
  });
});
