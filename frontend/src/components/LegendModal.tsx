import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  GUIDE_CATEGORIES,
  GUIDE_INTRO,
  REQUIREMENT_LABELS,
  type GuideCategory,
  type GuideSection,
} from "../guide/guideContent";
import { GUIDE_MD_FILE } from "../guide/guideExport";
import { toPlainText } from "../guide/markdown";
import { parseGuideHash } from "../guide/guideRoute";
import GuideMarkdown from "../guide/GuideMarkdown";

// ── Index ───────────────────────────────────────────────────────────────────

interface IndexedSection {
  category: GuideCategory;
  section: GuideSection;
  /** The body as plain text, for snippets. */
  plain: string;
  /** Everything searchable, lower-cased. */
  text: string;
}

/** Every section in reading order, which Previous and Next follow. */
const SECTIONS: IndexedSection[] = GUIDE_CATEGORIES.flatMap((category) =>
  category.sections.map((section) => {
    const plain = toPlainText(section.body).replace(/\s+/g, " ").trim();
    return {
      category,
      section,
      plain,
      text: [
        category.title,
        section.title,
        section.summary,
        section.keywords ?? "",
        plain,
      ]
        .join(" ")
        .toLowerCase(),
    };
  }),
);

const BY_ID = new Map(
  SECTIONS.map((entry, i) => [entry.section.id, { ...entry, index: i }]),
);

function searchTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Sections containing every term, in reading order. */
function searchGuide(terms: string[]): IndexedSection[] {
  return SECTIONS.filter(({ text }) => terms.every((t) => text.includes(t)));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Text with every term wrapped in <mark>. */
function highlight(text: string, terms: string[]): ReactNode {
  if (terms.length === 0) return text;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  return text
    .split(pattern)
    .map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part));
}

