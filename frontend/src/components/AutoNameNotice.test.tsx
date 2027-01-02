// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoNameItem } from "../calculator/autoName";
import { AutoNameOutdatedBadge, AutoNameUndoToast } from "./AutoNameNotice";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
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
// The toast renders into document.body, outside host.
const q = (sel: string) => document.querySelector(sel);

describe("AutoNameUndoToast", () => {
  it("drains, slides away, then expires", () => {
    vi.useFakeTimers();
    const onUndoExpired = vi.fn();
    act(() =>
      root.render(
        <AutoNameUndoToast
          renamedCount={3}
          onUndo={noop}
          onUndoExpired={onUndoExpired}
        />,
      ),
    );
    const toast = q(".an-toast")!;
    expect(toast.parentElement).toBe(document.body);
    expect(toast.textContent).toContain("Renamed 3 items.");
    expect(q(".an-toast .undo-timer")).not.toBeNull();
    expect(toast.classList.contains("an-toast--leaving")).toBe(false);

    act(() => vi.advanceTimersByTime(10000));
    expect(q(".an-toast--leaving")).not.toBeNull();
    expect(onUndoExpired).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(260));
    expect(onUndoExpired).toHaveBeenCalledOnce();
  });

  it("pauses the countdown while hovered", () => {
    vi.useFakeTimers();
    const onUndoExpired = vi.fn();
    const onUndo = vi.fn();
    act(() =>
      root.render(
        <AutoNameUndoToast
          renamedCount={1}
          onUndo={onUndo}
          onUndoExpired={onUndoExpired}
        />,
      ),
    );
    const toast = q(".an-toast")!;
    act(() => vi.advanceTimersByTime(6000));
    act(() => {
      toast.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(toast.classList.contains("undo-paused")).toBe(true);
    act(() => vi.advanceTimersByTime(30000));
    expect(q(".an-toast--leaving")).toBeNull();

    act(() => {
      toast.dispatchEvent(
        new MouseEvent("mouseout", {
          bubbles: true,
          relatedTarget: document.body,
        }),
      );
    });
    act(() => vi.advanceTimersByTime(3900));
    expect(q(".an-toast--leaving")).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(q(".an-toast--leaving")).not.toBeNull();

    (q('button[aria-label="Undo rename"]') as HTMLButtonElement).click();
    expect(onUndo).toHaveBeenCalledOnce();
  });
});

describe("AutoNameOutdatedBadge", () => {
  const items = [
    {
      id: "s0",
      kind: "segment",
      segIdx: 0,
      currentName: "A to B",
      proposed: "A to C",
    },
    {
      id: "s0.1",
      kind: "split",
      segIdx: 0,
      splitIdx: 1,
      currentName: "B to D",
      proposed: "C to D",
    },
  ] as unknown as AutoNameItem[];

  it("shows a count that opens the list and its actions", () => {
    const onRename = vi.fn();
    act(() =>
      root.render(
        <AutoNameOutdatedBadge
          outdated={items}
          onRename={onRename}
          onReview={noop}
          onKeep={noop}
          onDismiss={noop}
        />,
      ),
    );
    const btn = host.querySelector<HTMLButtonElement>(".an-outdated-btn")!;
    expect(btn.textContent).toContain("2");
    expect(host.querySelector(".an-outdated-pop")).toBeNull();

    act(() => btn.click());
    const pop = host.querySelector(".an-outdated-pop")!;
    expect(pop.textContent).toContain("2 auto-names may be out of date");
    expect(pop.textContent).toContain("Split 1.2");

    const rename = [...pop.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rename 2"),
    )!;
    act(() => rename.click());
    expect(onRename).toHaveBeenCalledOnce();
    expect(host.querySelector(".an-outdated-pop")).toBeNull();
  });

  it("closes on Escape and shows nothing with no outdated names", () => {
    act(() =>
      root.render(
        <AutoNameOutdatedBadge
          outdated={items}
          onRename={noop}
          onReview={noop}
          onKeep={noop}
          onDismiss={noop}
        />,
      ),
    );
    act(() =>
      host.querySelector<HTMLButtonElement>(".an-outdated-btn")!.click(),
    );
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host.querySelector(".an-outdated-pop")).toBeNull();

    act(() =>
      root.render(
        <AutoNameOutdatedBadge
          outdated={[]}
          onRename={noop}
          onReview={noop}
          onKeep={noop}
          onDismiss={noop}
        />,
      ),
    );
    expect(host.querySelector(".an-outdated")).toBeNull();
  });
});
