import type { StopSearchMode } from "../amenityContext";
import { STOP_CATEGORY_BY_KEY } from "./stopCategories";

/**
 * Recent stop searches and the bar's own text and mode, kept on this device
 * only. A recent search records what was looked for, not where: the search
 * point belongs to each split.
 */
export interface RecentStopSearch {
  mode: StopSearchMode;
  /** The text searched for, when mode is "text". */
  text?: string;
  /** The stop types searched for, in picker order, when mode is "types". */
  types?: string[];
}

export const RECENT_KEY = "nearby_recent_v1";
export const BAR_STATE_KEY = "nearby_search_v1";
export const MAX_RECENT = 8;

function recentKey(r: RecentStopSearch): string {
  return r.mode === "text"
    ? `text:${(r.text ?? "").trim().toLowerCase()}`
    : `types:${[...(r.types ?? [])].sort().join(",")}`;
}

function isValid(r: unknown): r is RecentStopSearch {
  if (!r || typeof r !== "object") return false;
  const x = r as RecentStopSearch;
  if (x.mode === "text") return typeof x.text === "string" && x.text.trim() !== "";
  return (
    x.mode === "types" &&
    Array.isArray(x.types) &&
    x.types.length > 0 &&
    x.types.every((t) => typeof t === "string" && t in STOP_CATEGORY_BY_KEY)
  );
}

/** Puts a search first, drops an earlier copy of it, and keeps MAX_RECENT. */
export function addRecent(
  list: readonly RecentStopSearch[],
  search: RecentStopSearch,
): RecentStopSearch[] {
  const entry: RecentStopSearch =
    search.mode === "text"
      ? { mode: "text", text: (search.text ?? "").trim() }
      : { mode: "types", types: [...(search.types ?? [])] };
  if (!isValid(entry)) return [...list];
  const key = recentKey(entry);
  return [entry, ...list.filter((r) => recentKey(r) !== key)].slice(
    0,
    MAX_RECENT,
  );
}

export function loadRecent(): RecentStopSearch[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isValid).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function saveRecent(list: readonly RecentStopSearch[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(RECENT_KEY);
    else localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable: recent searches last for this visit only.
  }
}

export interface StopSearchBarState {
  mode: StopSearchMode;
  text: string;
}

export function loadBarState(): StopSearchBarState {
  try {
    const raw = JSON.parse(localStorage.getItem(BAR_STATE_KEY) ?? "{}");
    return {
      mode: raw?.mode === "text" ? "text" : "types",
      text: typeof raw?.text === "string" ? raw.text : "",
    };
  } catch {
    return { mode: "types", text: "" };
  }
}

export function saveBarState(state: StopSearchBarState): void {
  try {
    localStorage.setItem(BAR_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable: the bar starts fresh next visit.
  }
}
