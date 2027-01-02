// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseForm } from "../types";
import { makeDefaultSegment, makeDefaultSplit } from "../defaults";
import type { runTurn } from "../ai/agentLoop";
import { clearKey, setKey } from "../ai/keyStore";
import { loadChat, saveChat } from "../ai/chatStore";
import AssistantPanel from "./AssistantPanel";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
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
  seg.splits = [0, 1].map(() => ({
    ...makeDefaultSplit(),
    distance: "50",
    down_time: "15",
  }));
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

const q = <T extends Element = HTMLElement>(sel: string) =>
  host.querySelector<T>(sel);

/** Sets a controlled input's value the way React notices. */
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

function renderPanel(
  overrides: Partial<Parameters<typeof AssistantPanel>[0]> = {},
) {
  const props = {
    open: true,
    userId: "alice",
    planKey: "plan:1",
    onMinimize: vi.fn(),
    onClose: vi.fn(),
    onUnread: vi.fn(),
    form: makeForm(),
    getPlanContext: () => ({}),
    checkPlan: () => ({}),
    validate: () => [],
    summarize: () => ({ finish: "Fri Jul 10 18:00" }),
    onApply: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
  act(() => root.render(<AssistantPanel {...props} />));
  return props;
}

describe("AssistantPanel", () => {
  const setKeyButton = () =>
    [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Set key",
    );

  it("without a key, opens Settings to set one, and starts once it's saved", () => {
    const props = renderPanel();
    expect(q("#assistant-input")).toBeNull();
    act(() => setKeyButton()!.click());
    expect(props.onOpenSettings).toHaveBeenCalled();
    act(() => setKey("sk-ant-test", "alice"));
    expect(q("#assistant-input")).not.toBeNull();
  });

  it("never uses a key another account saved", () => {
    setKey("sk-ant-bobs", "bob");
    renderPanel();
    expect(setKeyButton()).toBeDefined();
    expect(q("#assistant-input")).toBeNull();
  });

  it("shows a proposal and applies it", async () => {
    setKey("sk-ant-test", "alice");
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

    act(() =>
      type(q<HTMLTextAreaElement>("#assistant-input")!, "clear down time"),
    );
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();

    const card = q(".assistant-proposal")!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Clear down time on all splits");
    expect(card.textContent).toContain("2 changes");
    expect(card.textContent).toContain(
      "Down time → cleared (uses 10% of moving time): 1 split",
    );

    const apply = [...card.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Apply",
    )!;
    act(() => apply.click());
    await flush();

    expect(props.onApply).toHaveBeenCalledTimes(1);
    const [next, summary] = (props.onApply as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(summary).toBe("Clear down time on all splits");
    expect(
      next.segments[0].splits.map((s: { down_time: string }) => s.down_time),
    ).toEqual(["", ""]);
    expect(toolResult).toEqual({
      status: "applied",
      changed: 2,
      result: { finish: "Fri Jul 10 18:00" },
    });
    expect(q(".assistant-proposal")).toBeNull();
    expect(host.textContent).toContain("Done.");
  });

  describe("when the plan changes while a preview waits", () => {
    const clearDown = (split: "all" | "last") =>
      (async (_history, _text, h) => {
        await h.onProposal({
          summary: "Clear down time",
          ops: [
            {
              op: "set_split_fields",
              where: { segment: "all", split },
              fields: { down_time: "" },
            },
          ],
        });
        return { text: "Done.", stopReason: "end_turn" };
      }) as typeof runTurn;
    const apply = () =>
      act(() =>
        [...host.querySelectorAll("button")]
          .find((b) => b.textContent?.trim() === "Apply")!
          .click(),
      );
    const ask = async (turnRunner: typeof runTurn) => {
      setKey("sk-ant-test", "alice");
      const props = renderPanel({ turnRunner });
      act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "go"));
      act(() =>
        q<HTMLButtonElement>(
          ".assistant-input-row button[type=submit]",
        )!.click(),
      );
      await flush();
      return props;
    };

    it("keeps the rider's own edits", async () => {
      const props = await ask(clearDown("all"));
      const edited = structuredClone(props.form);
      edited.segments[0].splits[0].distance = "77";
      act(() => root.render(<AssistantPanel {...props} form={edited} />));
      apply();
      const next = (props.onApply as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as CourseForm;
      expect(next.segments[0].splits[0]).toMatchObject({
        distance: "77",
        down_time: "",
      });
    });

    it("shows the new changes and asks again when they differ", async () => {
      const props = await ask(clearDown("last"));
      const edited = structuredClone(props.form);
      edited.segments[0].splits.push({
        ...makeDefaultSplit(),
        distance: "20",
        down_time: "30",
      });
      act(() => root.render(<AssistantPanel {...props} form={edited} />));
      apply();
      expect(props.onApply).not.toHaveBeenCalled();
      expect(q(".assistant-proposal")!.textContent).toContain("Split 3");
      expect(q(".assistant-proposal-refreshed")).not.toBeNull();
      apply();
      const next = (props.onApply as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as CourseForm;
      expect(next.segments[0].splits.map((s) => s.down_time)).toEqual([
        "15",
        "15",
        "",
      ]);
    });
  });

  it("returns invalid proposals to the loop without showing a card", async () => {
    setKey("sk-ant-test", "alice");
    let toolResult: unknown;
    const turnRunner = (async (_history, _text, h) => {
      toolResult = await h.onProposal({
        summary: "Bad",
        ops: [
          {
            op: "set_split_fields",
            where: { segment: 5, split: 0 },
            fields: { down_time: "1" },
          },
        ],
      });
      return { text: "Fixed.", stopReason: "end_turn" };
    }) as typeof runTurn;
    renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "do it"));
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();
    expect(q(".assistant-proposal")).toBeNull();
    expect(toolResult).toMatchObject({ status: "invalid" });
  });

  it("Close stops the turn and resolves a pending proposal as rejected", async () => {
    setKey("sk-ant-test", "alice");
    let toolResult: unknown;
    let aborted = false;
    const turnRunner = (async (_history, _text, h) => {
      h.signal?.addEventListener("abort", () => (aborted = true));
      toolResult = await h.onProposal({
        summary: "x",
        ops: [
          {
            op: "set_split_fields",
            where: { segment: 0, split: 0 },
            fields: { down_time: "20" },
          },
        ],
      });
      return { text: "", stopReason: "end_turn" };
    }) as typeof runTurn;
    const props = renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "go"));
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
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
    setKey("sk-ant-test", "alice");
    let toolResult: unknown;
    let aborted = false;
    const turnRunner = (async (_history, _text, h) => {
      h.signal?.addEventListener("abort", () => (aborted = true));
      h.onText?.("Here is the plan.");
      toolResult = await h.onProposal({
        summary: "Set down time",
        ops: [
          {
            op: "set_split_fields",
            where: { segment: 0, split: 0 },
            fields: { down_time: "20" },
          },
        ],
      });
      return { text: "Done.", stopReason: "end_turn" };
    }) as typeof runTurn;
    const props = renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "set it"));
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();

    act(() => q<HTMLButtonElement>("button[aria-label=Minimize]")!.click());
    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();

    // The parent hides the panel, then shows it again.
    act(() =>
      root.render(
        <AssistantPanel {...props} turnRunner={turnRunner} open={false} />,
      ),
    );
    await flush();
    expect(q(".assistant-panel")).toBeNull();
    expect(aborted).toBe(false);
    expect(toolResult).toBeUndefined();

    act(() =>
      root.render(<AssistantPanel {...props} turnRunner={turnRunner} open />),
    );
    expect(host.textContent).toContain("set it");
    expect(host.textContent).toContain("Here is the plan.");
    const card = q(".assistant-proposal")!;
    expect(card).not.toBeNull();
    const apply = [...card.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Apply"),
    )!;
    act(() => apply.click());
    await flush();
    expect(toolResult).toMatchObject({ status: "applied" });
    expect(host.textContent).toContain("Done.");
  });

  it("flags a reply that arrives while minimized, and not one that arrives while open", async () => {
    setKey("sk-ant-test", "alice");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const turnRunner = (async () => {
      await gate;
      return { text: "Answer.", stopReason: "end_turn" };
    }) as unknown as typeof runTurn;
    const props = renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "question"));
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();

    act(() =>
      root.render(
        <AssistantPanel {...props} turnRunner={turnRunner} open={false} />,
      ),
    );
    release();
    await flush();
    expect(props.onUnread).toHaveBeenCalledTimes(1);

    act(() =>
      root.render(<AssistantPanel {...props} turnRunner={turnRunner} open />),
    );
    expect(host.textContent).toContain("Answer.");

    // A second reply while open: no flag.
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "again"));
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();
    expect(props.onUnread).toHaveBeenCalledTimes(1);
  });

  it("renders replies as safe Markdown and the rider's own text as plain text", async () => {
    setKey("sk-ant-test", "alice");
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
    const turnRunner = (async () => ({
      text: reply,
      stopReason: "end_turn",
    })) as unknown as typeof runTurn;
    renderPanel({ turnRunner });
    act(() =>
      type(q<HTMLTextAreaElement>("#assistant-input")!, "**not bold**"),
    );
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();

    const user = q(".assistant-msg--user")!;
    expect(user.textContent).toBe("**not bold**");
    expect(user.querySelector("strong")).toBeNull();

    const msg = q(".assistant-msg--assistant")!;
    expect(msg.querySelector("strong")!.textContent).toBe("Seg 1");
    expect(
      [...msg.querySelectorAll("ul > li")].map((li) => li.textContent),
    ).toEqual(["first", "second"]);
    expect(
      [...msg.querySelectorAll("ol > li")].map((li) => li.textContent),
    ).toEqual(["one", "two"]);

    const links = [...msg.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#guide/ai-assistant",
      "https://example.com/x",
    ]);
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
    setKey("sk-ant-test", "alice");
    const reply = "1. one\n\n2. two\n\nA note.\n\n3. three";
    const turnRunner = (async () => ({
      text: reply,
      stopReason: "end_turn",
    })) as unknown as typeof runTurn;
    renderPanel({ turnRunner });
    act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, "steps?"));
    act(() =>
      q<HTMLButtonElement>(".assistant-input-row button[type=submit]")!.click(),
    );
    await flush();

    const lists = [...q(".assistant-msg--assistant")!.querySelectorAll("ol")];
    expect(lists.map((ol) => ol.children.length)).toEqual([2, 1]);
    expect(lists[0].getAttribute("start")).toBeNull();
    expect(lists[1].getAttribute("start")).toBe("3");
  });

  it("keeps a failed request in the chat, and a resend then works", async () => {
    setKey("sk-ant-test", "alice");
    let calls = 0;
    const turnRunner = (async () => {
      calls++;
      if (calls === 1) throw new Error("Overloaded");
      return { text: "Here it is.", stopReason: "end_turn" };
    }) as unknown as typeof runTurn;
    renderPanel({ turnRunner });
    const send = async (text: string) => {
      act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, text));
      act(() =>
        q<HTMLButtonElement>(
          ".assistant-input-row button[type=submit]",
        )!.click(),
      );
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
    setKey("sk-ant-test", "alice");
    const turnRunner = vi.fn(async () => ({
      text: "ok",
      stopReason: "end_turn",
    }));
    renderPanel({ turnRunner: turnRunner as unknown as typeof runTurn });
    const input = q<HTMLTextAreaElement>("#assistant-input")!;
    act(() => type(input, "hello"));
    act(() => {
      // Both presses land before React re-renders.
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await flush();
    expect(turnRunner).toHaveBeenCalledTimes(1);
  });

  describe("saved chats", () => {
    const reply = (
      text: string,
      usage?: { read: number; written: number; uncached: number },
    ) =>
      (async (
        history: unknown[],
        userText: string,
        h: Parameters<typeof runTurn>[2],
      ) => {
        history.push({ role: "user", content: userText });
        if (usage) {
          h.onUsage?.(
            {
              input_tokens: usage.uncached,
              cache_read_input_tokens: usage.read,
              cache_creation_input_tokens: usage.written,
              output_tokens: 5,
            } as Parameters<NonNullable<typeof h.onUsage>>[0],
            Date.now(),
          );
        }
        history.push({ role: "assistant", content: [{ type: "text", text }] });
        return { text, stopReason: "end_turn" };
      }) as unknown as typeof runTurn;

    async function send(text: string) {
      act(() => type(q<HTMLTextAreaElement>("#assistant-input")!, text));
      act(() =>
        q<HTMLButtonElement>(
          ".assistant-input-row button[type=submit]",
        )!.click(),
      );
      await flush();
    }

    const shownTexts = () =>
      [...host.querySelectorAll(".assistant-msg")].map((el) => el.textContent);

    it("comes back after a reload, for the same rider and plan only", async () => {
      setKey("sk-ant-test", "alice");
      renderPanel({ turnRunner: reply("Seg 1 has 2 splits.") });
      await send("how many splits?");
      expect(loadChat("alice", "plan:1")!.history).toHaveLength(2);

      // A reload: a fresh panel for the same rider and plan.
      act(() => root.unmount());
      root = createRoot(host);
      renderPanel();
      expect(shownTexts()).toEqual(["how many splits?", "Seg 1 has 2 splits."]);

      // Another rider, or another plan, never sees it.
      for (const other of [{ userId: "bob" }, { planKey: "plan:2" }]) {
        act(() => root.unmount());
        root = createRoot(host);
        renderPanel(other);
        expect(shownTexts()).toEqual([]);
      }
    });

    it("sends the restored history with the next message", async () => {
      setKey("sk-ant-test", "alice");
      saveChat("alice", "plan:1", {
        items: [
          { kind: "user", text: "first" },
          { kind: "assistant", text: "one" },
        ],
        history: [
          { role: "user", content: "first" },
          { role: "assistant", content: [{ type: "text", text: "one" }] },
        ],
        cache: null,
      });
      const seen: number[] = [];
      const turnRunner = (async (history: unknown[]) => {
        seen.push(history.length);
        return { text: "two", stopReason: "end_turn" };
      }) as unknown as typeof runTurn;
      renderPanel({ turnRunner });
      await send("second");
      expect(seen).toEqual([2]);
    });

    it("New chat deletes this plan's saved chat; clearing the key empties the chat", async () => {
      setKey("sk-ant-test", "alice");
      saveChat("alice", "plan:2", {
        items: [{ kind: "user", text: "other plan" }],
        history: [{ role: "user", content: "other plan" }],
        cache: null,
      });
      renderPanel({ turnRunner: reply("ok") });
      await send("hello");
      expect(loadChat("alice", "plan:1")).not.toBeNull();

      const toolbarButton = (label: string) =>
        [
          ...host.querySelectorAll<HTMLButtonElement>(
            ".assistant-toolbar button",
          ),
        ].find((b) => b.textContent?.includes(label))!;
      act(() => toolbarButton("New chat").click());
      expect(shownTexts()).toEqual([]);
      expect(loadChat("alice", "plan:1")).toBeNull();
      expect(loadChat("alice", "plan:2")).not.toBeNull();

      await send("again");
      act(() => clearKey());
      expect(loadChat("alice", "plan:1")).toBeNull();
      act(() => setKey("sk-ant-new", "alice"));
      expect(shownTexts()).toEqual([]);
    });

    it("keeps the model and effort per chat; a later effort goes in the history", async () => {
      setKey("sk-ant-test", "alice");
      const used: unknown[] = [];
      const turnRunner = (async (
        history: unknown[],
        text: string,
        h: Parameters<typeof runTurn>[2],
      ) => {
        used.push([h.model, h.effort]);
        history.push({ role: "user", content: text });
        h.onUsage?.(
          { input_tokens: 500_000, output_tokens: 0 } as Parameters<
            NonNullable<typeof h.onUsage>
          >[0],
          Date.now(),
        );
        history.push({
          role: "assistant",
          content: [{ type: "text", text: "ok" }],
        });
        return { text: "ok", stopReason: "end_turn" };
      }) as unknown as typeof runTurn;
      renderPanel({ turnRunner, defaults: { model: "sonnet", effort: "low" } });
      expect(q(".assistant-chip")!.textContent).toContain("Sonnet 5.6 · Low");
      await send("one");
      expect(q(".assistant-cost")!.textContent).toContain("$1.00");

      act(() => q<HTMLButtonElement>(".assistant-chip")!.click());
      const pick = (label: string) =>
        act(() =>
          [...host.querySelectorAll<HTMLLabelElement>(".assistant-choice")]
            .find((l) => l.textContent?.startsWith(label))!
            .querySelector("input")!
            .click(),
        );
      pick("High");
      await send("two");
      expect(used).toEqual([
        ["sonnet", "low"],
        ["sonnet", "low"],
      ]);
      const chat = loadChat("alice", "plan:1")!;
      expect(chat.settings).toEqual({
        model: "sonnet",
        baseEffort: "low",
        effort: "high",
      });
      expect(chat.history[2]).toEqual({
        role: "system",
        content: [],
        output_config: { effort: "high" },
      });
      expect(chat.cost).toBeCloseTo(2);

      pick("Opus");
      expect(q(".assistant-cache")!.textContent).toMatch(
        /this model hasn't read the chat/,
      );
    });

    it("notes in the chat when Close stops a reply", async () => {
      setKey("sk-ant-test", "alice");
      const turnRunner = (() =>
        new Promise(() => {})) as unknown as typeof runTurn;
      const props = renderPanel({ turnRunner });
      await send("long question");
      act(() => q<HTMLButtonElement>("button[aria-label=Close]")!.click());
      expect(props.onClose).toHaveBeenCalled();
      expect(shownTexts()).toContain("Stopped: you closed the assistant.");
    });

    describe("cache status", () => {
      afterEach(() => {
        vi.useRealTimers();
      });
      const status = () => q(".assistant-cache")!;
      const timer = () => q(".assistant-cache-timer");

      it("is cold before the first message, then warm with a countdown, then expired", async () => {
        setKey("sk-ant-test", "alice");
        // A fake clock for the countdown (setTimeout stays real for flush()).
        vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
        renderPanel({
          turnRunner: reply("ok", { read: 900, written: 50, uncached: 50 }),
        });
        expect(status().className).toContain("assistant-cache--cold");
        expect(timer()).toBeNull();
        expect(
          status().querySelector("a.help-link")!.getAttribute("href"),
        ).toBe("#guide/ai-assistant-chats");

        await send("hello");
        expect(status().className).toContain("assistant-cache--warm");
        expect(q(".assistant-cache-text")!.textContent).toMatch(
          /^Cache warm: 90% of the last request came from it\./,
        );
        expect(timer()!.textContent).toBe("5m");
        expect(timer()!.getAttribute("title")).toBe("Warm for 5:00 more");

        // Whole minutes, rounded up, so the chip changes once a minute…
        act(() => {
          vi.advanceTimersByTime(30_000);
        });
        expect(timer()!.textContent).toBe("5m");
        act(() => {
          vi.advanceTimersByTime(30_000);
        });
        expect(timer()!.textContent).toBe("4m");
        expect(timer()!.getAttribute("aria-label")).toBe(
          "About 4 minutes left",
        );
        // …then seconds in the last minute.
        act(() => {
          vi.advanceTimersByTime(3 * 60_000 + 15_000);
        });
        expect(timer()!.textContent).toBe("45s");
        expect(q(".assistant-cache-text")!.textContent).toMatch(
          /^Cache warm: 90%/,
        );
        act(() => {
          vi.advanceTimersByTime(46_000);
        });
        expect(status().className).toContain("assistant-cache--expired");
        expect(timer()).toBeNull();
      });

      it("says a first request was saved for the next one", async () => {
        setKey("sk-ant-test", "alice");
        renderPanel({
          turnRunner: reply("ok", { read: 0, written: 4000, uncached: 20 }),
        });
        await send("hello");
        expect(status().textContent).toMatch(/saved for your next message/);
      });

      it("comes back with the saved chat", async () => {
        setKey("sk-ant-test", "alice");
        saveChat("alice", "plan:1", {
          items: [{ kind: "assistant", text: "hi" }],
          history: [],
          cache: {
            startedAt: Date.now() - 60_000,
            read: 100,
            written: 0,
            uncached: 0,
          },
        });
        renderPanel();
        expect(status().className).toContain("assistant-cache--warm");
        expect(timer()!.textContent).toBe("4m");
      });
    });
  });

  it("links to its Guide section from the header", () => {
    renderPanel();
    expect(q(".assistant-header a.help-link")!.getAttribute("href")).toBe(
      "#guide/ai-assistant",
    );
  });

  describe("docked width", () => {
    afterEach(() => {
      document.documentElement.style.removeProperty("--assistant-dock-w");
    });

    const width = () =>
      document.documentElement.style.getPropertyValue("--assistant-dock-w");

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
        handle.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
      });
      expect(width()).toBe("400px");
      expect(localStorage.getItem("cpc-assistant-width")).toBe("400");
      expect(handle.getAttribute("aria-valuenow")).toBe("400");

      act(() => {
        handle.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "ArrowRight",
            shiftKey: true,
            bubbles: true,
          }),
        );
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
