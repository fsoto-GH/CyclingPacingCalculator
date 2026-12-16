import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

const PHONE_QUERY = "(max-width: 599px)";

function matchesPhone(): boolean {
  return (
    typeof window !== "undefined" && !!window.matchMedia?.(PHONE_QUERY).matches
  );
}

/** True on a phone-width screen; follows rotation and window resizes. */
export function usePhoneScreen(): boolean {
  const [phone, setPhone] = useState(matchesPhone);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_QUERY);
    if (!mq) return;
    const onChange = () => setPhone(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return phone;
}

/**
 * The map's expanded view: the map and its stop list fill the screen.
 *
 * The page lays the root out as a fixed overlay (so it works where the
 * Fullscreen API doesn't, as in iPhone Safari) and, where the API exists, also
 * asks the browser for fullscreen to hide its own toolbars. Leaving browser
 * fullscreen (Esc, back gesture) leaves the expanded view too; without it, Esc
 * does.
 */
export function useExpandedMap(rootRef: RefObject<HTMLElement | null>) {
  const [expanded, setExpanded] = useState(false);
  const usedApiRef = useRef(false);

  const collapse = useCallback(() => {
    setExpanded(false);
    if (usedApiRef.current && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    usedApiRef.current = false;
  }, []);

  const expand = useCallback(() => {
    setExpanded(true);
    const root = rootRef.current;
    if (root && document.fullscreenEnabled && !document.fullscreenElement) {
      usedApiRef.current = true;
      root.requestFullscreen().catch(() => {
        usedApiRef.current = false;
      });
    }
  }, [rootRef]);

  const toggle = useCallback(() => {
    if (expanded) collapse();
    else expand();
  }, [expanded, collapse, expand]);

  useEffect(() => {
    if (!expanded) return;
    const onFsChange = () => {
      if (usedApiRef.current && !document.fullscreenElement) {
        usedApiRef.current = false;
        setExpanded(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      // A menu or popup that handled Esc itself keeps the view open.
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !document.fullscreenElement
      )
        setExpanded(false);
    };
    // The overlay covers the page; stop the page behind it from scrolling.
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    const prevGutter = html.style.scrollbarGutter;
    html.style.overflow = "hidden";
    // The page reserves a scrollbar gutter; with nothing to scroll, drop it so
    // the map really fills the screen.
    html.style.scrollbarGutter = "auto";
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("keydown", onKey);
    return () => {
      html.style.overflow = prevOverflow;
      html.style.scrollbarGutter = prevGutter;
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("keydown", onKey);
    };
  }, [expanded]);

  return { expanded, toggle, collapse };
}
