import { useCallback, useState } from "react";

/** How the split map colours its route; shared by every split map and kept between visits. */
export type RouteColourMode = "plain" | "surface" | "road";

const MODE_KEY = "split_map_route_colour_v1";

function readMode(): RouteColourMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === "surface" || v === "road") return v;
  } catch {
    /* storage unavailable */
  }
  return "plain";
}

export function useRouteColourMode(): [
  RouteColourMode,
  (m: RouteColourMode) => void,
] {
  const [mode, setMode] = useState<RouteColourMode>(readMode);
  const set = useCallback((m: RouteColourMode) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* storage unavailable */
    }
  }, []);
  return [mode, set];
}
