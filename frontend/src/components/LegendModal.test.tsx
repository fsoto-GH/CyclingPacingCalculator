// @vitest-environment happy-dom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import LegendModal from "./LegendModal";

describe("guide modal", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<LegendModal open={false} onClose={() => {}} />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
  });

  const body = (id: string) => host.querySelector<HTMLElement>(`#guide-${id}`);
  const click = (selector: string) => {
    const el = host.querySelector<HTMLElement>(selector);
    expect(el).not.toBeNull();
    act(() => el!.click());
  };

  function search(query: string) {
    const input = host.querySelector<HTMLInputElement>(".legend-search-input")!;
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setValue.call(input, query);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("opens on the overview, with every section in the page but hidden", () => {
    expect(host.querySelector(".guide-home")).not.toBeNull();
    const section = body("weather");
    expect(section).not.toBeNull();
    expect(section!.hidden).toBe(true);
    expect(section!.textContent).toContain("15 minutes");
  });

  it("shows one section when its topic is picked", () => {
    click("#guide-nav-weather");
    expect(body("weather")!.hidden).toBe(false);
    expect(
      host.querySelectorAll("article.guide-article:not([hidden])"),
    ).toHaveLength(1);
    expect(
      host.querySelector("#guide-nav-weather")!.getAttribute("aria-current"),
    ).toBe("page");
    expect(host.querySelector(".guide-home")).toBeNull();
  });

  it("steps through sections with Previous and Next", () => {
    click("#guide-nav-how-it-works");
    expect(host.querySelector(".guide-pager-label")?.textContent).toBe(
      "Next ›",
    );
    click(".guide-pager-btn--next");
    expect(body("how-it-works")!.hidden).toBe(true);
    expect(
      host.querySelectorAll("article.guide-article:not([hidden])"),
    ).toHaveLength(1);
    const shown = host.querySelector<HTMLElement>(
      "article.guide-article:not([hidden])",
    )!;
    click(".guide-pager-btn");
    expect(shown.hidden).toBe(true);
    expect(body("how-it-works")!.hidden).toBe(false);
  });

  it("lists matching sections with snippets, and opens one", () => {
    search("rolling window");
    expect(host.querySelector(".guide-search-status")?.textContent).toMatch(
      /matching section/,
    );
    const results = [
      ...host.querySelectorAll<HTMLButtonElement>(".guide-result"),
    ];
    const result = results.find((r) =>
      r.textContent?.includes("Fueling & Sweat Settings"),
    );
    expect(result).toBeDefined();
    expect(result!.querySelector("mark")?.textContent?.toLowerCase()).toMatch(
      /rolling|window/,
    );
    expect(
      results.some(
        (r) =>
          r.querySelector(".guide-result-title")?.textContent === "Weather",
      ),
    ).toBe(false);
    act(() => result!.click());
    expect(body("nutrition-settings")!.hidden).toBe(false);
    expect(host.querySelector(".guide-results")).toBeNull();
    click(".guide-back-results");
    expect(host.querySelector(".guide-results")).not.toBeNull();
  });

  it("requires every search word to match", () => {
    search("concentration ferry");
    expect(host.querySelector(".guide-search-status")?.textContent).toContain(
      "No results",
    );
  });

  it("links to the plain-text guide", () => {
    expect(host.querySelector(".guide-md-link")?.getAttribute("href")).toBe(
      "./guide.md",
    );
  });

  it("follows links to other sections without leaving the Guide", () => {
    click("#guide-nav-term-transit");
    const link = host.querySelector<HTMLAnchorElement>(
      "#guide-term-transit a[href='#guide/transit-segments']",
    );
    expect(link).not.toBeNull();
    act(() => link!.click());
    expect(body("transit-segments")!.hidden).toBe(false);
    expect(window.location.hash).not.toBe("#guide/transit-segments");
  });

  it("shows the section its section prop names", () => {
    act(() =>
      root.render(
        <LegendModal open={false} onClose={() => {}} section="weather" />,
      ),
    );
    expect(body("weather")!.hidden).toBe(false);
  });

  describe("reopening", () => {
    /** The page on screen: a section's article id, or "home". */
    const visible = () =>
      host.querySelector("article.guide-article:not([hidden])")?.id ??
      (host.querySelector(".guide-home") ? "home" : null);

    /** Records the page at every commit, as the browser would paint it. */
    function setup() {
      const seen: (string | null)[] = [];
      function Probe() {
        useLayoutEffect(() => {
          seen.push(visible());
        });
        return null;
      }
      const show = (open: boolean, section: string | null) =>
        act(() =>
          root.render(
            <>
              <LegendModal open={open} onClose={() => {}} section={section} />
              <Probe />
            </>,
          ),
        );
      return { seen, show };
    }

    it("keeps the section while closed, so reopening draws no other page first", () => {
      const { seen, show } = setup();
      show(true, "weather");
      // Closing clears the URL's section.
      show(false, null);
      expect(visible()).toBe("guide-weather");
      seen.length = 0;
      show(true, "weather");
      expect(seen).toEqual(["guide-weather"]);
    });

    it("opens straight on a different section named while it was closed", () => {
      const { seen, show } = setup();
      show(true, "weather");
      show(false, null);
      seen.length = 0;
      show(true, "transit-segments");
      expect(seen).toEqual(["guide-transit-segments"]);
      expect(
        host
          .querySelector("#guide-nav-transit-segments")!
          .getAttribute("aria-current"),
      ).toBe("page");
    });

    it("opens on the overview when the URL names it", () => {
      const { show } = setup();
      show(true, "weather");
      show(false, null);
      show(true, null);
      expect(visible()).toBe("home");
    });
  });
});
