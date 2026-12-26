import { useCallback, useState } from "react";
import { useAppSettings } from "../AppSettingsContext";
import {
  GOOGLE_TILE_LAYER_KEYS,
  type MapTileLayerKey,
} from "../calculator/mapTileLayers";

/**
 * A map's style: the one picked on that map, or else the rider's default.
 * Worked out on each render, because the account's settings and its Google Maps
 * flag can arrive after the map is on screen. Google styles need that flag.
 */
export function useMapStyle(): [
  MapTileLayerKey,
  (style: MapTileLayerKey) => void,
] {
  const { enableGoogleMaps, userSettings } = useAppSettings();
  const [picked, setPicked] = useState<MapTileLayerKey | null>(null);
  const style = picked ?? userSettings.defaultMapStyle ?? "osm";
  const pick = useCallback((next: MapTileLayerKey) => setPicked(next), []);
  return [
    GOOGLE_TILE_LAYER_KEYS.has(style) && !enableGoogleMaps ? "osm" : style,
    pick,
  ];
}
