import { useEffect, useRef, useState, type RefObject } from "react";
import type { Map as LeafletMap } from "leaflet";
import type { RestStopForm } from "../types";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import {
  applyAmenityAsStop,
  needsHoursConfirm,
} from "../calculator/stopResultFormat";

/**
 * A stop a search result can be used as. The split map offers its rest stop
 * and, when the split has one, its intermediate stop; the transit map offers
 * the transit segment's rest stop.
 */
export interface StopTarget {
  key: "main" | "intermediate";
  /** Short button label in the results list. */
  label: string;
  /** Button label in a result's map popup. */
  popupLabel: string;
  /** Font Awesome icon class for the popup button. */
  icon: string;
  select: (patch: Partial<RestStopForm>) => void;
}

/**
 * Choosing a search result as one of the map's stops: flies the map to it,
 * asks first when its hours are unknown, and briefly ticks the list button
 * that was used.
 */
export function useStopPicker(
  targets: StopTarget[],
  mapRef: RefObject<LeafletMap | null>,
) {
  const [confirm, setConfirm] = useState<{
    stop: NearbyAmenity;
    target: StopTarget["key"];
  } | null>(null);
  const [flash, setFlash] = useState<{
    id: number;
    target: StopTarget["key"];
  } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    },
    [],
  );

  function apply(a: NearbyAmenity, key: StopTarget["key"]) {
    const target = targets.find((t) => t.key === key);
    if (!target || !Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return;
    mapRef.current?.flyTo([a.lat, a.lon], 14, { animate: false });
    applyAmenityAsStop(a, target.select);
  }

  function pick(a: NearbyAmenity, key: StopTarget["key"]) {
    mapRef.current?.closePopup();
    if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    setFlash({ id: a.id, target: key });
    flashTimer.current = setTimeout(() => setFlash(null), 1500);
    if (needsHoursConfirm(a)) setConfirm({ stop: a, target: key });
    else apply(a, key);
  }

  return {
    pick,
    /** True right after this result was used as this target from the list. */
    flashed: (id: number, key: StopTarget["key"]) =>
      flash?.id === id && flash.target === key,
    /** The result waiting on the hours-unknown question, if any. */
    confirmStop: confirm?.stop ?? null,
    useAnyway: () => {
      if (confirm) apply(confirm.stop, confirm.target);
      setConfirm(null);
    },
    cancelConfirm: () => setConfirm(null),
  };
}
