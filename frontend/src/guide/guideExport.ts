/**
 * Publishes the Guide as plain Markdown so it can be read without the app:
 * guide.md (the whole Guide) and llms.txt (an index for AI assistants, see
 * https://llmstxt.org). vite.config.ts writes both into the build output and
 * serves them in development. No React or DOM dependencies.
 */
import {
  GUIDE_CATEGORIES,
  GUIDE_INTRO,
  GUIDE_TITLE,
  REQUIREMENT_LABELS,
  type GuideCategory,
  type GuideSection,
} from "./guideContent";
import { toStandardMarkdown } from "./markdown";

export const GUIDE_MD_FILE = "guide.md";
export const LLMS_TXT_FILE = "llms.txt";

function requirementLine(section: GuideSection): string | null {
  if (!section.requires?.length) return null;
  return `*${section.requires.map((r) => REQUIREMENT_LABELS[r]).join(" · ")}*`;
}

function sectionMarkdown(section: GuideSection): string {
  return [
    `<a id="${section.id}"></a>`,
    `### ${section.title}`,
    `> ${section.summary}`,
    requirementLine(section),
    toStandardMarkdown(section.body.trim(), 4),
  ]
    .filter((part): part is string => part != null && part !== "")
    .join("\n\n");
}

function categoryMarkdown(category: GuideCategory): string {
  return [
    `<a id="${category.id}"></a>`,
    `## ${category.title}`,
    ...category.sections.map(sectionMarkdown),
  ].join("\n\n");
}

/** The whole Guide as one Markdown document. */
export function buildGuideMarkdown(
  options: { version?: string; categories?: GuideCategory[] } = {},
): string {
  const categories = options.categories ?? GUIDE_CATEGORIES;
  const contents = categories.map(
    (category) =>
      `- [${category.title}](#${category.id}): ` +
      category.sections.map((s) => `[${s.title}](#${s.id})`).join(", "),
  );
  return (
    [
      `# ${GUIDE_TITLE}`,
      GUIDE_INTRO,
      options.version ? `*App version ${options.version}.*` : null,
      "## Contents",
      contents.join("\n"),
      ...categories.map(categoryMarkdown),
    ]
      .filter((part): part is string => part != null)
      .join("\n\n") + "\n"
  );
}

/** An llms.txt index pointing into guide.md. */
export function buildLlmsTxt(
  categories: GuideCategory[] = GUIDE_CATEGORIES,
): string {
  const lines = [
    "# Ultra Cycling Planner",
    "",
    `> ${GUIDE_INTRO}`,
    "",
    `The complete user guide is one Markdown file: [${GUIDE_MD_FILE}](${GUIDE_MD_FILE}). ` +
      "Each section below links to its anchor there. The Reference sections " +
      "give the exact calculation, defaults and limits, the course JSON format, " +
      "URL parameters and browser storage.",
  ];
  for (const category of categories) {
    lines.push("", `## ${category.title}`, "");
    for (const section of category.sections) {
      lines.push(
        `- [${section.title}](${GUIDE_MD_FILE}#${section.id}): ${section.summary}`,
      );
    }
  }
  return lines.join("\n") + "\n";
}