/** About 160 characters of the body around the first term it contains, or its start. */
function snippet(plain: string, terms: string[]): string {
  const lower = plain.toLowerCase();
  const at = terms
    .map((t) => lower.indexOf(t))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b)[0];
  if (at === undefined)
    return plain.length > 160 ? `${plain.slice(0, 160)}…` : plain;
  const start = Math.max(0, at - 60);
  const end = Math.min(plain.length, start + 160);
  return `${start > 0 ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
}

/**
 * Highlights the search terms inside the open section with the CSS Custom
 * Highlight API, which marks text without changing the DOM React renders.
 * Browsers without it simply show no highlight.
 */
function useTextHighlight(root: HTMLElement | null, terms: string[]) {
  useEffect(() => {
    const css = CSS as unknown as { highlights?: Map<string, unknown> };
    const HighlightCtor = (
      window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
    ).Highlight;
    if (!root || !css.highlights || !HighlightCtor || terms.length === 0)
      return;
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.toLowerCase() ?? "";
      for (const term of terms) {
        for (
          let i = text.indexOf(term);
          i >= 0;
          i = text.indexOf(term, i + term.length)
        ) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + term.length);
          ranges.push(range);
        }
      }
    }
    css.highlights.set("guide-search", new HighlightCtor(...ranges));
    return () => {
      css.highlights?.delete("guide-search");
    };
  }, [root, terms]);
}

// ── Component ───────────────────────────────────────────────────────────────

interface LegendModalProps {
  open: boolean;
  onClose: () => void;
  /** The section to show (null for the overview), when the URL decides it. */
  section?: string | null;
  /** Called when the reader moves to another section, or to the overview. */
  onNavigate?: (section: string | null) => void;
}

export default function LegendModal({
  open,
  onClose,
  section,
  onNavigate,
}: LegendModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  /** The open section's id, or null for the Guide's home page. */
  const [current, setCurrent] = useState<string | null>(section ?? null);
  /** The `section` prop last applied to `current` (see below). */
  const [appliedSection, setAppliedSection] = useState(section);
  /** While true, the reading pane lists search results instead of a section. */
  const [showResults, setShowResults] = useState(false);
  /** Terms to highlight in the open section: those of the search it was opened from. */
  const [marked, setMarked] = useState<string[]>([]);
  const [openCategories, setOpenCategories] = useState<Set<string>>(() => {
    const category = section ? BY_ID.get(section)?.category.id : undefined;
    return new Set(category ? [category] : []);
  });
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [article, setArticle] = useState<HTMLElement | null>(null);

  // Follow the section the URL names (the Guide button, a link, or the
  // browser's Back and Forward). This runs while rendering, not in an effect,
  // so the Guide opens straight on that section instead of drawing the old
  // page first and then jumping. Closing clears the URL's section; that is
  // ignored while closed, so the Guide reopens where it was left.
  if (
    section !== undefined &&
    section !== appliedSection &&
    (open || section !== null)
  ) {
    setAppliedSection(section);
    setCurrent(section);
    setShowResults(false);
    const category = section ? BY_ID.get(section)?.category.id : undefined;
    if (category && !openCategories.has(category)) {
      setOpenCategories(new Set(openCategories).add(category));
    }
  }

  // Layout effects run before the browser paints, so the dialog appears
  // with the right page and the sidebar already scrolled to it.
  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      requestAnimationFrame(() => searchRef.current?.focus());
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const terms = useMemo(() => searchTerms(query), [query]);
  const results = useMemo(
    () => (terms.length ? searchGuide(terms) : []),
    [terms],
  );
  const searching = showResults && terms.length > 0;
  const entry = current ? BY_ID.get(current) : undefined;

  // Each new page starts at its top, and the sidebar keeps the open section
  // in view, also on reopening (a hidden dialog loses its scroll positions).
  useLayoutEffect(() => {
    if (!open) return;
    paneRef.current?.scrollTo?.({ top: 0 });
    navRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, current, searching]);

  useTextHighlight(searching ? null : article, marked);

  function openSection(id: string | null, highlightTerms: string[] = []) {
    onNavigate?.(id);
    setCurrent(id);
    setShowResults(false);
    setMarked(highlightTerms);
    setTopicsOpen(false);
    const category = id ? BY_ID.get(id)?.category.id : undefined;
    if (category)
      setOpenCategories((prev) =>
        prev.has(category) ? prev : new Set(prev).add(category),
      );
  }

  function toggleCategory(id: string) {
    setOpenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const handleClose = () => {
    setQuery("");
    setShowResults(false);
    setTopicsOpen(false);
    onClose();
  };

  const prev = entry && entry.index > 0 ? SECTIONS[entry.index - 1] : undefined;
  const next =
    entry && entry.index < SECTIONS.length - 1
      ? SECTIONS[entry.index + 1]
      : undefined;

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal guide-modal"
      onClose={handleClose}
      aria-labelledby="guide-title"
    >
      <div className="legend-header">
        <div className="legend-header-left">
          <button
            type="button"
            className="legend-guide-btn guide-topics-btn"
            onClick={() => setTopicsOpen((v) => !v)}
            aria-expanded={topicsOpen}
            aria-controls="guide-nav"
          >
            <i className="fa-solid fa-bars" aria-hidden="true" /> Topics
          </button>
          <h2 id="guide-title">Guide</h2>
        </div>
        <div className="legend-header-right">
          <div className="legend-search-wrap">
            <input
              ref={searchRef}
              type="search"
              className="legend-search-input"
              placeholder="Search guide…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowResults(e.target.value.trim() !== "");
                setTopicsOpen(false);
              }}
              onFocus={() => {
                if (terms.length) setShowResults(true);
              }}
              aria-label="Search guide"
              aria-controls="guide-pane"
            />
          </div>
          <a
            className="legend-guide-btn guide-md-link"
            href={`./${GUIDE_MD_FILE}`}
            target="_blank"
            rel="noopener"
            title="The whole guide as one Markdown file, for reading offline or giving to an AI assistant"
          >
            <i className="fa-solid fa-file-lines" aria-hidden="true" /> Text
            version
          </a>
          <button
            className="legend-close"
            onClick={handleClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>
      </div>

      <div
        className={`guide-layout${topicsOpen ? " guide-layout--topics" : ""}`}
      >
        <nav
          id="guide-nav"
          ref={navRef}
          className="guide-nav"
          aria-label="Guide topics"
        >
          <button
            type="button"
            className="guide-nav-home"
            aria-current={!current && !searching ? "page" : undefined}
            onClick={() => openSection(null)}
          >
            <i className="fa-solid fa-house" aria-hidden="true" /> Overview
          </button>
          {GUIDE_CATEGORIES.map((category) => {
            const expanded = openCategories.has(category.id);
            return (
              <div key={category.id} className="guide-nav-category">
                <button
                  type="button"
                  className="guide-nav-category-btn"
                  onClick={() => toggleCategory(category.id)}
                  aria-expanded={expanded}
                  aria-controls={`guide-nav-${category.id}`}
                >
                  <i
                    className={`fa-solid fa-chevron-right guide-nav-chevron${expanded ? " open" : ""}`}
                    aria-hidden="true"
                  />
                  <i
                    className={`${category.icon} guide-category-icon`}
                    aria-hidden="true"
                  />
                  <span>{category.title}</span>
                </button>
                <ul id={`guide-nav-${category.id}`} hidden={!expanded}>
                  {category.sections.map((section) => (
                    <li key={section.id}>
                      <button
                        type="button"
                        id={`guide-nav-${section.id}`}
                        className="guide-nav-section"
                        aria-current={
                          current === section.id && !searching
                            ? "page"
                            : undefined
                        }
                        onClick={() => openSection(section.id)}
                      >
                        {section.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
        {topicsOpen && (
          <button
            type="button"
            className="guide-nav-scrim"
            aria-label="Close topics"
            onClick={() => setTopicsOpen(false)}
          />
        )}

        <div
          id="guide-pane"
          ref={paneRef}
          className="legend-body guide-pane"
          onClick={(e) => {
            // Links to other sections (#guide/<id>) move within the Guide.
            const link = (e.target as Element).closest?.("a[href^='#guide']");
            if (!link) return;
            const route = parseGuideHash(link.getAttribute("href") ?? "");
            if (!route.open) return;
            e.preventDefault();
            openSection(route.section);
          }}
        >
          {searching && (
            <div className="guide-results">
              <p className="guide-search-status" role="status">
                {results.length === 0 ? (
                  <>
                    No results for &ldquo;<strong>{query.trim()}</strong>&rdquo;
                  </>
                ) : (
                  `${results.length} matching section${results.length === 1 ? "" : "s"}`
                )}
              </p>
              <ul className="guide-result-list">
                {results.map(({ category, section, plain }) => (
                  <li key={section.id}>
                    <button
                      type="button"
                      className="guide-result"
                      onClick={() => openSection(section.id, terms)}
                    >
                      <span className="guide-result-path">
                        <i className={category.icon} aria-hidden="true" />
                        {category.title}
                      </span>
                      <span className="guide-result-title">
                        {highlight(section.title, terms)}
                      </span>
                      <span className="guide-result-snippet">
                        {highlight(snippet(plain, terms), terms)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!searching && !entry && (
            <div className="guide-home">
              <p className="legend-intro">{GUIDE_INTRO}</p>
              <div className="guide-home-grid">
                {GUIDE_CATEGORIES.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className="guide-home-card"
                    onClick={() => openSection(category.sections[0].id)}
                  >
                    <span className="guide-home-card-title">
                      <i
                        className={`${category.icon} guide-category-icon`}
                        aria-hidden="true"
                      />
                      {category.title}
                    </span>
                    <span className="guide-home-card-topics">
                      {category.sections
                        .slice(0, 3)
                        .map((s) => s.title)
                        .join(" · ")}
                      {category.sections.length > 3
                        ? ` · +${category.sections.length - 3} more`
                        : ""}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Every section stays in the page (hidden unless open) so find-in-page,
              screen readers and page readers can still reach all of it. */}
          {SECTIONS.map(({ category, section }) => {
            const shown = !searching && current === section.id;
            return (
              <article
                key={section.id}
                id={`guide-${section.id}`}
                ref={shown ? setArticle : undefined}
                className="guide-article"
                hidden={!shown}
                aria-labelledby={`guide-${section.id}-title`}
              >
                <p className="guide-breadcrumb">
                  <button type="button" onClick={() => openSection(null)}>
                    Guide
                  </button>
                  <span aria-hidden="true"> › </span>
                  <span>{category.title}</span>
                  {marked.length > 0 && terms.length > 0 && (
                    <button
                      type="button"
                      className="guide-back-results"
                      onClick={() => setShowResults(true)}
                    >
                      ‹ Back to results
                    </button>
                  )}
                </p>
                <h3
                  id={`guide-${section.id}-title`}
                  className="guide-article-title"
                >
                  {section.title}
                </h3>
                <p className="guide-article-summary">{section.summary}</p>
                {section.requires && section.requires.length > 0 && (
                  <p className="guide-requires">
                    {section.requires.map((r) => (
                      <span key={r} className="guide-requires-chip">
                        {REQUIREMENT_LABELS[r]}
                      </span>
                    ))}
                  </p>
                )}
                <div className="legend-section-body guide-article-body">
                  <GuideMarkdown source={section.body} />
                </div>
              </article>
            );
          })}

          {!searching && entry && (
            <nav className="guide-pager" aria-label="Previous and next section">
              {prev ? (
                <button
                  type="button"
                  className="guide-pager-btn"
                  onClick={() => openSection(prev.section.id)}
                >
                  <span className="guide-pager-label">‹ Previous</span>
                  <span className="guide-pager-title">
                    {prev.section.title}
                  </span>
                </button>
              ) : (
                <span />
              )}
              {next ? (
                <button
                  type="button"
                  className="guide-pager-btn guide-pager-btn--next"
                  onClick={() => openSection(next.section.id)}
                >
                  <span className="guide-pager-label">Next ›</span>
                  <span className="guide-pager-title">
                    {next.section.title}
                  </span>
                </button>
              ) : (
                <span />
              )}
            </nav>
          )}
        </div>
      </div>
    </dialog>
  );
}
