import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { DEFAULT_STOP_TYPES } from "./calculator/stopCategories";
import {
  addRecent,
  loadBarState,
  loadRecent,
  saveBarState,
  saveRecent,
  type RecentStopSearch,
} from "./calculator/recentStopSearches";
import { AmenityContext, type StopSearchMode } from "./amenityContext";
import { loadSettingsFromStorage } from "./userSettings";

export function AmenityProvider({ children }: { children: ReactNode }) {
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(() => {
    const saved = loadSettingsFromStorage().stopTypes;
    return saved && saved.length > 0
      ? new Set(saved)
      : new Set(DEFAULT_STOP_TYPES);
  });
  // The bar's mode and text are remembered on this device.
  const [searchMode, setSearchMode] = useState<StopSearchMode>(
    () => loadBarState().mode,
  );
  const [textQuery, setTextQuery] = useState(() => loadBarState().text);
  const [radiusM, setRadiusM] = useState(
    () => loadSettingsFromStorage().stopRadiusM ?? 1609.34,
  );
  const [recentSearches, setRecentSearches] =
    useState<RecentStopSearch[]>(loadRecent);

  useEffect(() => {
    saveBarState({ mode: searchMode, text: textQuery });
  }, [searchMode, textQuery]);

  const addRecentSearch = useCallback((s: RecentStopSearch) => {
    setRecentSearches((list) => {
      const next = addRecent(list, s);
      saveRecent(next);
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    saveRecent([]);
    setRecentSearches([]);
  }, []);

  return (
    <AmenityContext.Provider
      value={{
        searchMode,
        setSearchMode,
        selectedTypes,
        textQuery,
        radiusM,
        setSelectedTypes,
        setTextQuery,
        setRadiusM,
        recentSearches,
        addRecentSearch,
        clearRecentSearches,
      }}
    >
      {children}
    </AmenityContext.Provider>
  );
}
