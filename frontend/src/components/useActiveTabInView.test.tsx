// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useActiveTabInView } from "./useActiveTabInView";

afterEach(() => void vi.restoreAllMocks());

function Bar({
  active,
  tabs = ["a", "b"],
}: {
  active: string;
  tabs?: string[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useActiveTabInView(ref, active, tabs.length);
  return (
    <div ref={ref}>
      {tabs.map((t) => (
        <button key={t} data-tab={t} aria-selected={t === active} />
      ))}
    </div>
  );
}

it("scrolls only the bar until the selected tab is in view", () => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  // The bar shows 0–400; tab a is at 0–100 and tab b at 350–500.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const by = this.parentElement?.scrollLeft ?? 0;
      const { tab } = this.dataset;
      if (tab === "a") return new DOMRect(0 - by, 0, 100, 40);
      if (tab === "b") return new DOMRect(350 - by, 0, 150, 40);
      return new DOMRect(0, 0, 400, 40);
    },
  );
  const intoView = vi
    .spyOn(Element.prototype, "scrollIntoView")
    .mockImplementation(() => {});
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const bar = () => host.firstElementChild as HTMLElement;
  // A tab behind a feature flag turns up later than the bar.
  act(() => root.render(<Bar active="b" tabs={["a"]} />));
  act(() => root.render(<Bar active="b" />));
  expect(bar().scrollLeft).toBe(116);
  act(() => root.render(<Bar active="a" />));
  // A browser stops at 0; happy-dom doesn't.
  expect(bar().scrollLeft).toBeLessThanOrEqual(0);
  expect(intoView).not.toHaveBeenCalled();
  act(() => root.unmount());
  host.remove();
});
