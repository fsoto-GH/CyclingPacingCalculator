/**
 * A small Markdown dialect for the in-app Guide.
 *
 * The Guide's content is written once, as Markdown strings in guideContent.ts.
 * The modal renders it (GuideMarkdown.tsx), and the build publishes it as plain
 * Markdown (guide.md, llms.txt) so other tools and AI assistants can read it.
 * This module has no React or DOM dependencies so vite.config.ts can use it.
 *
 * Blocks:  #### heading · paragraphs · "- " lists (2-space nesting) ·
 *          "1. " ordered lists · ``` fenced code ``` · | pipe | tables |
 * Inline:  **bold** · *italic* · `code` · [text](url)
 *
 * The Guide is written in the forms above. The AI assistant's replies are
 * rendered with the same parser, so it also accepts the common variants a
 * model writes: "#" to "######" headings (all shown alike), "* " and "+ "
 * bullets, "1)" numbers, items separated by blank lines (one list, numbered
 * from its first item), and one level of parentheses inside a link's URL.
 *          {{icon fa-solid fa-clock}}      Font Awesome icon (dropped in plain Markdown)
 *          {{color #16a34a Green}}         coloured text (plain text in Markdown)
 *          {{kbd Ctrl+P}}                  key cap (`Ctrl+P` in Markdown)
 */

// ── Inline ──────────────────────────────────────────────────────────────────

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; children: Inline[] }
  | { kind: "italic"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "icon"; className: string }
  | { kind: "color"; color: string; text: string }
  | { kind: "kbd"; text: string };

const INLINE_PATTERN =
  /\{\{(icon|color|kbd) ([^}]+)\}\}|`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of source.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last)
      out.push({ kind: "text", text: source.slice(last, index) });
    const [whole, token, arg, code, bold, italic, linkText, href] = match;
    if (token === "icon") {
      out.push({ kind: "icon", className: arg.trim() });
    } else if (token === "color") {
      const [color, ...rest] = arg.trim().split(" ");
      out.push({ kind: "color", color, text: rest.join(" ") });
    } else if (token === "kbd") {
      out.push({ kind: "kbd", text: arg.trim() });
    } else if (code !== undefined) {
      out.push({ kind: "code", text: code });
    } else if (bold !== undefined) {
      out.push({ kind: "bold", children: parseInline(bold) });
    } else if (italic !== undefined) {
      out.push({ kind: "italic", children: parseInline(italic) });
    } else if (linkText !== undefined) {
      out.push({ kind: "link", href, children: parseInline(linkText) });
    }
    last = index + whole.length;
  }
  if (last < source.length)
    out.push({ kind: "text", text: source.slice(last) });
  return out;
}

// ── Blocks ──────────────────────────────────────────────────────────────────

export interface ListItem {
  text: string;
  children: Block[];
}

export type Block =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  /** `start` is set only for an ordered list that doesn't begin at 1. */
  | { kind: "list"; ordered: boolean; start?: number; items: ListItem[] }
  | { kind: "code"; text: string }
  | { kind: "table"; header: string[]; rows: string[][] };

const LIST_ITEM = /^( *)([-*+] |\d{1,9}[.)] )(.*)$/;
const ORDERED_MARKER = /^\d/;
const HEADING = /^#{1,6} /;

const indentOf = (line: string) => line.length - line.trimStart().length;

function nextNonBlank(lines: string[], i: number): number {
  while (i < lines.length && lines[i].trim() === "") i++;
  return i;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** Parse the list starting at `lines[start]`; returns the list and the next line index. */
function parseList(
  lines: string[],
  start: number,
  indent: number,
): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[start]);
  const ordered = ORDERED_MARKER.test(first?.[2] ?? "");
  const startNumber = ordered ? parseInt(first?.[2] ?? "1", 10) : 1;
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      // A blank line ends the list unless more of it follows: another item
      // of this list (or a deeper one), or an indented continuation line.
      const j = nextNonBlank(lines, i);
      if (j >= lines.length) break;
      const next = LIST_ITEM.exec(lines[j]);
      if (next) {
        const nextIndent = next[1].length;
        if (nextIndent < indent) break;
        if (nextIndent === indent && ORDERED_MARKER.test(next[2]) !== ordered)
          break;
      } else if (
        !items.length ||
        indentOf(lines[j]) <= indent ||
        lines[j].trim().startsWith("```")
      ) {
        break;
      }
      i = j;
      continue;
    }
    const m = LIST_ITEM.exec(line);
    if (m) {
      const itemIndent = m[1].length;
      if (itemIndent < indent) break;
      if (itemIndent > indent) {
        const nested = parseList(lines, i, itemIndent);
        items[items.length - 1]?.children.push(nested.block);
        i = nested.next;
        continue;
      }
      if (ORDERED_MARKER.test(m[2]) !== ordered) break;
      items.push({ text: m[3], children: [] });
      i++;
      continue;
    }
    // Continuation line of the current item.
    const current = items[items.length - 1];
    if (!current || indentOf(line) < indent) break;
    current.text += " " + line.trim();
    i++;
  }
  const block: Block =
    ordered && startNumber !== 1
      ? { kind: "list", ordered, start: startNumber, items }
      : { kind: "list", ordered, items };
  return { block, next: i };
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "") {
      i++;
    } else if (trimmed.startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        body.push(lines[i]);
        i++;
      }
      i++; // closing fence
      blocks.push({ kind: "code", text: body.join("\n") });
    } else if (HEADING.test(trimmed)) {
      // Every level renders alike; closing #s ("## Title ##") are dropped.
      blocks.push({
        kind: "heading",
        text: trimmed.replace(/^#+ +/, "").replace(/ +#+$/, ""),
      });
      i++;
    } else if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(
        lines,
        i,
        line.length - line.trimStart().length,
      );
      blocks.push(block);
      i = next;
    } else if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim())
    ) {
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ kind: "table", header, rows });
    } else {
      const text: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !LIST_ITEM.test(lines[i]) &&
        !lines[i].trim().startsWith("```") &&
        !HEADING.test(lines[i].trim())
      ) {
        text.push(lines[i].trim());
        i++;
      }
      blocks.push({ kind: "paragraph", text: text.join(" ") });
    }
  }
  return blocks;
}

