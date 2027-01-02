/**
 * The Guide as assistant context: a table of contents for the (cached) system
 * prompt, and the read_guide tool that returns whole sections on demand.
 * Both are built from GUIDE_CATEGORIES, so they follow the Guide as it changes.
 */
import {
  GUIDE_CATEGORIES,
  REQUIREMENT_LABELS,
  type GuideSection,
} from "../guide/guideContent";
import { toStandardMarkdown } from "../guide/markdown";

/** Most sections one read_guide call returns. */
export const READ_GUIDE_MAX = 6;

function requirementText(section: GuideSection): string {
  if (!section.requires?.length) return "";
  return ` [${section.requires.map((r) => REQUIREMENT_LABELS[r]).join("; ")}]`;
}

let indexCache: string | null = null;

/**
 * The Guide's table of contents: one line per section, "id: Title — summary
 * [requirements]", under its category. Deterministic (same bytes every call).
 */
export function guideIndex(): string {
  if (indexCache != null) return indexCache;
  const lines: string[] = [];
  for (const category of GUIDE_CATEGORIES) {
    lines.push(`## ${category.title}`);
    for (const s of category.sections) {
      lines.push(`- ${s.id}: ${s.title} — ${s.summary}${requirementText(s)}`);
    }
    lines.push("");
  }
  indexCache = lines.join("\n").trimEnd();
  return indexCache;
}

function sectionById(): Map<string, GuideSection> {
  const map = new Map<string, GuideSection>();
  for (const c of GUIDE_CATEGORIES)
    for (const s of c.sections) map.set(s.id, s);
  return map;
}

/** A section rendered as guide.md renders it (buildGuideMarkdown), without the anchor. */
function sectionBody(section: GuideSection): string {
  return [
    `> ${section.summary}`,
    section.requires?.length
      ? `*${section.requires.map((r) => REQUIREMENT_LABELS[r]).join(" · ")}*`
      : null,
    toStandardMarkdown(section.body.trim(), 4),
  ]
    .filter((part): part is string => part != null && part !== "")
    .join("\n\n");
}

export interface ReadGuideResult {
  sections: { id: string; title: string; body: string }[];
  /** Ids that don't exist; `valid_ids` is then the full list. */
  unknown?: string[];
  valid_ids?: string[];
  /** Ids left out because one call returns at most READ_GUIDE_MAX sections. */
  not_read?: string[];
}

/** The read_guide tool: whole sections by id (duplicates ignored). */
export function readGuide(ids: unknown): ReadGuideResult {
  const byId = sectionById();
  const list = Array.isArray(ids)
    ? [
        ...new Set(
          ids
            .filter((x): x is string => typeof x === "string")
            .map((x) => x.trim()),
        ),
      ]
    : [];
  const known = list.filter((id) => byId.has(id));
  const unknown = list.filter((id) => !byId.has(id));
  const result: ReadGuideResult = {
    sections: known.slice(0, READ_GUIDE_MAX).map((id) => {
      const s = byId.get(id)!;
      return { id, title: s.title, body: sectionBody(s) };
    }),
  };
  if (known.length > READ_GUIDE_MAX)
    result.not_read = known.slice(READ_GUIDE_MAX);
  if (unknown.length > 0 || list.length === 0) {
    result.unknown = unknown;
    result.valid_ids = [...byId.keys()];
  }
  return result;
}
