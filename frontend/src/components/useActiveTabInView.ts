import { useEffect, type RefObject } from "react";

/** Space kept beside the tab, so the next one shows that the bar scrolls. */
const PEEK_PX = 16;

/**
 * Scrolls a tab bar sideways so the selected tab is in full view, when the
 * selection changes or its size does (fonts and icons load late). Moves only
 * the bar, never the page.
 *
 * `tabs` is anything that changes when tabs are added: the selected one may
 * not be there at first.
 */
export function useActiveTabInView(
  barRef: RefObject<HTMLElement>,
  activeTab: string,
  tabs?: unknown,
): void {
  useEffect(() => {
    const bar = barRef.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!bar || !tab) return;
    const show = () => {
      const b = bar.getBoundingClientRect();
      const t = tab.getBoundingClientRect();
      if (t.left < b.left) bar.scrollLeft -= b.left - t.left + PEEK_PX;
      else if (t.right > b.right) bar.scrollLeft += t.right - b.right + PEEK_PX;
    };
    show();
    const ro = new ResizeObserver(show);
    ro.observe(bar);
    ro.observe(tab);
    return () => ro.disconnect();
  }, [barRef, activeTab, tabs]);
}
