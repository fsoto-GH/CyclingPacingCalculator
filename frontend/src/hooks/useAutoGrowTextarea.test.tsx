// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitTextarea, useAutoGrowTextarea } from "./useAutoGrowTextarea";

/** happy-dom has no layout: the text's height is set by hand. */
let textHeight = 40;

function fake(el: HTMLTextAreaElement) {
  el.style.maxHeight = "100px";
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => textHeight,
  });
  Object.defineProperty(el, "offsetHeight", {
    configurable: true,
    get: () => parseFloat(el.style.height) || 0,
  });
  return el;
}

describe("fitTextarea", () => {
  // Computed styles (max-height) need the element in the document.
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("fits short text and hides the scrollbar", () => {
    const el = fake(
      document.body.appendChild(document.createElement("textarea")),
    );
    textHeight = 40;
    expect(fitTextarea(el)).toBe(40);
    expect(el.style.height).toBe("40px");
    expect(el.style.overflowY).toBe("hidden");
  });

  it("stops at max-height and scrolls past it", () => {
    const el = fake(
      document.body.appendChild(document.createElement("textarea")),
    );
    textHeight = 60;
    fitTextarea(el);
    textHeight = 250;
    expect(fitTextarea(el)).toBe(40);
    expect(el.style.height).toBe("100px");
    expect(el.style.overflowY).toBe("auto");
  });

  it("shrinks back when text is removed", () => {
    const el = fake(
      document.body.appendChild(document.createElement("textarea")),
    );
    textHeight = 250;
    fitTextarea(el);
    textHeight = 30;
    expect(fitTextarea(el)).toBe(-70);
    expect(el.style.height).toBe("30px");
    expect(el.style.overflowY).toBe("hidden");
  });
});

describe("useAutoGrowTextarea", () => {
  let host: HTMLDivElement;
  let root: Root;
  const onGrow = vi.fn();

  function Box({ value, shown }: { value: string; shown: boolean }) {
    const ref = useRef<HTMLTextAreaElement | null>(null);
    useAutoGrowTextarea(ref, value, shown, onGrow);
    return shown ? (
      <textarea
        ref={(el) => {
          ref.current = el && fake(el);
        }}
        value={value}
        readOnly
      />
    ) : null;
  }

  const render = (value: string, shown = true) =>
    act(() => root.render(<Box value={value} shown={shown} />));
  const box = () => host.querySelector("textarea")!;

  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    onGrow.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("grows as the text gets longer, telling the caller how much", () => {
    textHeight = 30;
    render("a");
    expect(box().style.height).toBe("30px");
    onGrow.mockClear();
    textHeight = 75;
    render("a\nb\nc");
    expect(box().style.height).toBe("75px");
    expect(onGrow).toHaveBeenCalledWith(45);
  });

  it("caps at max-height, then shrinks after sending clears it", () => {
    textHeight = 400;
    render("long");
    expect(box().style.height).toBe("100px");
    expect(box().style.overflowY).toBe("auto");
    onGrow.mockClear();
    textHeight = 30;
    render("");
    expect(box().style.height).toBe("30px");
    expect(onGrow).not.toHaveBeenCalled();
  });

  it("fits the box when it appears", () => {
    render("draft", false);
    textHeight = 55;
    render("draft", true);
    expect(box().style.height).toBe("55px");
  });
});
