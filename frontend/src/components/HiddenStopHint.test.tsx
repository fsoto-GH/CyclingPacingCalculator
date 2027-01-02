// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RestStopForm } from "../types";
import { cloneRestStop } from "../defaults";
import { HiddenStopHint } from "./HiddenStopHint";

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

function Harness({ initial }: { initial: RestStopForm }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <span data-name>{v.name}</span>
      <HiddenStopHint value={v} empty={cloneRestStop} onChange={setV} />
    </>
  );
}

describe("HiddenStopHint", () => {
  it("shows only for a switched-off stop with details", () => {
    act(() =>
      root.render(
        <Harness
          initial={{ ...cloneRestStop(), enabled: true, name: "Shell" }}
        />,
      ),
    );
    expect(host.querySelector(".rs-hidden-hint")).toBeNull();
    act(() => root.render(<Harness key="2" initial={cloneRestStop()} />));
    expect(host.querySelector(".rs-hidden-hint")).toBeNull();
  });

  it("clears, then undoes, then lets the undo lapse", () => {
    vi.useFakeTimers();
    act(() =>
      root.render(<Harness initial={{ ...cloneRestStop(), name: "Shell" }} />),
    );
    expect(host.querySelector(".rs-hidden-hint")!.textContent).toContain(
      "Hidden — details kept (Shell)",
    );
    act(() =>
      host.querySelector<HTMLButtonElement>(".rs-hidden-hint__btn")!.click(),
    );
    expect(host.querySelector("[data-name]")!.textContent).toBe("");
    expect(host.querySelector(".rs-hidden-hint")!.textContent).toContain(
      "Details cleared",
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Undo clear"]')!
        .click(),
    );
    expect(host.querySelector("[data-name]")!.textContent).toBe("Shell");
    act(() =>
      host.querySelector<HTMLButtonElement>(".rs-hidden-hint__btn")!.click(),
    );
    act(() => vi.advanceTimersByTime(8000));
    expect(host.querySelector(".rs-hidden-hint--leaving")).not.toBeNull();
    act(() => vi.advanceTimersByTime(250));
    expect(host.querySelector(".rs-hidden-hint")).toBeNull();
  });
});
