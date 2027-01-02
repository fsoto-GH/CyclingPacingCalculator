// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_RECENT,
  RECENT_KEY,
  MAX_SAVED,
  addRecent,
  normalizeSavedSearches,
  toggleSaved,
  loadBarState,
  loadRecent,
  saveBarState,
  saveRecent,
} from "./recentStopSearches";

beforeEach(() => localStorage.clear());

describe("addRecent", () => {
  it("puts the newest first and drops an earlier copy, ignoring case and spaces", () => {
    let list = addRecent([], { mode: "text", text: "Walmart" });
    list = addRecent(list, { mode: "text", text: "Casey's" });
    list = addRecent(list, { mode: "text", text: " walmart " });
    expect(list).toEqual([
      { mode: "text", text: "walmart" },
      { mode: "text", text: "Casey's" },
    ]);
  });

  it("treats the same stop types in any order as one search", () => {
    let list = addRecent([], { mode: "types", types: ["fuel", "cafe"] });
    list = addRecent(list, { mode: "types", types: ["cafe", "fuel"] });
    expect(list).toHaveLength(1);
  });

  it(`keeps at most ${MAX_RECENT}`, () => {
    let list = addRecent([], { mode: "text", text: "a" });
    for (let i = 0; i < 12; i++)
      list = addRecent(list, { mode: "text", text: `q${i}` });
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0].text).toBe("q11");
  });

  it("skips empty searches", () => {
    expect(addRecent([], { mode: "text", text: "  " })).toEqual([]);
    expect(addRecent([], { mode: "types", types: [] })).toEqual([]);
  });
});

describe("storage", () => {
  it("round-trips recent searches and drops bad entries", () => {
    saveRecent([{ mode: "text", text: "Kwik Trip" }]);
    expect(loadRecent()).toEqual([{ mode: "text", text: "Kwik Trip" }]);
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([
        { mode: "types", types: ["nope"] },
        { mode: "text", text: "ok" },
        5,
      ]),
    );
    expect(loadRecent()).toEqual([{ mode: "text", text: "ok" }]);
    localStorage.setItem(RECENT_KEY, "{not json");
    expect(loadRecent()).toEqual([]);
  });

  it("clears storage when the list is empty", () => {
    saveRecent([{ mode: "text", text: "x" }]);
    saveRecent([]);
    expect(localStorage.getItem(RECENT_KEY)).toBeNull();
  });

  it("remembers the bar's mode and text", () => {
    expect(loadBarState()).toEqual({ mode: "types", text: "" });
    saveBarState({ mode: "text", text: "Walmart" });
    expect(loadBarState()).toEqual({ mode: "text", text: "Walmart" });
  });
});

describe("saved searches", () => {
  it("toggles a search in and out, matching case-insensitively", () => {
    let list = toggleSaved([], { mode: "text", text: " Walmart " });
    expect(list).toEqual([{ mode: "text", text: "Walmart" }]);
    list = toggleSaved(list, { mode: "text", text: "walmart" });
    expect(list).toEqual([]);
  });

  it(`stops at ${MAX_SAVED}`, () => {
    let list = toggleSaved([], { mode: "text", text: "q0" });
    for (let i = 1; i < 20; i++)
      list = toggleSaved(list, { mode: "text", text: `q${i}` });
    expect(list).toHaveLength(MAX_SAVED);
    expect(list[list.length - 1].text).toBe(`q${MAX_SAVED - 1}`);
  });

  it("keeps only valid entries from settings", () => {
    expect(normalizeSavedSearches(undefined)).toBeUndefined();
    expect(
      normalizeSavedSearches([
        { mode: "types", types: ["fuel"] },
        { mode: "text" },
        null,
      ]),
    ).toEqual([{ mode: "types", types: ["fuel"] }]);
  });
});
