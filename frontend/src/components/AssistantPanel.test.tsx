// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseForm } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import type { runTurn } from "../ai/agentLoop";
import { KEY_STORAGE } from "../ai/client";
import AssistantPanel from "./AssistantPanel";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

function makeForm(): CourseForm {
  const seg = makeDefaultSegment();
  seg.splits = [0, 1].map(() => ({ ...makeDefaultSplit(), distance: "50", down_time: "15" }));
  seg.splitCount = "2";
  return {
    unitSystem: "imperial",
    mode: "distance",
    timezone: "America/Chicago",
    sub_split_mode: "hour",
    init_moving_speed: "16",
    min_moving_speed: "12",
    down_time_ratio: "0.1",
    split_delta: "-0.2",
    start_time: "2026-07-10T06:00",
    segmentCount: "1",
    segments: [seg],
  };
}

const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel);

/** Sets a controlled input's value the way React notices. */
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0));
});

function renderPanel(overrides: Partial<Parameters<typeof AssistantPanel>[0]> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    form: makeForm(),
    getPlanContext: () => ({}),
    validate: () => [],
    summarize: () => ({ finish: "Fri Jul 10 18:00" }),
    onApply: vi.fn(),
    ...overrides,
  };
  act(() => root.render(<AssistantPanel {...props} />));
  return props;
}

describe("AssistantPanel", () => {
  it("asks for a key when none is saved, and saves it", () => {
    renderPanel();
    const input = q<HTMLInputElement>("#assistant-key")!;
    expect(input).not.toBeNull();
    expect(input.type).toBe("password");
    expect(q<HTMLAnchorElement>("a.ghost-btn")!.href).toBe("https://platform.claude.com/");
    expect(q("#assistant-input")).toBeNull();

    act(() => type(input, "  sk-ant-test  "));
    act(() => q<HTMLButtonElement>("button[type=submit]")!.click());
    expect(localStorage.getItem(KEY_STORAGE)).toBe("sk-ant-test");
    expect(q("#assistant-input")).not.toBeNull();
  });

  it("shows a proposal and applies it", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    let toolResult: unknown;
    const turnRunner = vi.fn(async (_history, _text, h) => {
      toolResult = await h.onProposal({
        summary: "Clear down time on all splits",
        ops: [
          {
            op: "set_split_fields",
            where: { segment: "all", split: "all" },
            fields: { down_time: "" },
          },
        ],
      });
      return { text: "Done.", stopReason: "end_turn" };
    }) as unknown as typeof runTurn;
    const props = renderPanel({ turnRunner });

    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "clear down time"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();

    const card = q(".assistant-proposal")!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Clear down time on all splits");
    expect(card.textContent).toContain("2 changes");
    expect(card.textContent).toContain("Down time → inherit: 2 splits");

    const apply = [...card.querySelectorAll("button")].find((b) => b.textContent === "Apply")!;
    act(() => apply.click());
    await flush();

    expect(props.onApply).toHaveBeenCalledTimes(1);
    const [next, summary] = (props.onApply as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(summary).toBe("Clear down time on all splits");
    expect(next.segments[0].splits.map((s: { down_time: string }) => s.down_time)).toEqual(["", ""]);
    expect(toolResult).toEqual({ status: "applied", changed: 2, result: { finish: "Fri Jul 10 18:00" } });
    expect(q(".assistant-proposal")).toBeNull();
    expect(host.textContent).toContain("Done.");
  });

  it("returns invalid proposals to the loop without showing a card", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    let toolResult: unknown;
    const turnRunner = (async (_history, _text, h) => {
      toolResult = await h.onProposal({
        summary: "Bad",
        ops: [{ op: "set_split_fields", where: { segment: 5, split: 0 }, fields: { down_time: "1" } }],
      });
      return { text: "Fixed.", stopReason: "end_turn" };
    }) as typeof runTurn;
    renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "do it"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();
    expect(q(".assistant-proposal")).toBeNull();
    expect(toolResult).toMatchObject({ status: "invalid" });
  });

  it("resolves a pending proposal as rejected when closed", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    let toolResult: unknown;
    let aborted = false;
    const turnRunner = (async (_history, _text, h) => {
      h.signal?.addEventListener("abort", () => (aborted = true));
      toolResult = await h.onProposal({
        summary: "x",
        ops: [{ op: "set_split_fields", where: { segment: 0, split: 0 }, fields: { down_time: "20" } }],
      });
      return { text: "", stopReason: "end_turn" };
    }) as typeof runTurn;
    const props = renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "go"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();
    expect(q(".assistant-proposal")).not.toBeNull();

    act(() => root.render(<AssistantPanel {...props} turnRunner={turnRunner} open={false} />));
    await flush();
    expect(aborted).toBe(true);
    expect(toolResult).toMatchObject({ status: "rejected" });
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("closes on Escape", () => {
    const props = renderPanel();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(props.onClose).toHaveBeenCalled();
  });
});
