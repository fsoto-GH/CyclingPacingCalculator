import { createContext } from "react";
import { DEFAULT_STOP_TYPES } from "./calculator/stopCategories";

interface AmenityContextValue {
  selectedTypes: Set<string>;
  textQuery: string;
  radiusM: number;
  setSelectedTypes: (v: Set<string>) => void;
  setTextQuery: (v: string) => void;
  setRadiusM: (v: number) => void;
}

export const AmenityContext = createContext<AmenityContextValue>({
  selectedTypes: new Set(DEFAULT_STOP_TYPES),
  textQuery: "",
  radiusM: 1609.34,
  setSelectedTypes: () => {},
  setTextQuery: () => {},
  setRadiusM: () => {},
});
