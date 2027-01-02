import { describe, expect, it } from "vitest";
import { GUIDE_CATEGORIES } from "./guideContent";
import { buildGuideMarkdown, buildLlmsTxt } from "./guideExport";
import {
  parseBlocks,
  parseInline,
  toSearchText,
  toStandardMarkdown,
} from "./markdown";
import { resolveGuideTarget } from "./guideRoute";

const sections = GUIDE_CATEGORIES.flatMap((c) => c.sections);

describe("guide markdown dialect", () => {
  it("parses inline marks and custom tokens", () => {
    expect(
      parseInline(
        "**Save** the `x` {{icon fa-solid fa-gear}} {{color #fff Green}} {{kbd Ctrl+P}}",
      ),
    ).toEqual([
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
            children: [
              {
                kind: "list",
                ordered: false,
                items: [{ text: "nested", children: [] }],
              },
            ],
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

  describe("variants a model writes (AI assistant replies)", () => {
    const item = (text: string) => ({ text, children: [] });

    it("keeps a numbered list with blank lines between items as one list", () => {
      expect(parseBlocks("1. One\n\n2. Two\n\n\n3. Three")).toEqual([
        {
          kind: "list",
          ordered: true,
          items: [item("One"), item("Two"), item("Three")],
        },
      ]);
    });

    it("numbers a list that a paragraph interrupts from its first item", () => {
      const blocks = parseBlocks("1. One\n\nA note.\n\n2. Two");
      expect(blocks).toEqual([
        { kind: "list", ordered: true, items: [item("One")] },
        { kind: "paragraph", text: "A note." },
        { kind: "list", ordered: true, start: 2, items: [item("Two")] },
      ]);
      expect(toStandardMarkdown("1. One\n\nA note.\n\n2. Two")).toBe(
        "1. One\n\nA note.\n\n2. Two",
      );
    });

    it("joins an indented line after a blank line to the item above", () => {
      expect(parseBlocks("1. One\n\n   more about one\n2. Two")).toEqual([
        {
          kind: "list",
          ordered: true,
          items: [item("One more about one"), item("Two")],
        },
      ]);
    });

    it("keeps nested items across blank lines", () => {
      expect(parseBlocks("- A\n\n  - a1\n\n  - a2\n\n- B")).toEqual([
        {
          kind: "list",
          ordered: false,
          items: [
            {
              text: "A",
              children: [
                {
                  kind: "list",
                  ordered: false,
                  items: [item("a1"), item("a2")],
                },
              ],
            },
            item("B"),
          ],
        },
      ]);
    });

    it("ends the list at a blank line followed by other text or another kind of list", () => {
      expect(parseBlocks("- A\n\nAfter.\n\n- B\n\n1. C")).toEqual([
        { kind: "list", ordered: false, items: [item("A")] },
        { kind: "paragraph", text: "After." },
        { kind: "list", ordered: false, items: [item("B")] },
        { kind: "list", ordered: true, items: [item("C")] },
      ]);
    });

    it("accepts * and + bullets and 1) numbers", () => {
      expect(parseBlocks("* A\n+ B")).toEqual([
        { kind: "list", ordered: false, items: [item("A"), item("B")] },
      ]);
      expect(parseBlocks("1) A\n2) B")).toEqual([
        { kind: "list", ordered: true, items: [item("A"), item("B")] },
      ]);
      // Bold at the start of a line is not a bullet.
      expect(parseBlocks("**Bold** start")).toEqual([
        { kind: "paragraph", text: "**Bold** start" },
      ]);
    });

    it("reads # to ###### headings alike and drops closing #s", () => {
      expect(parseBlocks("# One\n## Two ##\ntext\n###### Six")).toEqual([
        { kind: "heading", text: "One" },
        { kind: "heading", text: "Two" },
        { kind: "paragraph", text: "text" },
        { kind: "heading", text: "Six" },
      ]);
      // "#guide/…" and "#7" are not headings.
      expect(parseBlocks("#7 on the list")).toEqual([
        { kind: "paragraph", text: "#7 on the list" },
      ]);
    });

    it("allows one level of parentheses in a link's URL", () => {
      expect(
        parseInline(
          "[Wiki](https://en.wikipedia.org/wiki/Brevet_(cycling)) after",
        ),
      ).toEqual([
        {
          kind: "link",
          href: "https://en.wikipedia.org/wiki/Brevet_(cycling)",
          children: [{ kind: "text", text: "Wiki" }],
        },
        { kind: "text", text: " after" },
      ]);
    });
  });

  it("drops icons and colours from standard Markdown", () => {
    expect(
      toStandardMarkdown(
        "**Go** ({{icon fas fa-arrow-down}}) {{color #a855f7 purple}} {{kbd Ctrl+P}}",
      ),
    ).toBe("**Go** purple `Ctrl+P`");
  });
});

describe("guide content", () => {
  it("has unique, URL-safe ids", () => {
    const ids = [
      ...GUIDE_CATEGORIES.map((c) => c.id),
      ...sections.map((s) => s.id),
    ];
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

  it("says that Realtime is a beta, off by default, where it is introduced", () => {
    const body = (id: string) => sections.find((s) => s.id === id)?.body ?? "";
    for (const id of ["realtime-start", "permissions"]) {
      expect(body(id), id).toMatch(/Realtime/);
      expect(body(id), id).toMatch(/beta/);
      expect(body(id), id).toMatch(/off by default/);
    }
    for (const s of sections.filter((s) => s.id.startsWith("realtime-")))
      expect(s.requires, s.id).toContain("signed-in");
  });

  it("points every in-guide link at a real section or category", () => {
    const targets = sections.flatMap((s) =>
      [...s.body.matchAll(/\]\(#guide\/([\w-]+)\)/g)].map((m) => m[1]),
    );
    expect(targets.length).toBeGreaterThan(0);
    for (const id of targets) expect(resolveGuideTarget(id), id).not.toBeNull();
  });
});

describe("guide export", () => {
  it("turns in-app Guide links into guide.md anchors", () => {
    expect(toStandardMarkdown("See [Split](#guide/split).")).toBe(
      "See [Split](#split).",
    );
    expect(buildGuideMarkdown()).not.toContain("](#guide/");
  });

  it("puts every section, with an anchor, in guide.md", () => {
    const md = buildGuideMarkdown({ version: "9.9.9" });
    expect(md).toContain("App version 9.9.9");
    for (const section of sections) {
      expect(md).toContain(
        `<a id="${section.id}"></a>\n\n### ${section.title}`,
      );
    }
  });

  it("links every section from llms.txt", () => {
    const txt = buildLlmsTxt();
    for (const section of sections) {
      expect(txt).toContain(`(guide.md#${section.id}): ${section.summary}`);
    }
  });
});
