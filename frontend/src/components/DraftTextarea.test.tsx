// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DraftTextarea from "./DraftTextarea";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const box = () => host.querySelector("textarea") as HTMLTextAreaElement;

function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("DraftTextarea", () => {
  it("commits once after a pause, not per keystroke", () => {
    const onCommit = vi.fn();
    act(() => root.render(<DraftTextarea value="" onCommit={onCommit} />));
    type("a");
    type("ab");
    type("abc");
    expect(onCommit).not.toHaveBeenCalled();
    expect(box().value).toBe("abc");
    act(() => vi.advanceTimersByTime(400));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("abc");
  });

  it("commits at once on blur", () => {
    const onCommit = vi.fn();
    act(() => root.render(<DraftTextarea value="" onCommit={onCommit} />));
    type("hi");
    act(() => box().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(onCommit).toHaveBeenCalledWith("hi");
    act(() => vi.advanceTimersByTime(400));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("commits a pending edit on unmount", () => {
    const onCommit = vi.fn();
    act(() => root.render(<DraftTextarea value="" onCommit={onCommit} />));
    type("late");
    act(() => root.render(<></>));
    expect(onCommit).toHaveBeenCalledWith("late");
  });

  it("adopts an outside change but ignores its own echo", () => {
    let value = "";
    const onCommit = (v: string) => {
      value = v;
    };
    const draw = () => act(() => root.render(<DraftTextarea value={value} onCommit={onCommit} />));
    draw();
    type("mine");
    act(() => vi.advanceTimersByTime(400));
    draw();
    type("mine and more");
    draw(); // echo of "mine" arrives while still typing
    expect(box().value).toBe("mine and more");
    value = "loaded plan";
    draw();
    expect(box().value).toBe("loaded plan");
  });

  it("shows a counter when asked", () => {
    act(() =>
      root.render(
        <DraftTextarea value="abc" onCommit={() => {}} maxLength={400} countClassName="cc" />,
      ),
    );
    expect(host.querySelector(".cc")?.textContent).toBe("3/400");
  });
});
