import { useEffect, useRef, useState } from "react";

/**
 * Timing for a short-lived Undo note. While `active` is set the countdown runs,
 * pausing while the pointer or focus is on the note (spread `bind` on it).
 * When it runs out `leaving` turns true for `leaveMs` (time for an exit
 * animation), then `onExpire` is called. A new `active` value starts over.
 */
export function useUndoCountdown(
  active: unknown,
  durationMs: number,
  leaveMs: number,
  onExpire: () => void,
) {
  const on = active !== null && active !== undefined;
  const [leaving, setLeaving] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const remaining = useRef(durationMs);
  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  });

  useEffect(() => {
    remaining.current = durationMs;
    setLeaving(false);
    setHovered(false);
    setFocused(false);
  }, [active, durationMs]);

  useEffect(() => {
    if (!on || paused || leaving) return;
    const started = Date.now();
    const t = setTimeout(() => setLeaving(true), remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current = Math.max(
        0,
        remaining.current - (Date.now() - started),
      );
    };
  }, [on, active, paused, leaving]);

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => expire.current(), leaveMs);
    return () => clearTimeout(t);
  }, [leaving, leaveMs]);

  return {
    leaving,
    paused,
    bind: {
      onMouseEnter: () => setHovered(true),
      onMouseLeave: () => setHovered(false),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    },
  };
}
