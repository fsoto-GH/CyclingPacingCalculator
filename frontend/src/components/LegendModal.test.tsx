// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import LegendModal from "./LegendModal";

describe("guide modal", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<LegendModal open={false} onClose={() => {}} />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });

  const body = (id: string) => host.querySelector<HTMLElement>(`#guide-${id}`);

  function search(query: string) {
    const input = host.querySelector<HTMLInputElement>(".legend-search-input")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(input, query);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("keeps collapsed section text in the page, hidden", () => {
    const section = body("weather");
    expect(section).not.toBeNull();
    expect(section!.hidden).toBe(true);
    expect(section!.textContent).toContain("15 minutes");
  });

  it("opens a section when its title is clicked", () => {
    const toggle = host.querySelector<HTMLButtonElement>("#guide-weather-title")!;
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(body("weather")!.hidden).toBe(false);
  });

  it("searches section text and shows only matching sections, opened", () => {
    search("rolling window");
    expect(body("nutrition-settings")?.hidden).toBe(false);
    expect(body("weather")).toBeNull();
    expect(host.querySelector(".guide-search-status")?.textContent).toMatch(/matching section/);
  });

  it("requires every search word to match", () => {
    search("concentration ferry");
    expect(host.querySelector(".guide-search-status")?.textContent).toContain("No results");
  });

  it("links to the plain-text guide", () => {
    expect(host.querySelector(".guide-md-link")?.getAttribute("href")).toBe("./guide.md");
  });
});
