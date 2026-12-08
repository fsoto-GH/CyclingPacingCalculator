import { createContext } from "react";
import { DEFAULT_STOP_TYPES } from "./calculator/stopCategories";

/** What the map search bar looks for: the selected stop types, or a text query. */
export type StopSearchMode = "types" | "text";

interface AmenityContextValue {
  searchMode: StopSearchMode;
  setSearchMode: (v: StopSearchMode) => void;
  selectedTypes: Set<string>;
  textQuery: string;
  radiusM: number;
  setSelectedTypes: (v: Set<string>) => void;
  setTextQuery: (v: string) => void;
  setRadiusM: (v: number) => void;
}

export const AmenityContext = createContext<AmenityContextValue>({
  searchMode: "types",
  setSearchMode: () => {},
  selectedTypes: new Set(DEFAULT_STOP_TYPES),
  textQuery: "",
  radiusM: 1609.34,
  setSelectedTypes: () => {},
  setTextQuery: () => {},
  setRadiusM: () => {},
});
