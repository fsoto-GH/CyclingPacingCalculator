import type { ReactNode } from "react";
import { GUIDE_CATEGORIES } from "../guide/guideContent";
import { guideHash, resolveGuideTarget } from "../guide/guideRoute";

const SECTION_TITLES = new Map(
  GUIDE_CATEGORIES.flatMap((c) =>
    c.sections.map((s) => [s.id, s.title] as const),
  ),
);

/**
 * A small "?" that opens the Guide at a section. It's a plain #guide/<id>
 * link, which the Guide's route picks up, so it works from any dialog too.
 */
export function HelpLink({
  section,
  className,
}: {
  section: string;
  className?: string;
}) {
  const id = resolveGuideTarget(section);
  if (import.meta.env.DEV && !id)
    console.warn(`[HelpLink] no Guide section "${section}"`);
  const title = (id && SECTION_TITLES.get(id)) ?? "Guide";
  return (
    <a
      href={guideHash(id)}
      className={`help-link${className ? ` ${className}` : ""}`}
      aria-label={`Help: ${title}`}
      title={`Guide: ${title}`}
    >
      ?
    </a>
  );
}

/** A field label with a help link beside it (outside the label, so the field's name stays its own). */
export function FieldLabel({
  htmlFor,
  help,
  title,
  children,
}: {
  htmlFor: string;
  help: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="field-label-row">
      <label htmlFor={htmlFor} title={title}>
        {children}
      </label>
      <HelpLink section={help} />
    </div>
  );
}

/** A dialog title with a help link beside it. */
export function TitleWithHelp({
  help,
  children,
}: {
  help: string;
  children: ReactNode;
}) {
  return (
    <div className="title-with-help">
      {children}
      <HelpLink section={help} />
    </div>
  );
}
