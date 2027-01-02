// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Checkins } from "../../realtime/types";
import CheckinEditor from "./CheckinEditor";
import { at, snapshot } from "./testRide";

// Uses the real calculation module, unlike RideLive.test.
let host: HTMLDivElement;
let root: Root;
const onSave = vi.fn();
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const save = () =>
  document.querySelector<HTMLButtonElement>("button[type=submit]")!;
const type = (id: string, value: string) =>
  act(() => {
    const el = field(id);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
const show = (
  idx: number,
  {
    checkins = {},
    delaySec = null,
  }: { checkins?: Checkins; delaySec?: number | null } = {},
) =>
  act(() =>
    root.render(
      <CheckinEditor
        snapshot={snapshot}
        checkins={checkins}
        idx={idx}
        delaySec={delaySec}
        focus="arrivedAt"
        onSave={onSave}
        onClear={() => {}}
        onClose={() => {}}
      />,
    ),
  );

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  vi.useFakeTimers();
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("keeps a half-typed year in the field and can't be saved until it's valid", () => {
  vi.setSystemTime(new Date(at("23:00")));
  show(2);
  type("ride-arrivedAt", "22:40");
  type("ride-arrivedAt-date", "0002-06-14");
  expect(field("ride-arrivedAt-date").value).toBe("0002-06-14");
  expect(save().disabled).toBe(true);
  type("ride-arrivedAt-date", "2026-06-14");
  expect(save().disabled).toBe(false);
  act(() => save().click());
  expect(onSave).toHaveBeenCalledWith({
    arrivedAt: at("22:40"),
    departedAt: null,
  });
});

it("dates a time by the plan and the delay, however overdue it is", () => {
  // A day and a half later, "22:50" is still the evening it was planned for.
  vi.setSystemTime(new Date(at("12:00", 16)));
  show(2, { delaySec: 18 * 60 });
  type("ride-arrivedAt", "22:50");
  expect(field("ride-arrivedAt-date").value).toBe("2026-06-14");
});

it("takes the last such time when the nearest one hasn't come yet", () => {
  // Far ahead of the plan: 9:00 is this morning, not tomorrow's.
  vi.setSystemTime(new Date(at("10:00", 14)));
  show(3);
  type("ride-arrivedAt", "09:00");
  expect(field("ride-arrivedAt-date").value).toBe("2026-06-14");
  type("ride-arrivedAt", "11:30");
  expect(field("ride-arrivedAt-date").value).toBe("2026-06-13");
});

it("keeps a time a few minutes ahead on today, and says it's in the future", () => {
  vi.setSystemTime(new Date(at("22:30")));
  show(2);
  type("ride-arrivedAt", "22:35");
  expect(field("ride-arrivedAt-date").value).toBe("2026-06-14");
  expect(document.body.textContent).toContain("This time is in the future.");
});

it("doesn't go back a day past a time already logged", () => {
  vi.setSystemTime(new Date(at("20:00")));
  show(2, { checkins: { 1: { arrivedAt: at("19:38"), departedAt: null } } });
  type("ride-arrivedAt", "22:35");
  expect(field("ride-arrivedAt-date").value).toBe("2026-06-14");
  // Nor a departure to before its own arrival.
  type("ride-arrivedAt", "19:50");
  type("ride-departedAt", "22:35");
  expect(field("ride-departedAt-date").value).toBe("2026-06-14");
});

it("can't save leaving before arriving, and always says why", () => {
  vi.setSystemTime(new Date(at("23:30")));
  show(2);
  type("ride-arrivedAt", "22:50");
  type("ride-departedAt", "22:40");
  type("ride-departedAt-date", "2026-06-14");
  expect(document.body.textContent).toContain(
    "This is before you arrived here (10:50 PM).",
  );
  expect(save().disabled).toBe(true);
  // Even with both in the future.
  vi.setSystemTime(new Date(at("22:30")));
  type("ride-departedAt", "22:45");
  expect(document.body.textContent).toContain(
    "This is before you arrived here",
  );
  expect(save().disabled).toBe(true);
  // The same minute is fine, and so is a warning about something else.
  type("ride-departedAt", "22:50");
  expect(document.body.textContent).toContain("This time is in the future.");
  expect(save().disabled).toBe(false);
});

it("keeps an edited time on the day it was logged", () => {
  vi.setSystemTime(new Date(at("12:00", 17)));
  show(2, {
    checkins: { 2: { arrivedAt: at("09:00", 16), departedAt: null } },
  });
  type("ride-arrivedAt", "08:00");
  expect(field("ride-arrivedAt-date").value).toBe("2026-06-16");
});

it("puts the cursor in the asked-for field once the dialog is open", () => {
  const order: string[] = [];
  const open = vi
    .spyOn(HTMLDialogElement.prototype, "showModal")
    .mockImplementation(function (this: HTMLDialogElement) {
      order.push("open");
      this.setAttribute("open", "");
    });
  const focus = vi
    .spyOn(HTMLElement.prototype, "focus")
    .mockImplementation(function (this: HTMLElement) {
      order.push(this.id);
    });
  show(2);
  expect(order).toEqual(["open", "ride-arrivedAt"]);
  open.mockRestore();
  focus.mockRestore();
});
