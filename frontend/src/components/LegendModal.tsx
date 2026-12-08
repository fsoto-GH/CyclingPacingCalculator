import { useEffect, useMemo, useRef, useState } from "react";
import {
  GUIDE_CATEGORIES,
  GUIDE_INTRO,
  REQUIREMENT_LABELS,
  type GuideCategory,
  type GuideSection,
} from "../guide/guideContent";
import { GUIDE_MD_FILE } from "../guide/guideExport";
import { toSearchText } from "../guide/markdown";
import GuideMarkdown from "../guide/GuideMarkdown";

// ── Search ──────────────────────────────────────────────────────────────────

interface IndexedSection {
  categoryId: string;
  section: GuideSection;
  text: string;
}

const SEARCH_INDEX: IndexedSection[] = GUIDE_CATEGORIES.flatMap((category) =>
  category.sections.map((section) => ({
    categoryId: category.id,
    section,
    text: [
      category.title,
      section.title,
      section.summary,
      section.keywords ?? "",
      toSearchText(section.body),
    ]
      .join(" ")
      .toLowerCase(),
  })),
);

/** Ids of the sections containing every word of the query, or null when there's no query. */
function searchGuide(query: string): Set<string> | null {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return null;
  return new Set(
    SEARCH_INDEX.filter(({ text }) => terms.every((t) => text.includes(t))).map(
      ({ section }) => section.id,
    ),
  );
}

const ALL_CATEGORY_IDS = GUIDE_CATEGORIES.map((c) => c.id);
const ALL_SECTION_IDS = SEARCH_INDEX.map(({ section }) => section.id);

// ── Component ───────────────────────────────────────────────────────────────

interface LegendModalProps {
  open: boolean;
  onClose: () => void;
}

export default function LegendModal({ open, onClose }: LegendModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [openCategories, setOpenCategories] = useState<Set<string>>(new Set());
  const [openSections, setOpenSections] = useState<Set<string>>(new Set());

  const handleClose = () => {
    setSearchQuery("");
    onClose();
  };

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      requestAnimationFrame(() => searchRef.current?.focus());
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const matches = useMemo(() => searchGuide(searchQuery), [searchQuery]);
  const searching = matches !== null;

  const toggle = (setter: typeof setOpenSections, id: string) =>
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const visibleCategories = searching
    ? GUIDE_CATEGORIES.filter((c) => c.sections.some((s) => matches.has(s.id)))
    : GUIDE_CATEGORIES;

  return (
    <dialog
      ref={dialogRef}
      className="legend-modal guide-modal"
      onClose={handleClose}
      aria-labelledby="guide-title"
    >
      <div className="legend-header">
        <div className="legend-header-left">
          <h2 id="guide-title">Guide</h2>
          {!searching && (
            <div className="legend-guide-expand-btns">
              <button
                type="button"
                className="legend-guide-btn"
                onClick={() => {
                  setOpenCategories(new Set(ALL_CATEGORY_IDS));
                  setOpenSections(new Set(ALL_SECTION_IDS));
                }}
                title="Expand all sections"
              >
                <i className="fa-solid fa-caret-down" /> Expand
              </button>
              <button
                type="button"
                className="legend-guide-btn"
                onClick={() => {
                  setOpenCategories(new Set());
                  setOpenSections(new Set());
                }}
                title="Collapse all sections"
              >
                <i className="fa-solid fa-caret-right" /> Collapse
              </button>
            </div>
          )}
        </div>
        <div className="legend-header-right">
          <div className="legend-search-wrap">
            <input
              ref={searchRef}
              type="search"
              className="legend-search-input"
              placeholder="Search guide…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search guide"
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
      <div className="legend-body">
        {searching ? (
          <p className="guide-search-status" role="status">
            {matches.size === 0 ? (
              <>
                No results for &ldquo;<strong>{searchQuery.trim()}</strong>
                &rdquo;
              </>
            ) : (
              `${matches.size} matching section${matches.size === 1 ? "" : "s"}`
            )}
          </p>
        ) : (
          <p className="legend-intro">{GUIDE_INTRO}</p>
        )}
        {visibleCategories.map((category) => (
          <Category
            key={category.id}
            category={category}
            isOpen={searching || openCategories.has(category.id)}
            onToggle={
              searching ? undefined : () => toggle(setOpenCategories, category.id)
            }
          >
            {category.sections
              .filter((s) => !searching || matches.has(s.id))
              .map((section) => (
                <Section
                  key={section.id}
                  section={section}
                  isOpen={searching || openSections.has(section.id)}
                  onToggle={
                    searching ? undefined : () => toggle(setOpenSections, section.id)
                  }
                />
              ))}
          </Category>
        ))}
      </div>
    </dialog>
  );
}

function Category({
  category,
  isOpen,
  onToggle,
  children,
}: {
  category: GuideCategory;
  isOpen: boolean;
  onToggle?: () => void;
  children: React.ReactNode;
}) {
  const bodyId = `guide-cat-${category.id}`;
  return (
    <section className="legend-category" aria-labelledby={`${bodyId}-title`}>
      <button
        type="button"
        id={`${bodyId}-title`}
        className="legend-category-toggle"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={bodyId}
      >
        <span className="legend-category-chevron">{isOpen ? "▼" : "►"}</span>
        <i className={`${category.icon} guide-category-icon`} aria-hidden="true" />
        <span>{category.title}</span>
        <span className="guide-category-count">{category.sections.length}</span>
      </button>
      {/* Collapsed content stays in the page (hidden) so find-in-page,
          screen readers and page readers can still reach it. */}
      <div id={bodyId} className="legend-category-body" hidden={!isOpen}>
        {children}
      </div>
    </section>
  );
}

function Section({
  section,
  isOpen,
  onToggle,
}: {
  section: GuideSection;
  isOpen: boolean;
  onToggle?: () => void;
}) {
  const bodyId = `guide-${section.id}`;
  return (
    <article
      className={`legend-section${isOpen ? " legend-section--open" : ""}`}
      aria-labelledby={`${bodyId}-title`}
    >
      <button
        type="button"
        id={`${bodyId}-title`}
        className="legend-section-toggle"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={bodyId}
      >
        <span className="legend-section-chevron">{isOpen ? "▼" : "►"}</span>
        <span className="guide-section-titles">
          <span className="guide-section-title">{section.title}</span>
          <span className="guide-section-summary">{section.summary}</span>
        </span>
      </button>
      <div id={bodyId} className="legend-section-body" hidden={!isOpen}>
        {section.requires && section.requires.length > 0 && (
          <p className="guide-requires">
            {section.requires.map((r) => (
              <span key={r} className="guide-requires-chip">
                {REQUIREMENT_LABELS[r]}
              </span>
            ))}
          </p>
        )}
        <GuideMarkdown source={section.body} />
      </div>
    </article>
  );
}
