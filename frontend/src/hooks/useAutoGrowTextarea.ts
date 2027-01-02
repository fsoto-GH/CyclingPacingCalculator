import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Fits a textarea's height to its text, up to its CSS `max-height`; past
 * that it scrolls. Use `box-sizing: border-box` and `resize: none`.
 *
 * @returns How much taller it got, in px (negative when it shrank).
 */
export function fitTextarea(el: HTMLTextAreaElement): number {
  const before = el.offsetHeight;
  const style = getComputedStyle(el);
  const borders =
    (parseFloat(style.borderTopWidth) || 0) +
    (parseFloat(style.borderBottomWidth) || 0);
  const max = parseFloat(style.maxHeight); // NaN for "none"
  el.style.height = "auto";
  const wanted = el.scrollHeight + borders;
  // 1px of slack: a full last line can round a fraction over the cap.
  const capped = Number.isFinite(max) && wanted > max + 1;
  el.style.height = `${capped ? max : wanted}px`;
  el.style.overflowY = capped ? "auto" : "hidden";
  return el.offsetHeight - before;
}

/**
 * Keeps a textarea fitted to its text (see fitTextarea): when the value
 * changes, and when its width changes (the panel is resized or shown again),
 * which changes how the text wraps.
 *
 * @param shown Whether the textarea is rendered now; it is fitted again when
 *   it appears.
 * @param onGrow Called with the extra height when it grows, before paint (to
 *   keep something above it in place).
 */
export function useAutoGrowTextarea(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  shown = true,
  onGrow?: (px: number) => void,
) {
  const onGrowRef = useRef(onGrow);
  onGrowRef.current = onGrow;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const grew = fitTextarea(el);
    if (grew > 0) onGrowRef.current?.(grew);
  }, [ref, value, shown]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      // Fitting changes the height; only a new width needs a refit.
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      const grew = fitTextarea(el);
      if (grew > 0) onGrowRef.current?.(grew);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, shown]);
}
