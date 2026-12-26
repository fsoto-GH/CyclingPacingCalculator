import { useCallback, useEffect, useState } from "react";

/**
 * The current time, updated each minute and when the page becomes visible
 * again (phones stop timers in the background). `touch` updates it at once,
 * for example after a time is logged.
 */
export function useNow(): { nowMs: number; touch: () => void } {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const touch = useCallback(() => setNowMs(Date.now()), []);
  useEffect(() => {
    const id = setInterval(touch, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") touch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [touch]);
  return { nowMs, touch };
}
