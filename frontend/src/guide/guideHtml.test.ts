// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { GUIDE_CATEGORIES } from "./guideContent";
import {
  buildGuidePages,
  buildSitemap,
  guidePageFile,
  SITE_URL,
} from "./guideHtml";
import { toPlainText } from "./markdown";

const pages = buildGuidePages();
const docs = Object.fromEntries(
  Object.entries(pages).map(([file, html]) => [
    file,
    new DOMParser().parseFromString(html, "text/html"),
  ]),
);
const attr = (doc: Document, selector: string, name: string) =>
  doc.querySelector(selector)?.getAttribute(name) ?? "";
const squash = (text: string) => text.replace(/\s+/g, "");

describe("guide web pages", () => {
  it("publishes an index and one page per category", () => {
    expect(Object.keys(pages)).toEqual([
      "guide.html",
      ...GUIDE_CATEGORIES.map(guidePageFile),
    ]);
  });

  it("puts every section, with its full text, on its category's page", () => {
    for (const category of GUIDE_CATEGORIES) {
      for (const section of category.sections) {
        const el = docs[guidePageFile(category)].getElementById(section.id);
        expect(el?.querySelector("h2")?.textContent, section.id).toBe(
          section.title,
        );
        const text = squash(el?.textContent ?? "");
        for (const line of section.body.split(/\n\s*\n/)) {
          expect(text, section.id).toContain(squash(toPlainText(line)));
        }
      }
    }
  });

  it("gives every page its own title, description, heading and canonical address", () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const [file, doc] of Object.entries(docs)) {
      const description = attr(doc, 'meta[name="description"]', "content");
      titles.add(doc.title);
      descriptions.add(description);
      expect(description.length, file).toBeGreaterThan(50);
      expect(description.length, file).toBeLessThanOrEqual(160);
      expect(doc.querySelectorAll("h1").length, file).toBe(1);
      expect(attr(doc, 'link[rel="canonical"]', "href")).toBe(SITE_URL + file);
    }
    expect(titles.size).toBe(Object.keys(docs).length);
    expect(descriptions.size).toBe(Object.keys(docs).length);
  });

  it("links only to pages and sections that exist", () => {
    for (const [file, doc] of Object.entries(docs)) {
      for (const link of doc.querySelectorAll("a[href]")) {
        const href = link.getAttribute("href") ?? "";
        const url = new URL(href, SITE_URL + file);
        if (!url.href.startsWith(SITE_URL)) continue;
        const target = url.href.slice(SITE_URL.length).split("#")[0];
        if (target === "") continue; // the app
        expect(docs[target], `${file}: ${href}`).toBeDefined();
        const id = url.hash.slice(1);
        if (id)
          expect(
            docs[target].getElementById(id),
            `${file}: ${href}`,
          ).not.toBeNull();
      }
    }
  });

  it("escapes text that looks like HTML", () => {
    for (const [file, html] of Object.entries(pages)) {
      expect(html, file).not.toMatch(/<id>|\{\{/);
    }
  });

  it("lists the app and every page in the sitemap", () => {
    const listed = [...buildSitemap().matchAll(/<loc>(.+?)<\/loc>/g)].map(
      (m) => m[1],
    );
    expect(listed).toEqual([
      SITE_URL,
      ...Object.keys(pages).map((file) => SITE_URL + file),
    ]);
  });
});