// ── Plain output (for guide.md, llms.txt and search) ────────────────────────

function inlineToMarkdown(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case "text":
          return node.text;
        case "bold":
          return `**${inlineToMarkdown(node.children)}**`;
        case "italic":
          return `*${inlineToMarkdown(node.children)}*`;
        case "code":
          return `\`${node.text}\``;
        case "link":
          // In-app Guide links (#guide/<id>) point at the anchors guide.md gives each id.
          return `[${inlineToMarkdown(node.children)}](${node.href.replace(/^#guide\//, "#")})`;
        case "icon":
          return "";
        case "color":
          return node.text;
        case "kbd":
          return `\`${node.text}\``;
      }
    })
    .join("")
    .replace(/\(\s*\)/g, "")
    .replace(/ {2,}/g, " ");
}

function inlineToText(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case "bold":
        case "italic":
        case "link":
          return inlineToText(node.children);
        case "icon":
          return "";
        default:
          return node.text;
      }
    })
    .join("");
}

/** Turn Guide Markdown into standard Markdown, with headings shifted to `headingLevel`. */
export function toStandardMarkdown(source: string, headingLevel = 4): string {
  const md = (text: string) => inlineToMarkdown(parseInline(text)).trim();
  // Nested lists are indented to the parent item's text, as CommonMark requires.
  const renderList = (
    block: Extract<Block, { kind: "list" }>,
    indent: string,
  ): string[] =>
    block.items.flatMap((item, n) => {
      const marker = block.ordered ? `${(block.start ?? 1) + n}. ` : "- ";
      return [
        `${indent}${marker}${md(item.text)}`,
        ...item.children.flatMap((child) =>
          child.kind === "list"
            ? renderList(child, indent + " ".repeat(marker.length))
            : [],
        ),
      ];
    });
  return parseBlocks(source)
    .map((block) => {
      switch (block.kind) {
        case "heading":
          return `${"#".repeat(headingLevel)} ${md(block.text)}`;
        case "paragraph":
          return md(block.text);
        case "code":
          return "```\n" + block.text + "\n```";
        case "list":
          return renderList(block, "").join("\n");
        case "table":
          return [
            `| ${block.header.map(md).join(" | ")} |`,
            `| ${block.header.map(() => "---").join(" | ")} |`,
            ...block.rows.map((row) => `| ${row.map(md).join(" | ")} |`),
          ].join("\n");
      }
    })
    .join("\n\n");
}

/** Plain text of Guide Markdown, with its case kept. */
export function toPlainText(source: string): string {
  const text = (value: string) => inlineToText(parseInline(value));
  const collect = (blocks: Block[]): string[] =>
    blocks.flatMap((block) => {
      switch (block.kind) {
        case "heading":
        case "paragraph":
          return [text(block.text)];
        case "code":
          return [block.text];
        case "list":
          return block.items.flatMap((item) => [
            text(item.text),
            ...collect(item.children),
          ]);
        case "table":
          return [...block.header, ...block.rows.flat()].map(text);
      }
    });
  return collect(parseBlocks(source)).join(" ");
}

/** The body as lower-case plain text, for search. */
export function toSearchText(source: string): string {
  return toPlainText(source).toLowerCase();
}
