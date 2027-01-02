// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NearbySearchBar from "./NearbySearchBar";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

type Props = React.ComponentProps<typeof NearbySearchBar>;

function show(over: Partial<Props> = {}) {
  const props: Props = {
    unitSystem: "imperial",
    mode: "types",
    types: new Set(["fuel"]),
    text: "",
    radiusM: 1609.34,
    where: "around",
    anchorLabel: "split end",
    onModeChange: vi.fn(),
    onTypesChange: vi.fn(),
    onTextChange: vi.fn(),
    onRadiusChange: vi.fn(),
    onWhereChange: vi.fn(),
    canText: true,
    canAlong: true,
    googlePlaces: true,
    loading: false,
    expanded: true,
    onExpandedChange: vi.fn(),
    panel: null,
    onPanelChange: vi.fn(),
    narrow: false,
    onSearch: vi.fn(),
    onPreviewRadius: vi.fn(),
    anchorOptions: [
      { kind: "end", label: "Split end", detail: "mi 52.3", available: true },
      { kind: "rest", label: "Rest stop", detail: "Shell", available: true },
      {
        kind: "intermediate",
        label: "Intermediate stop",
        detail: "not set",
        available: false,
      },
    ],
    anchorKind: "end",
    onAnchorChange: vi.fn(),
    alongOptions: [
      {
        kind: "end",
        label: "Whole split",
        detail: "mi 0.0 → end",
        available: true,
      },
      {
        kind: "intermediate",
        label: "Intermediate stop",
        detail: "mi 30.1",
        available: true,
      },
    ],
    alongKind: "end",
    onPickPoint: vi.fn(),
    recentSearches: [],
    onRecent: vi.fn(),
    onClearRecent: vi.fn(),
    savedSearches: [],
    currentSaved: false,
    savedFull: false,
    onToggleSave: vi.fn(),
    onRemoveSaved: vi.fn(),
    ...over,
  };
  act(() => root.render(<NearbySearchBar {...props} />));
  return props;
}

function button(text: string): HTMLButtonElement {
  const b = [...host.querySelectorAll("button")].find((x) =>
    x.textContent?.includes(text),
  );
  if (!b) throw new Error(`no button ${text}`);
  return b;
}

