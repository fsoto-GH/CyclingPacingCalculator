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
    onMinimize: vi.fn(),
    onClose: vi.fn(),
    onUnread: vi.fn(),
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

    const apply = [...card.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Apply")!;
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

  it("Close stops the turn and resolves a pending proposal as rejected", async () => {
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

    act(() => q<HTMLButtonElement>("button[aria-label=Close]")!.click());
    await flush();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(aborted).toBe(true);
    expect(toolResult).toMatchObject({ status: "rejected" });
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("Minimize keeps the chat, the running turn and a pending proposal", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    let toolResult: unknown;
    let aborted = false;
    const turnRunner = (async (_history, _text, h) => {
      h.signal?.addEventListener("abort", () => (aborted = true));
      h.onText?.("Here is the plan.");
      toolResult = await h.onProposal({
        summary: "Set down time",
        ops: [{ op: "set_split_fields", where: { segment: 0, split: 0 }, fields: { down_time: "20" } }],
      });
      return { text: "Done.", stopReason: "end_turn" };
    }) as typeof runTurn;
    const props = renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "set it"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();

    act(() => q<HTMLButtonElement>("button[aria-label=Minimize]")!.click());
    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();

    // The parent hides the panel, then shows it again.
    act(() => root.render(<AssistantPanel {...props} turnRunner={turnRunner} open={false} />));
    await flush();
    expect(q(".assistant-panel")).toBeNull();
    expect(aborted).toBe(false);
    expect(toolResult).toBeUndefined();

    act(() => root.render(<AssistantPanel {...props} turnRunner={turnRunner} open />));
    expect(host.textContent).toContain("set it");
    expect(host.textContent).toContain("Here is the plan.");
    const card = q(".assistant-proposal")!;
    expect(card).not.toBeNull();
    const apply = [...card.querySelectorAll("button")].find((b) => b.textContent?.includes("Apply"))!;
    act(() => apply.click());
    await flush();
    expect(toolResult).toMatchObject({ status: "applied" });
    expect(host.textContent).toContain("Done.");
  });

  it("flags a reply that arrives while minimized, and not one that arrives while open", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const turnRunner = (async () => {
      await gate;
      return { text: "Answer.", stopReason: "end_turn" };
    }) as unknown as typeof runTurn;
    const props = renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "question"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();

    act(() => root.render(<AssistantPanel {...props} turnRunner={turnRunner} open={false} />));
    release();
    await flush();
    expect(props.onUnread).toHaveBeenCalledTimes(1);

    act(() => root.render(<AssistantPanel {...props} turnRunner={turnRunner} open />));
    expect(host.textContent).toContain("Answer.");

    // A second reply while open: no flag.
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "again"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();
    expect(props.onUnread).toHaveBeenCalledTimes(1);
  });

  it("renders replies as safe Markdown and the rider's own text as plain text", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    const reply = [
      "Change **Seg 1**:",
      "",
      "- first",
      "- second",
      "",
      "1. one",
      "2. two",
      "",
      "See [AI assistant](#guide/ai-assistant), [docs](https://example.com/x), " +
        "[bad](javascript:alert) and [rel](/admin). {{color #ff0000 red}} {{icon fa-solid fa-bomb}}{{kbd Esc}}",
    ].join("\n");
    const turnRunner = (async () => ({ text: reply, stopReason: "end_turn" })) as unknown as typeof runTurn;
    renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "**not bold**"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();

    const user = q(".assistant-msg--user")!;
    expect(user.textContent).toBe("**not bold**");
    expect(user.querySelector("strong")).toBeNull();

    const msg = q(".assistant-msg--assistant")!;
    expect(msg.querySelector("strong")!.textContent).toBe("Seg 1");
    expect([...msg.querySelectorAll("ul > li")].map((li) => li.textContent)).toEqual(["first", "second"]);
    expect([...msg.querySelectorAll("ol > li")].map((li) => li.textContent)).toEqual(["one", "two"]);

    const links = [...msg.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["#guide/ai-assistant", "https://example.com/x"]);
    expect(links[0].getAttribute("target")).toBeNull();
    expect(links[1].getAttribute("target")).toBe("_blank");
    expect(links[1].getAttribute("rel")).toBe("noopener noreferrer");
    // Unsafe links keep their text but aren't links.
    expect(msg.textContent).toContain("bad");
    expect(msg.textContent).toContain("rel");
    expect(msg.innerHTML).not.toContain("javascript:");
    // No colours or icons from model text; key caps are fine.
    expect(msg.querySelector("[style]")).toBeNull();
    expect(msg.textContent).toContain("red");
    expect(msg.querySelector("i")).toBeNull();
    expect(msg.querySelector("kbd")!.textContent).toBe("Esc");
  });

  it("minimizes on Escape, unless a dialog (the Guide) is open over it", () => {
    const props = renderPanel();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(props.onMinimize).not.toHaveBeenCalled();
    dialog.remove();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("numbers a loose list (blank lines between items) as one list", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    const reply = "1. one\n\n2. two\n\nA note.\n\n3. three";
    const turnRunner = (async () => ({ text: reply, stopReason: "end_turn" })) as unknown as typeof runTurn;
    renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "steps?"));
    act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
    await flush();

    const lists = [...q(".assistant-msg--assistant")!.querySelectorAll("ol")];
    expect(lists.map((ol) => ol.children.length)).toEqual([2, 1]);
    expect(lists[0].getAttribute("start")).toBeNull();
    expect(lists[1].getAttribute("start")).toBe("3");
  });

  it("keeps a failed request in the chat, and a resend then works", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    let calls = 0;
    const turnRunner = (async () => {
      calls++;
      if (calls === 1) throw new Error("Overloaded");
      return { text: "Here it is.", stopReason: "end_turn" };
    }) as unknown as typeof runTurn;
    renderPanel({ turnRunner });
    const send = async (text: string) => {
      act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, text));
      act(() => q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click());
      await flush();
    };
    await send("total stop time?");
    await send("total stop time?");

    const kinds = [...host.querySelectorAll(".assistant-msg")].map((el) =>
      el.classList.contains("assistant-error")
        ? "error"
        : el.classList.contains("assistant-msg--user")
          ? "user"
          : "assistant",
    );
    expect(kinds).toEqual(["user", "error", "user", "assistant"]);
    expect(q(".assistant-error")!.textContent).toContain("No reply:");
  });

  it("sends a message once when Enter is pressed twice quickly", async () => {
    localStorage.setItem(KEY_STORAGE, "sk-ant-test");
    const turnRunner = vi.fn(async () => ({ text: "ok", stopReason: "end_turn" }));
    renderPanel({ turnRunner: turnRunner as unknown as typeof runTurn });
    const input = q<HTMLTextAreaElement>("#assistant-input")!;
    act(() => type(input, "hello"));
    act(() => {
      // Both presses land before React re-renders.
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flush();
    expect(turnRunner).toHaveBeenCalledTimes(1);
  });

  describe("docked width", () => {
    afterEach(() => {
      document.documentElement.style.removeProperty("--assistant-dock-w");
    });

    const width = () => document.documentElement.style.getPropertyValue("--assistant-dock-w");

    it("uses the saved width, kept within what the window allows", () => {
      localStorage.setItem("cpc-assistant-width", "5000");
      renderPanel();
      // happy-dom's window is 1024px wide: at most 60% of it.
      expect(width()).toBe(`${Math.floor(window.innerWidth * 0.6)}px`);
    });

    it("resizes with the arrow keys, remembers the width, and resets on double-click", () => {
      renderPanel();
      expect(width()).toBe("380px");
      const handle = q<HTMLDivElement>(".assistant-resize")!;
      expect(handle.getAttribute("role")).toBe("separator");

      act(() => {
        handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      });
      expect(width()).toBe("400px");
      expect(localStorage.getItem("cpc-assistant-width")).toBe("400");
      expect(handle.getAttribute("aria-valuenow")).toBe("400");

      act(() => {
        handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
      });
      expect(width()).toBe("320px");

      act(() => {
        handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });
      expect(width()).toBe("380px");
      expect(localStorage.getItem("cpc-assistant-width")).toBe("380");
    });
  });
});
