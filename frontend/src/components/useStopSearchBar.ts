/**
 * What the split map and the transit map share around the stop-search bar
 * (NearbySearchBar): the search criteria, recent and saved searches, and the
 * bar's place on the map. Where each map searches stays its own.
 */
import { useContext, useEffect, useState, type RefObject } from "react";
import type { FitBoundsOptions } from "leaflet";
import { AmenityContext, type StopSearchMode } from "../amenityContext";
import { useAppSettings } from "../AppSettingsContext";
import {
  MAX_SAVED,
  sameSearch,
  toggleSaved,
  type RecentStopSearch,
} from "../calculator/recentStopSearches";
import { STOP_CATEGORIES } from "../calculator/stopCategories";
import type { StopSearchPanel } from "../calculator/stopSearchSummary";
import { usePhoneScreen } from "./useExpandedMap";

/** What a search looks for. */
export interface SearchWhat {
  mode: StopSearchMode;
  text: string;
  types: ReadonlySet<string>;
}

/** A search as recent and saved searches keep it, types in picker order. */
export function asStored(what: SearchWhat): RecentStopSearch {
  return what.mode === "text"
    ? { mode: "text", text: what.text.trim() }
    : {
        mode: "types",
        types: STOP_CATEGORIES.map((c) => c.key).filter((k) =>
          what.types.has(k),
        ),
      };
}

/**
 * The shared search criteria. `forceText` is for searches that only work by
 * text (along the split).
 */
export function useStopSearchCriteria({
  forceText = false,
  onSyncError,
}: {
  forceText?: boolean;
  /** Called when saved searches could not be synced to the account. */
  onSyncError: (message: string) => void;
}) {
  const ctx = useContext(AmenityContext);
  const {
    enableServerFunctions,
    enableGooglePlaces,
    userSettings,
    updateUserSettings,
  } = useAppSettings();
  // Text search needs Google Places.
  const canText = enableServerFunctions && enableGooglePlaces;
  const mode: StopSearchMode =
    forceText || (ctx.searchMode === "text" && canText) ? "text" : "types";

  const currentWhat = (): SearchWhat => ({
    mode,
    text: ctx.textQuery,
    types: ctx.selectedTypes,
  });
  const remember = (what: SearchWhat) => ctx.addRecentSearch(asStored(what));

  /** Makes a recent or saved search the bar's criteria; returns it. */
  const applySearch = (r: RecentStopSearch): SearchWhat => {
    const what: SearchWhat =
      r.mode === "text"
        ? { mode: "text", text: r.text ?? "", types: ctx.selectedTypes }
        : { mode: "types", text: ctx.textQuery, types: new Set(r.types) };
    ctx.setSearchMode(r.mode);
    if (r.mode === "text") ctx.setTextQuery(what.text);
    else ctx.setSelectedTypes(new Set(what.types));
    return what;
  };

  // Saved searches live in the user settings, so they follow the account.
  const saved = userSettings.savedStopSearches ?? [];
  const currentStored = asStored(currentWhat());
  const save = (next: RecentStopSearch[]) => {
    updateUserSettings({ savedStopSearches: next }).catch(() =>
      onSyncError(
        "Saved searches could not be synced to your account. They are kept on this device.",
      ),
    );
  };
  const usable = (r: RecentStopSearch) => r.mode === "types" || canText;

  /** The criteria, recent and saved props of NearbySearchBar. */
  const barProps = {
    mode,
    types: ctx.selectedTypes,
    text: ctx.textQuery,
    radiusM: ctx.radiusM,
    onModeChange: ctx.setSearchMode,
    onTypesChange: ctx.setSelectedTypes,
    onTextChange: ctx.setTextQuery,
    onRadiusChange: ctx.setRadiusM,
    canText,
    googlePlaces: enableGooglePlaces,
    recentSearches: ctx.recentSearches.filter(usable),
    onClearRecent: ctx.clearRecentSearches,
    savedSearches: saved.filter(usable),
    currentSaved: saved.some((r) => sameSearch(r, currentStored)),
    savedFull: saved.length >= MAX_SAVED,
    onToggleSave: () => save(toggleSaved(saved, currentStored)),
    onRemoveSaved: (r: RecentStopSearch) =>
      save(saved.filter((x) => !sameSearch(x, r))),
  };

  return {
    ...ctx,
    canText,
    mode,
    currentWhat,
    remember,
    applySearch,
    barProps,
  };
}

/**
 * The bar's open/closed state and its place on the map. On desktop and tablet
 * screens the bar is docked: a strip across the top of the map pane, with the
 * map below it. On phones it floats over the map, and narrow maps (under
 * 600 px) put the collapsed bar at the bottom. `fitOptions` pads a map fit so
 * a floating bar doesn't cover what is fitted.
 */
export function useSearchBarLayout(canvasRef: RefObject<HTMLElement | null>) {
  const [barExpanded, setBarExpanded] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 700,
  );
  const [barPanel, setBarPanel] = useState<StopSearchPanel>(null);
  const [previewRadiusM, setPreviewRadiusM] = useState<number | null>(null);
  const [narrowMap, setNarrowMap] = useState(false);
  const barDocked = !usePhoneScreen();

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) =>
      setNarrowMap(entry.contentRect.width < 600),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [canvasRef]);

  const fitOptions = (): FitBoundsOptions => {
    const canvas = canvasRef.current;
    const bar = canvas?.querySelector(".nsb-anchor > *");
    if (!canvas || !bar || barDocked) return { padding: [20, 20] };
    const c = canvas.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    return b.top - c.top < c.height / 2
      ? {
          paddingTopLeft: [20, b.bottom - c.top + 10],
          paddingBottomRight: [20, 20],
        }
      : {
          paddingTopLeft: [20, 20],
          paddingBottomRight: [20, c.bottom - b.top + 10],
        };
  };

  /** Padding for fitting a search circle, clear of the bar. */
  const circleFitPadding = (): FitBoundsOptions =>
    barDocked
      ? { padding: [10, 10] }
      : {
          paddingTopLeft: [10, narrowMap ? 10 : 100],
          paddingBottomRight: [10, narrowMap ? 50 : 10],
        };

  return {
    barExpanded,
    setBarExpanded,
    barPanel,
    setBarPanel,
    previewRadiusM,
    setPreviewRadiusM,
    narrowMap,
    barDocked,
    fitOptions,
    circleFitPadding,
  };
}
