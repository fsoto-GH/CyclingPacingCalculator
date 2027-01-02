// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

class FakeWorker extends EventTarget {
  state = "installing";
  postMessage = vi.fn();
  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeRegistration extends EventTarget {
  scope = new URL("./", window.location.href).href;
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  unregister = vi.fn(async () => true);
}

class FakeContainer extends EventTarget {
  controller: object | null = {};
  stored: FakeRegistration | undefined = new FakeRegistration();
  getRegistration = vi.fn(async () => this.stored);
  register = vi.fn(async () => (this.stored ??= new FakeRegistration()));
}

let sw: FakeContainer;
let reload: ReturnType<typeof vi.fn>;
let root: Root;
let host: HTMLElement;

/** A fresh copy of the module, as after a page load, with the notice shown. */
async function openPage(rideInProgress = false, forMs = 1_000) {
  vi.resetModules();
  const { startOffline } = await import("./pwa");
  const { default: UpdateNotice } = await import("./components/UpdateNotice");
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(UpdateNotice));
    void startOffline(() => rideInProgress);
    await vi.advanceTimersByTimeAsync(forMs);
  });
}

const noticeShown = () => host.textContent!.includes("New version ready");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  sw = new FakeContainer();
  Object.defineProperty(navigator, "serviceWorker", {
    value: sw,
    configurable: true,
  });
  Object.defineProperty(document, "readyState", {
    value: "complete",
    configurable: true,
  });
  reload = vi.fn();
  vi.spyOn(window.location, "reload").mockImplementation(reload);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a version already waiting when the page opens", () => {
  it("takes over at once, then reloads", async () => {
    const waiting = (sw.stored!.waiting = new FakeWorker());
    await openPage();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reload).not.toHaveBeenCalled();
    sw.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lets the page settle before asking, and asks once", async () => {
    const waiting = (sw.stored!.waiting = new FakeWorker());
    await openPage(false, 900);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });

  it("only shows the notice during a ride", async () => {
    const waiting = (sw.stored!.waiting = new FakeWorker());
    await openPage(true);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(noticeShown()).toBe(true);
    act(() => host.querySelector("button")!.click());
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });

  it("leaves another site's worker on the same origin alone", async () => {
    sw.stored!.scope = new URL("/", window.location.href).href + "other/";
    const waiting = (sw.stored!.waiting = new FakeWorker());
    await openPage();
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it("falls back to the notice if it doesn't take over", async () => {
    sw.stored!.waiting = new FakeWorker();
    await openPage();
    act(() => void vi.advanceTimersByTime(5_000));
    expect(noticeShown()).toBe(true);
    sw.dispatchEvent(new Event("controllerchange"));
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("a version found while the page is open", () => {
  it("shows the notice and never reloads on its own", async () => {
    await openPage();
    const worker = (sw.stored!.installing = new FakeWorker());
    sw.stored!.dispatchEvent(new Event("updatefound"));
    expect(noticeShown()).toBe(false);
    act(() => worker.become("installed"));
    expect(noticeShown()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it("shows the notice when another tab switched, and then only reloads", async () => {
    await openPage();
    act(() => void sw.dispatchEvent(new Event("controllerchange")));
    expect(noticeShown()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    act(() => host.querySelector("button")!.click());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("stopOffline", () => {
  it("removes this site's worker, and no other", async () => {
    await openPage();
    const { stopOffline } = await import("./pwa");
    await stopOffline();
    expect(sw.stored!.unregister).toHaveBeenCalledTimes(1);
    sw.stored!.scope += "other/";
    await stopOffline();
    expect(sw.stored!.unregister).toHaveBeenCalledTimes(1);
  });
});

it("says nothing on the first visit", async () => {
  sw.controller = null;
  sw.stored = undefined;
  await openPage();
  const worker = (sw.stored!.installing = new FakeWorker());
  sw.stored!.dispatchEvent(new Event("updatefound"));
  act(() => worker.become("installed"));
  expect(noticeShown()).toBe(false);
});

it("doesn't break the page when registering fails", async () => {
  sw.register.mockRejectedValue(new Error("blocked"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await openPage();
  expect(noticeShown()).toBe(false);
});