describe("NearbySearchBar", () => {
  it("collapses to a pill that names the search", () => {
    const p = show({ expanded: false });
    const pill = host.querySelector<HTMLButtonElement>(".nsb-pill")!;
    expect(pill.textContent).toContain("Gas Station · 1 mi around split end");
    act(() => pill.click());
    expect(p.onExpandedChange).toHaveBeenCalledWith(true);
  });

  it("searches with the picked stop types", () => {
    const p = show();
    act(() => button("Search").click());
    expect(p.onSearch).toHaveBeenCalled();
    expect(button("Around split end").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("needs text before a text search", () => {
    show({ mode: "text", text: "  " });
    expect(button("Search").disabled).toBe(true);
  });

  it("searches on Enter in the text box", () => {
    const p = show({ mode: "text", text: "Walmart" });
    const input = host.querySelector("input")!;
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(p.onSearch).toHaveBeenCalled();
  });

  it("along the split, searches by text with no radius", () => {
    show({ mode: "text", text: "Walmart", where: "along" });
    expect(button("Stop types").disabled).toBe(true);
    expect(host.querySelector(".nsb-radius-btn")).toBeNull();
  });

  it("names the stretch an along search covers", () => {
    show({ mode: "text", text: "Walmart", where: "along" });
    expect(button("Along").textContent).toBe("Along this split");
    show({
      mode: "text",
      text: "Walmart",
      where: "along",
      anchorLabel: "mi 50.0",
      alongLabel: "mi 50.0 → end",
    });
    expect(button("Along").textContent).toBe("Along mi 50.0 → end");
  });

  it("without Google Places, offers stop types around the point only", () => {
    show({ canText: false, canAlong: false });
    expect(host.textContent).not.toContain("Text");
    expect(host.textContent).not.toContain("Along this split");
    expect(button("Around split end")).toBeTruthy();
  });

  it("previews a radius under the pointer and picks it", () => {
    const p = show({ panel: "radius" });
    const two = [
      ...host.querySelectorAll<HTMLButtonElement>(".nsb-radius-option"),
    ].find((b) => b.textContent?.startsWith("2 mi"))!;
    act(() => {
      two.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      two.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(p.onPreviewRadius).toHaveBeenCalledWith(2 * 1609.34);
    act(() => two.click());
    expect(p.onRadiusChange).toHaveBeenCalledWith(2 * 1609.34);
    expect(p.onPanelChange).toHaveBeenCalledWith(null);
  });

  it("opens the search-point menu from Around", () => {
    const p = show();
    act(() => button("Around split end").click());
    expect(p.onPanelChange).toHaveBeenCalledWith("anchor");
  });

  it("lists the search points, with unset stops disabled", () => {
    const p = show({ panel: "anchor" });
    const options = [
      ...host.querySelectorAll<HTMLButtonElement>(".nsb-anchor-option"),
    ];
    expect(options.map((o) => o.textContent)).toEqual([
      "✓ Split endmi 52.3",
      "Rest stopShell",
      "Intermediate stopnot set",
      " Pick a point on the route…",
    ]);
    expect(options[2].disabled).toBe(true);
    act(() => options[1].click());
    expect(p.onAnchorChange).toHaveBeenCalledWith("rest");
    act(() => options[3].click());
    expect(p.onPickPoint).toHaveBeenCalled();
  });

  it("opens a start-point menu from Along, before any search", () => {
    const p = show({ mode: "text", text: "", where: "along" });
    act(() => button("Along this split").click());
    expect(p.onPanelChange).toHaveBeenCalledWith("anchor");
    expect(p.onWhereChange).not.toHaveBeenCalled();
    expect(p.onSearch).not.toHaveBeenCalled();
  });

  it("lists where an along search can start", () => {
    const p = show({ mode: "text", text: "", where: "along", panel: "anchor" });
    expect(host.querySelector(".nsb-panel-title")?.textContent).toBe(
      "Search along from",
    );
    const options = [
      ...host.querySelectorAll<HTMLButtonElement>(".nsb-anchor-option"),
    ];
    expect(options.map((o) => o.textContent)).toEqual([
      "✓ Whole splitmi 0.0 → end",
      "Intermediate stopmi 30.1",
      " Pick a point on the route…",
    ]);
    act(() => options[1].click());
    expect(p.onAnchorChange).toHaveBeenCalledWith("intermediate");
    act(() => options[2].click());
    expect(p.onPickPoint).toHaveBeenCalled();
  });

  it("focuses and highlights the text box when asked to", () => {
    show({ mode: "text", text: "", where: "along" });
    const input = host.querySelector("input")!;
    expect(document.activeElement).not.toBe(input);
    show({ mode: "text", text: "", where: "along", focusTextRequest: 1 });
    expect(document.activeElement).toBe(input);
    expect(host.querySelector(".nsb-text--glow")).not.toBeNull();
  });

  it("switches back to Around from along the split", () => {
    const p = show({ mode: "text", text: "Walmart", where: "along" });
    act(() => button("Around split end").click());
    expect(p.onWhereChange).toHaveBeenCalledWith("around");
    expect(p.onPanelChange).not.toHaveBeenCalledWith("anchor");
  });

  it("runs and clears recent searches", () => {
    const p = show({
      recentSearches: [
        { mode: "text", text: "Walmart" },
        { mode: "types", types: ["fuel", "cafe"] },
      ],
    });
    const chips = [
      ...host.querySelectorAll<HTMLButtonElement>(".nsb-recent-chip"),
    ];
    expect(chips.map((c) => c.textContent)).toEqual([
      "Walmart",
      "Gas Station, Café",
    ]);
    act(() => chips[1].click());
    expect(p.onRecent).toHaveBeenCalledWith({
      mode: "types",
      types: ["fuel", "cafe"],
    });
    act(() => button("Clear").click());
    expect(p.onClearRecent).toHaveBeenCalled();
  });

  it("hides recent searches while a panel is open", () => {
    show({
      panel: "radius",
      recentSearches: [{ mode: "text", text: "Walmart" }],
    });
    expect(host.querySelector(".nsb-recent-chip")).toBeNull();
  });

  it("saves the current search with the star", () => {
    const p = show();
    const star = host.querySelector<HTMLButtonElement>(".nsb-save-btn")!;
    expect(star.getAttribute("aria-pressed")).toBe("false");
    act(() => star.click());
    expect(p.onToggleSave).toHaveBeenCalled();
  });

  it("cannot save an empty search or past the limit", () => {
    show({ mode: "text", text: "" });
    expect(
      host.querySelector<HTMLButtonElement>(".nsb-save-btn")!.disabled,
    ).toBe(true);
    show({ savedFull: true });
    expect(
      host.querySelector<HTMLButtonElement>(".nsb-save-btn")!.disabled,
    ).toBe(true);
    show({ savedFull: true, currentSaved: true });
    expect(
      host.querySelector<HTMLButtonElement>(".nsb-save-btn")!.disabled,
    ).toBe(false);
  });

  it("lists saved searches first, without repeating them under Recent", () => {
    const walmart = { mode: "text" as const, text: "Walmart" };
    const p = show({
      savedSearches: [walmart],
      recentSearches: [
        { mode: "text", text: "walmart" },
        { mode: "text", text: "Casey's" },
      ],
    });
    const groups = [...host.querySelectorAll(".nsb-chip-group")];
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual([
      "Saved searches",
      "Recent searches",
    ]);
    expect(groups[1].textContent).not.toContain("walmart");
    act(() =>
      host.querySelector<HTMLButtonElement>(".nsb-saved-remove")!.click(),
    );
    expect(p.onRemoveSaved).toHaveBeenCalledWith(walmart);
  });
});
