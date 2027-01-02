/**
 * The Guide's place in the URL: #guide opens its overview and
 * #guide/<id> opens a section (a category id opens that category's first
 * section). Any link with such an href, in the Guide or anywhere in the app,
 * opens the Guide there.
 *
 * Opening the Guide adds one history entry and moving between sections
 * replaces it, so the browser's Back button closes the Guide.
 */
import { useCallback, useEffect, useState } from "react";
import { GUIDE_CATEGORIES } from "./guideContent";

export const GUIDE_HASH = "#guide";

const SECTION_IDS = new Set(
  GUIDE_CATEGORIES.flatMap((c) => c.sections.map((s) => s.id)),
);
const CATEGORY_FIRST_SECTION = new Map(
  GUIDE_CATEGORIES.map((c) => [c.id, c.sections[0]?.id]),
);

export interface GuideRoute {
  open: boolean;
  /** The section shown, or null for the overview. */
  section: string | null;
}

/** The section a #guide/<id> target names: a section id, or a category's first section. */
export function resolveGuideTarget(id: string): string | null {
  if (SECTION_IDS.has(id)) return id;
  return CATEGORY_FIRST_SECTION.get(id) ?? null;
}

export function parseGuideHash(hash: string): GuideRoute {
  if (hash === GUIDE_HASH || hash === `${GUIDE_HASH}/`)
    return { open: true, section: null };
  const match = /^#guide\/([\w-]+)$/.exec(hash);
  if (!match) return { open: false, section: null };
  return { open: true, section: resolveGuideTarget(match[1]) };
}

export function guideHash(section: string | null): string {
  return section ? `${GUIDE_HASH}/${section}` : GUIDE_HASH;
}

/** Marks the history entry the Guide added, so closing can step back off it. */
const ENTRY_KEY = "guideEntry";

function ownsEntry(): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return Boolean(state && state[ENTRY_KEY]);
}

function urlWithHash(hash: string): string {
  const url = new URL(window.location.href);
  url.hash = hash;
  return url.toString();
}

/** The last section read, so the Guide reopens where it was left. */
let lastSection: string | null = null;

export function useGuideRoute() {
  const [route, setRoute] = useState<GuideRoute>(() =>
    parseGuideHash(window.location.hash),
  );

  useEffect(() => {
    const sync = (event: Event) => {
      const next = parseGuideHash(window.location.hash);
      // A plain link to #guide/... added this entry; claim it so closing steps back.
      if (next.open && event.type === "hashchange" && !ownsEntry()) {
        window.history.replaceState(
          { ...(window.history.state ?? {}), [ENTRY_KEY]: true },
          "",
          window.location.href,
        );
      }
      setRoute(next);
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  if (route.open && route.section) lastSection = route.section;

  /** Shows a section (or the overview), opening the Guide if it's closed. */
  const navigate = useCallback((section: string | null) => {
    const opening = !parseGuideHash(window.location.hash).open;
    const url = urlWithHash(guideHash(section));
    if (opening) window.history.pushState({ [ENTRY_KEY]: true }, "", url);
    else window.history.replaceState(window.history.state, "", url);
    if (section) lastSection = section;
    setRoute({ open: true, section });
  }, []);

  /** Opens the Guide at the section last read. */
  const openGuide = useCallback(() => navigate(lastSection), [navigate]);

  const close = useCallback(() => {
    if (!parseGuideHash(window.location.hash).open) return;
    if (ownsEntry()) {
      window.history.back();
    } else {
      // Opened from a shared link on page load: there's no entry of ours to step back off.
      window.history.replaceState(window.history.state, "", urlWithHash(""));
      setRoute({ open: false, section: null });
    }
  }, []);

  return { ...route, navigate, openGuide, close };
}
