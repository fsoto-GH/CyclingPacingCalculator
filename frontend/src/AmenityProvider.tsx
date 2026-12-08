import { useState } from "react";
import type { ReactNode } from "react";
import { DEFAULT_STOP_TYPES } from "./calculator/stopCategories";
import { AmenityContext, type StopSearchMode } from "./amenityContext";
import { loadSettingsFromStorage } from "./userSettings";

export function AmenityProvider({ children }: { children: ReactNode }) {
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(() => {
    const saved = loadSettingsFromStorage().stopTypes;
    return saved && saved.length > 0 ? new Set(saved) : new Set(DEFAULT_STOP_TYPES);
  });
  const [searchMode, setSearchMode] = useState<StopSearchMode>("types");
  const [textQuery, setTextQuery] = useState("");
  const [radiusM, setRadiusM] = useState(
    () => loadSettingsFromStorage().stopRadiusM ?? 1609.34,
  );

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
      }}
    >
      {children}
    </AmenityContext.Provider>
  );
}
