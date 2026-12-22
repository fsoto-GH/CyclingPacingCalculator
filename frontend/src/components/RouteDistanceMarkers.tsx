/**
 * Distance labels and direction arrows along a route, spaced for the current
 * view (see calculator/distanceMarkers.ts). Must live inside a MapContainer.
 * Shared by CourseMap, SplitEndpointMap and TransitSegmentMap.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Marker, useMap } from "react-leaflet";
import type { GpxTrackPoint, UnitSystem } from "../types";
import { interpolateLatLon } from "../calculator/gpxParser";
import {
  computeBearing,
  distanceArrowIcon,
  distanceLabelIcon,
} from "../calculator/mapUtils";
import {
  DEFAULT_MIN_PX,
  layoutDistanceMarkers,
  sampleRoute,
} from "../calculator/distanceMarkers";
import type {
  DistanceMarkerLayout,
  ScreenBox,
} from "../calculator/distanceMarkers";

const EARTH_CIRCUMFERENCE_M = 40075016.686;

const EMPTY: DistanceMarkerLayout = { step: null, labels: [], arrows: [] };

/** Clear space kept around a map control, in pixels. */
const CONTROL_PAD = 4;

/**
 * Screen boxes (map-container pixels) of the controls drawn over the map:
 * Leaflet's own (zoom, attribution) and the host's absolutely positioned
 * overlays beside the map element (button stacks, style picker, floating
 * search bar). Each overlay contributes its buttons, selects, inputs and
 * links rather than its whole box, so the gaps between buttons stay usable.
 */
function controlBoxes(mapEl: HTMLElement): ScreenBox[] {
  const mr = mapEl.getBoundingClientRect();
  const boxes: ScreenBox[] = [];
  const add = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (r.right <= mr.left || r.left >= mr.right) return;
    if (r.bottom <= mr.top || r.top >= mr.bottom) return;
    boxes.push({
      x1: r.left - mr.left - CONTROL_PAD,
      y1: r.top - mr.top - CONTROL_PAD,
      x2: r.right - mr.left + CONTROL_PAD,
      y2: r.bottom - mr.top + CONTROL_PAD,
    });
  };
  mapEl.querySelectorAll(".leaflet-control").forEach(add);
  const host = mapEl.parentElement;
  if (host) {
    for (const child of Array.from(host.children)) {
      if (child === mapEl) continue;
      const pos = getComputedStyle(child).position;
      if (pos !== "absolute" && pos !== "fixed") continue;
      const leaves = child.querySelectorAll(
        "button, select, input, a, [role='button']",
      );
      if (leaves.length > 0) leaves.forEach(add);
      else add(child);
    }
  }
  return boxes;
}

export interface RouteDistanceMarkersProps {
  gpxTrack: GpxTrackPoint[];
  unitSystem: UnitSystem;
  /** Limit markers to part of the course (a split or transit leg). */
  startKm?: number;
  endKm?: number;
  /**
   * Pins the labels should keep clear of. "pin" (default) is a location pin
   * drawn upward from its tip; "dot" is a circle centred on the point.
   */
  avoid?: Array<{ lat: number; lon: number; shape?: "pin" | "dot" }>;
  /** Leaflet pane; omit to use the default marker pane. */
  pane?: string;
  minPx?: number;
}

export default function RouteDistanceMarkers({
  gpxTrack,
  unitSystem,
  startKm,
  endKm,
  avoid,
  pane,
  minPx = DEFAULT_MIN_PX,
}: RouteDistanceMarkersProps) {
  const map = useMap();
  const [layout, setLayout] = useState<DistanceMarkerLayout>(EMPTY);
  const prevStepRef = useRef<number | null>(null);

  const courseEndKm =
    gpxTrack.length > 0 ? gpxTrack[gpxTrack.length - 1].cumDist : 0;
  const rangeStartKm = startKm ?? 0;
  const rangeEndKm = endKm ?? courseEndKm;

  const samples = useMemo(
    () => sampleRoute(gpxTrack, rangeStartKm, rangeEndKm),
    [gpxTrack, rangeStartKm, rangeEndKm],
  );

  // A stable key so a new-but-equal avoid array doesn't re-run the layout.
  const avoidKey = (avoid ?? [])
    .map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.shape ?? ""}`)
    .join(";");
  const avoidRef = useRef(avoid);
  avoidRef.current = avoid;

  // Units change the step series, so the old step means nothing.
  useEffect(() => {
    prevStepRef.current = null;
  }, [unitSystem]);

  useEffect(() => {
    const update = () => {
      let next = EMPTY;
      try {
        const size = map.getSize();
        if (size.x <= 0 || size.y <= 0) return;
        const bounds = map.getBounds().pad(0.15);
        const zoom = map.getZoom();
        const lat = map.getCenter().lat;
        const mPerPx =
          (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) /
          (256 * Math.pow(2, zoom));
        const s = bounds.getSouth();
        const n = bounds.getNorth();
        const w = bounds.getWest();
        const e = bounds.getEast();
        next = layoutDistanceMarkers({
          samples,
          rangeStartKm,
          rangeEndKm,
          courseEndKm,
          unitSystem,
          pxPerKm: 1000 / mPerPx,
          inView: (la, lo) => la >= s && la <= n && lo >= w && lo <= e,
          project: (la, lo) => map.latLngToContainerPoint([la, lo]),
          locate: (km) => interpolateLatLon(gpxTrack, km),
          bearingAt: (km, span) => {
            const a = interpolateLatLon(gpxTrack, km - span);
            const b = interpolateLatLon(gpxTrack, km + span);
            if (!a || !b) return null;
            return computeBearing(a.lat, a.lon, b.lat, b.lon);
          },
          avoid: [
            ...(avoidRef.current ?? []).map((p): ScreenBox => {
              const { x, y } = map.latLngToContainerPoint([p.lat, p.lon]);
              return p.shape === "dot"
                ? { x1: x - 10, y1: y - 10, x2: x + 10, y2: y + 10 }
                : { x1: x - 12, y1: y - 31, x2: x + 12, y2: y + 2 };
            }),
            ...controlBoxes(map.getContainer()),
          ],
          minPx,
          prevStep: prevStepRef.current,
        });
      } catch {
        // getBounds/project can throw while the map is mounting or unmounting
        return;
      }
      prevStepRef.current = next.step;
      setLayout(next);
    };

    update();
    map.on("zoomend moveend resize viewreset load", update);
    return () => {
      map.off("zoomend moveend resize viewreset load", update);
    };
    // avoidKey stands in for avoid (read through avoidRef)
  }, [
    map,
    gpxTrack,
    samples,
    rangeStartKm,
    rangeEndKm,
    courseEndKm,
    unitSystem,
    minPx,
    avoidKey,
  ]);

  return (
    <>
      {layout.labels.map((m) => (
        <Marker
          key={m.key}
          position={[m.lat, m.lon]}
          icon={distanceLabelIcon(m.label, m.dx, m.dy)}
          interactive={false}
          {...(pane ? { pane } : {})}
        />
      ))}
      {layout.arrows.map((m) => (
        <Marker
          key={m.key}
          position={[m.lat, m.lon]}
          icon={distanceArrowIcon(m.bearing)}
          interactive={false}
          {...(pane ? { pane } : {})}
        />
      ))}
    </>
  );
}
