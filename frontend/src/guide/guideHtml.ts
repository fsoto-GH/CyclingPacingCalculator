/**
 * Publishes the Guide as web pages, so search engines and readers can reach it
 * without running the app: guide.html (the index), guide/<category id>.html,
 * and a sitemap.xml listing them with the app. vite.config.ts writes them into
 * the build output and serves them in development. No React or DOM dependencies.
 *
 * The pages come entirely from guideContent.ts. Their styles are guidePages.css.
 */
import {
  GUIDE_CATEGORIES,
  GUIDE_INTRO,
  REQUIREMENT_LABELS,
  type GuideCategory,
  type GuideSection,
} from "./guideContent";
import { parseBlocks, parseInline, type Block, type Inline } from "./markdown";

/** The app's official address. Other copies of it (Render) name this one as canonical. */
export const SITE_URL = "https://fsoto-gh.github.io/pages/cycling/calculator/";

export const GUIDE_INDEX_FILE = "guide.html";
export const GUIDE_CSS_FILE = "guide/guide.css";
export const SITEMAP_FILE = "sitemap.xml";

const APP_NAME = "Ultra Cycling Planner";

export const guidePageFile = (category: GuideCategory) =>
  `guide/${category.id}.html`;

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// ── Guide Markdown to HTML ──────────────────────────────────────────────────

/** Where an in-app Guide link (#guide/<id>) goes from the page of `from`. */
function guideHref(href: string, from: GuideCategory): string {
  const match = /^#guide(?:\/([\w-]+)?)?$/.exec(href);
  if (!match) return href;
  const id = match[1];
  if (!id) return `../${GUIDE_INDEX_FILE}`;
  for (const category of GUIDE_CATEGORIES) {
    if (category.id === id) return `${id}.html`;
    if (category.sections.some((section) => section.id === id)) {
      return category.id === from.id ? `#${id}` : `${category.id}.html#${id}`;
    }
  }
  throw new Error(`Guide link to an unknown section: ${href}`);
}

function inlineHtml(nodes: Inline[], from: GuideCategory): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case "text":
          return escapeHtml(node.text);
        case "bold":
          return `<strong>${inlineHtml(node.children, from)}</strong>`;
        case "italic":
          return `<em>${inlineHtml(node.children, from)}</em>`;
        case "code":
          return `<code>${escapeHtml(node.text)}</code>`;
        case "link":
          return `<a href="${escapeHtml(guideHref(node.href, from))}">${inlineHtml(node.children, from)}</a>`;
        case "icon":
          return `<i class="${escapeHtml(node.className)}" aria-hidden="true"></i>`;
        case "color":
          return `<span style="color:${escapeHtml(node.color)}">${escapeHtml(node.text)}</span>`;
        case "kbd":
          return `<kbd>${escapeHtml(node.text)}</kbd>`;
      }
    })
    .join("");
}

function blockHtml(block: Block, from: GuideCategory): string {
  const inline = (text: string) => inlineHtml(parseInline(text), from);
  switch (block.kind) {
    case "heading":
      return `<h3>${inline(block.text)}</h3>`;
    case "paragraph":
      return `<p>${inline(block.text)}</p>`;
    case "code":
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    case "list": {
      const tag = block.ordered ? "ol" : "ul";
      const start = block.start === undefined ? "" : ` start="${block.start}"`;
      const items = block.items.map(
        (item) =>
          `<li>${inline(item.text)}${item.children.map((child) => blockHtml(child, from)).join("")}</li>`,
      );
      return `<${tag}${start}>\n${items.join("\n")}\n</${tag}>`;
    }
    case "table": {
      const row = (cells: string[], tag: string) =>
        `<tr>${cells.map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join("")}</tr>`;
      return [
        '<div class="table-wrap"><table>',
        `<thead>${row(block.header, "th")}</thead>`,
        `<tbody>\n${block.rows.map((cells) => row(cells, "td")).join("\n")}\n</tbody>`,
        "</table></div>",
      ].join("\n");
    }
  }
}

function sectionHtml(section: GuideSection, from: GuideCategory): string {
  const requires = (section.requires ?? [])
    .map((r) => `<span>${escapeHtml(REQUIREMENT_LABELS[r])}</span>`)
    .join(" ");
  return [
    `<section id="${section.id}">`,
    `<h2>${escapeHtml(section.title)}</h2>`,
    `<p class="summary">${escapeHtml(section.summary)}</p>`,
    ...(requires ? [`<p class="requires">${requires}</p>`] : []),
    ...parseBlocks(section.body).map((block) => blockHtml(block, from)),
    "</section>",
  ].join("\n");
}

// ── Pages ───────────────────────────────────────────────────────────────────

