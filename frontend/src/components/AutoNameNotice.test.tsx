// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoNameNotice } from "./AutoNameNotice";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const noop = () => {};

describe("AutoNameNotice undo banner", () => {
  it("drains, rolls up, then expires", () => {
    vi.useFakeTimers();
    const onUndoExpired = vi.fn();
    act(() =>
      root.render(
        <AutoNameNotice
          outdated={[]}
          renamedCount={3}
          onRename={noop}
          onReview={noop}
          onKeep={noop}
          onDismiss={noop}
          onUndo={noop}
          onUndoExpired={onUndoExpired}
        />,
      ),
    );
    const banner = host.querySelector(".an-notice--done")!;
    expect(banner.textContent).toContain("Renamed 3 items.");
    expect(host.querySelector(".an-undo-timer")).not.toBeNull();
    expect(banner.classList.contains("an-notice--leaving")).toBe(false);

    act(() => vi.advanceTimersByTime(10000));
    expect(host.querySelector(".an-notice--leaving")).not.toBeNull();
    expect(onUndoExpired).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(320));
    expect(onUndoExpired).toHaveBeenCalledOnce();
  });

  it("pauses the countdown while hovered", () => {
    vi.useFakeTimers();
    const onUndoExpired = vi.fn();
    const onUndo = vi.fn();
    act(() =>
      root.render(
        <AutoNameNotice
          outdated={[]}
          renamedCount={1}
          onRename={noop}
          onReview={noop}
          onKeep={noop}
          onDismiss={noop}
          onUndo={onUndo}
          onUndoExpired={onUndoExpired}
        />,
      ),
    );
    const banner = host.querySelector(".an-notice--done")!;
    act(() => vi.advanceTimersByTime(6000));
    act(() => {
      banner.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(banner.classList.contains("an-notice--paused")).toBe(true);
    act(() => vi.advanceTimersByTime(30000));
    expect(host.querySelector(".an-notice--leaving")).toBeNull();

    act(() => {
      banner.dispatchEvent(
        new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }),
      );
    });
    act(() => vi.advanceTimersByTime(3900));
    expect(host.querySelector(".an-notice--leaving")).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(host.querySelector(".an-notice--leaving")).not.toBeNull();

    (host.querySelector('button[aria-label="Undo rename"]') as HTMLButtonElement).click();
    expect(onUndo).toHaveBeenCalledOnce();
  });
});
