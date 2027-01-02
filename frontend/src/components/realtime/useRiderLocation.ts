import { useCallback, useEffect, useRef, useState } from "react";
import type { Fix } from "./riderPlace";

/** Off, one position for each tap, or kept up to date. */
export type LocationMode = "off" | "once" | "follow";

const BLOCKED =
  "Location is blocked for this site. Allow it in your browser's settings, then try again.";
const NOT_FOUND = "Couldn't find your position. Try again with a clear sky.";
/** GPS only knows a direction while moving at least this fast, in m/s. */
const MOVING = 1.5;
/** The compass is shown in steps, so the arrow doesn't shiver. */
const COMPASS_STEP = 10;

/** iPhones have a compass reading of their own, and ask before giving it. */
type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };
type AskingEvent = { requestPermission?: () => Promise<string> };

function compassHeading(e: CompassEvent): number | null {
  const north =
    e.webkitCompassHeading ??
    (e.absolute && e.alpha !== null ? 360 - e.alpha : null);
  if (north === null || Number.isNaN(north)) return null;
  // Both are for the phone held upright.
  const turned = window.screen.orientation?.angle ?? 0;
  const deg = Math.round((north + turned) / COMPASS_STEP) * COMPASS_STEP;
  return ((deg % 360) + 360) % 360;
}

/**
 * The rider's position, asked for only when they tap. It stays in this
 * component: nothing is sent or stored. Following ends with the component,
 * and when the page is hidden, as on a locked phone.
 */
export function useRiderLocation() {
  const [mode, setMode] = useState<LocationMode>("off");
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsHeading, setGpsHeading] = useState<number | null>(null);
  const [compass, setCompass] = useState<number | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Goes up to ignore an answer that comes after the mode changed. */
  const asked = useRef(0);
  const found = useRef(false);

  const take = useCallback(({ coords, timestamp }: GeolocationPosition) => {
    found.current = true;
    setFix({
      lat: coords.latitude,
      lon: coords.longitude,
      accuracyM: coords.accuracy,
      at: timestamp,
    });
    const { heading, speed } = coords;
    setGpsHeading(
      heading !== null && !Number.isNaN(heading) && (speed ?? 0) >= MOVING
        ? heading
        : null,
    );
    setWaiting(false);
    setError(null);
  }, []);

  const stop = useCallback(() => {
    asked.current++;
    found.current = false;
    setMode("off");
    setFix(null);
    setGpsHeading(null);
    setWaiting(false);
    setError(null);
  }, []);

  const fail = useCallback(
    (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        stop();
        setError(BLOCKED);
        return;
      }
      // Following keeps trying.
      setWaiting(false);
      setMode((m) => (m === "once" && !found.current ? "off" : m));
      setError(NOT_FOUND);
    },
    [stop],
  );

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setError("This browser can't give your position.");
      return;
    }
    const ask = ++asked.current;
    setMode("once");
    setWaiting(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (p) => ask === asked.current && take(p),
      (e) => ask === asked.current && fail(e),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 },
    );
  }, [take, fail]);

  const follow = useCallback(() => {
    asked.current++;
    setMode("follow");
    setWaiting(true);
    setError(null);
    // iPhones only ask about the compass during a tap. Without it there is
    // still the direction of travel.
    const asking = window.DeviceOrientationEvent as AskingEvent | undefined;
    asking?.requestPermission?.().catch(() => {});
  }, []);

  useEffect(() => {
    if (mode !== "follow") return;
    const watch = navigator.geolocation.watchPosition(take, fail, {
      enableHighAccuracy: true,
      timeout: 30_000,
      maximumAge: 1_000,
    });

    const onTurn = (e: Event) => {
      const heading = compassHeading(e as CompassEvent);
      if (heading !== null) setCompass(heading);
    };
    window.addEventListener("deviceorientation", onTurn);
    window.addEventListener("deviceorientationabsolute", onTurn);

    // Keeps the screen on, where the browser can.
    let live = true;
    let lock: { release(): Promise<void> } | null = null;
    navigator.wakeLock?.request("screen").then(
      (l) => {
        if (live) lock = l;
        else void l.release();
      },
      () => {},
    );

    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      // The last position stays, with its age.
      setMode(found.current ? "once" : "off");
      setWaiting(false);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      live = false;
      navigator.geolocation.clearWatch(watch);
      window.removeEventListener("deviceorientation", onTurn);
      window.removeEventListener("deviceorientationabsolute", onTurn);
      document.removeEventListener("visibilitychange", onHide);
      void lock?.release().catch(() => {});
      setCompass(null);
    };
  }, [mode, take, fail]);

  // An answer after the map is closed is ignored.
  useEffect(() => () => void asked.current++, []);

  return {
    mode,
    fix,
    /** Where the rider is heading or facing, in degrees, if known. */
    heading: gpsHeading ?? compass,
    waiting,
    error,
    locate,
    follow,
    stop,
  };
}