/** `root` is the relative path from the page to the app: "./" or "../". */
function pageHtml(page: {
  file: string;
  root: string;
  title: string;
  description: string;
  main: string;
  current?: GuideCategory;
}): string {
  const { root, current } = page;
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const url = SITE_URL + page.file;
  const topics = GUIDE_CATEGORIES.map(
    (category) =>
      `<li><a href="${root}${guidePageFile(category)}"${category.id === current?.id ? ' aria-current="page"' : ""}>${escapeHtml(category.title)}</a></li>`,
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
<meta name="description" content="${description}" />
<link rel="canonical" href="${url}" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${description}" />
<meta property="og:url" content="${url}" />
<meta property="og:type" content="${current ? "article" : "website"}" />
<meta property="og:site_name" content="${APP_NAME}" />
<meta name="twitter:card" content="summary" />
<link rel="icon" href="${root}favicon/favicon.ico" type="image/x-icon" />
<link rel="apple-touch-icon" href="${root}favicon/apple-touch-icon.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@400;600;700&amp;family=Barlow:wght@400;500;600&amp;display=swap" />
<link rel="stylesheet" href="${root}${GUIDE_CSS_FILE}" />
<script src="https://kit.fontawesome.com/216ac45999.js" crossorigin="anonymous" async></script>
</head>
<body>
<header class="site-header">
<a class="brand" href="${root}">Ultra <span>Cycling</span> Planner</a>
<a class="open-app" href="${root}">Open the planner</a>
</header>
<div class="layout">
<main>
${page.main}
</main>
<nav class="topics" aria-label="Guide topics">
<p><a href="${root}${GUIDE_INDEX_FILE}"${current ? "" : ' aria-current="page"'}>Guide</a></p>
<ul>
${topics.join("\n")}
</ul>
</nav>
</div>
</body>
</html>
`;
}

function indexPage(): string {
  const cards = GUIDE_CATEGORIES.map((category) =>
    [
      '<li class="card">',
      `<h2><a href="./${guidePageFile(category)}">${escapeHtml(category.page.title)}</a></h2>`,
      `<p>${escapeHtml(category.page.description)}</p>`,
      "</li>",
    ].join("\n"),
  );
  return pageHtml({
    file: GUIDE_INDEX_FILE,
    root: "./",
    title: `${APP_NAME} Guide: Pacing, Stops, Weather & Fueling`,
    description:
      "How to plan an ultra-distance or multi-day ride: pacing, rest stops and opening hours, GPX routes, weather, fueling, and printable cue sheets.",
    main: [
      `<h1>${APP_NAME} Guide</h1>`,
      `<p class="intro">${escapeHtml(GUIDE_INTRO)}</p>`,
      `<ul class="cards">\n${cards.join("\n")}\n</ul>`,
    ].join("\n"),
  });
}

function categoryPage(category: GuideCategory, index: number): string {
  const pager = [
    { step: -1, label: "Previous", rel: "prev" },
    { step: 1, label: "Next", rel: "next" },
  ].flatMap(({ step, label, rel }) => {
    const other = GUIDE_CATEGORIES[index + step];
    if (!other) return [];
    return `<a class="${rel}" rel="${rel}" href="${other.id}.html"><small>${label}</small> ${escapeHtml(other.title)}</a>`;
  });
  const contents = category.sections.map(
    (section) =>
      `<li><a href="#${section.id}">${escapeHtml(section.title)}</a></li>`,
  );
  return pageHtml({
    file: guidePageFile(category),
    root: "../",
    title: `${category.page.title} | ${APP_NAME}`,
    description: category.page.description,
    current: category,
    main: [
      `<p class="breadcrumb"><a href="../${GUIDE_INDEX_FILE}">Guide</a> / ${escapeHtml(category.title)}</p>`,
      `<h1>${escapeHtml(category.page.title)}</h1>`,
      `<p class="intro">${escapeHtml(category.page.description)}</p>`,
      `<nav class="contents" aria-label="On this page">\n<ul>\n${contents.join("\n")}\n</ul>\n</nav>`,
      ...category.sections.map((section) => sectionHtml(section, category)),
      `<nav class="pager" aria-label="More of the guide">\n${pager.join("\n")}\n</nav>`,
    ].join("\n"),
  });
}

/** Every page of the web Guide, by the file it's written to. */
export function buildGuidePages(): Record<string, string> {
  return {
    [GUIDE_INDEX_FILE]: indexPage(),
    ...Object.fromEntries(
      GUIDE_CATEGORIES.map((category, i) => [
        guidePageFile(category),
        categoryPage(category, i),
      ]),
    ),
  };
}

/** The app and every Guide page, for search engines. */
export function buildSitemap(): string {
  const urls = ["", GUIDE_INDEX_FILE, ...GUIDE_CATEGORIES.map(guidePageFile)];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((path) => `<url><loc>${SITE_URL}${path}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
}
