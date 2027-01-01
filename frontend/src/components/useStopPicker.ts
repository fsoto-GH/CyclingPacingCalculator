import { useEffect, useRef, useState, type RefObject } from "react";
import type { Map as LeafletMap } from "leaflet";
import type { RestStopForm } from "../types";
import type { NearbyAmenity } from "../calculator/nearbyStops";
import {
  applyAmenityAsStop,
  needsHoursConfirm,
  replacedStopName,
  type CurrentStop,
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
  /** The stop as set now: choosing a different place asks first. */
  current?: (CurrentStop & Pick<RestStopForm, "alt">) | null;
  /** The stop in a sentence, e.g. "rest stop". */
  noun?: string;
}

/** Why a pick waits on a question: hours unknown, or a stop replaced. */
export interface StopPickQuestion {
  stop: NearbyAmenity;
  hoursUnknown: boolean;
  /** The stop it would replace, and what kind of stop that is. */
  replaces: { name: string; noun: string } | null;
}

/** The question a pick needs answered first, or null to go straight ahead. */
export function stopPickQuestion(
  a: NearbyAmenity,
  target: Pick<StopTarget, "current" | "noun" | "popupLabel"> | undefined,
): StopPickQuestion | null {
  const hoursUnknown = needsHoursConfirm(a);
  const name = target ? replacedStopName(target.current, a) : null;
  const replaces = name
    ? { name, noun: target?.noun ?? target!.popupLabel.toLowerCase() }
    : null;
  return hoursUnknown || replaces ? { stop: a, hoursUnknown, replaces } : null;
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
  const [confirm, setConfirm] = useState<
    (StopPickQuestion & { target: StopTarget["key"] }) | null
  >(null);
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

  // Ticks the list button only once the stop is really set, so a pick
  // cancelled at the question shows no ✓.
  function apply(a: NearbyAmenity, key: StopTarget["key"]) {
    const target = targets.find((t) => t.key === key);
    if (!target || !Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return;
    if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    setFlash({ id: a.id, target: key });
    flashTimer.current = setTimeout(() => setFlash(null), 1500);
    mapRef.current?.flyTo([a.lat, a.lon], 14, { animate: false });
    applyAmenityAsStop(a, target.current, target.select);
  }

  function pick(a: NearbyAmenity, key: StopTarget["key"]) {
    mapRef.current?.closePopup();
    const question = stopPickQuestion(
      a,
      targets.find((t) => t.key === key),
    );
    if (question) setConfirm({ ...question, target: key });
    else apply(a, key);
  }

  return {
    pick,
    /** True right after this result was set as this target (after any question). */
    flashed: (id: number, key: StopTarget["key"]) =>
      flash?.id === id && flash.target === key,
    /** The question a pick is waiting on (hours unknown, or it replaces a stop). */
    question: confirm as StopPickQuestion | null,
    useAnyway: () => {
      if (confirm) apply(confirm.stop, confirm.target);
      setConfirm(null);
    },
    cancelConfirm: () => setConfirm(null),
  };
}
