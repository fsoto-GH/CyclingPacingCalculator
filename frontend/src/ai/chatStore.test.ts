// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MessageParam } from "./agentLoop";
import {
  CHAT_MAX_CHARS,
  CHAT_PREFIX,
  LOCAL_PLAN_KEY,
  MAX_SAVED_CHATS,
  clearChats,
  deleteChat,
  deletePlanChats,
  loadChat,
  localPlanKey,
  repairHistory,
  rotateLocalPlanKey,
  saveChat,
  savedPlanKey,
  transferChat,
  type ChatItem,
} from "./chatStore";

const items = (text: string): ChatItem[] => [
  { kind: "user", text },
  { kind: "assistant", text: `Re: ${text}` },
];
const history = (text: string): MessageParam[] => [
  { role: "user", content: text },
  {
    role: "assistant",
    content: [{ type: "text", text: `Re: ${text}` }],
  } as MessageParam,
];
const chat = (text: string) => ({
  items: items(text),
  history: history(text),
  cache: null,
});
const chatKeys = () =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith(CHAT_PREFIX))
    .sort();

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("chatStore", () => {
  it("saves and loads a chat for one rider and plan only", () => {
    expect(saveChat("alice", "plan:1", chat("hello"))).toBe("saved");
    expect(loadChat("alice", "plan:1")).toMatchObject({
      items: items("hello"),
      history: history("hello"),
    });
    // Another rider, or another plan, sees nothing.
    expect(loadChat("bob", "plan:1")).toBeNull();
    expect(loadChat("alice", "plan:2")).toBeNull();
  });

  it("deletes the saved copy when the chat is emptied", () => {
    saveChat("alice", "plan:1", chat("hello"));
    saveChat("alice", "plan:1", { items: [], history: [], cache: null });
    expect(chatKeys()).toEqual([]);
  });

  it("clears every chat, or every chat but one rider's", () => {
    saveChat("alice", "plan:1", chat("a1"));
    saveChat("alice", "plan:2", chat("a2"));
    saveChat("bob", "plan:1", chat("b1"));
    localStorage.setItem("unrelated", "kept");

    clearChats("alice");
    expect(chatKeys()).toEqual([
      `${CHAT_PREFIX}alice:plan:1`,
      `${CHAT_PREFIX}alice:plan:2`,
    ]);
    clearChats();
    expect(chatKeys()).toEqual([]);
    expect(localStorage.getItem("unrelated")).toBe("kept");
  });

  it("deletes one chat, or every rider's chat about a plan", () => {
    saveChat("alice", "plan:1", chat("a1"));
    saveChat("alice", "plan:2", chat("a2"));
    saveChat("bob", "plan:1", chat("b1"));
    deleteChat("alice", "plan:2");
    expect(loadChat("alice", "plan:2")).toBeNull();
    deletePlanChats("plan:1");
    expect(chatKeys()).toEqual([]);
  });

  it("keeps one local key for the unsaved plan until it is replaced", () => {
    const first = localPlanKey();
    expect(first).toMatch(/^local:/);
    expect(localPlanKey()).toBe(first);
    expect(localStorage.getItem(LOCAL_PLAN_KEY)).toBe(first);

    saveChat("alice", first, chat("draft"));
    saveChat("alice", "plan:1", chat("saved plan"));
    const second = rotateLocalPlanKey();
    expect(second).not.toBe(first);
    // The replaced plan's chat is gone; other plans' chats stay.
    expect(loadChat("alice", first)).toBeNull();
    expect(loadChat("alice", "plan:1")).not.toBeNull();
  });

  it("moves or copies a chat to another plan key", () => {
    saveChat("alice", "local:x", chat("draft"));
    transferChat("alice", "local:x", savedPlanKey("p1"), "move");
    expect(loadChat("alice", "local:x")).toBeNull();
    expect(loadChat("alice", "plan:p1")!.items).toEqual(items("draft"));

    transferChat("alice", "plan:p1", "plan:p2", "copy");
    expect(loadChat("alice", "plan:p1")).not.toBeNull();
    expect(loadChat("alice", "plan:p2")!.items).toEqual(items("draft"));
    // Nothing saved: nothing to move.
    transferChat("alice", "plan:none", "plan:p3", "move");
    expect(loadChat("alice", "plan:p3")).toBeNull();
  });

  it("refuses a chat over the size cap and keeps the last copy", () => {
    saveChat("alice", "plan:1", chat("small"));
    const big = "x".repeat(CHAT_MAX_CHARS);
    expect(saveChat("alice", "plan:1", chat(big))).toBe("too-large");
    expect(loadChat("alice", "plan:1")!.items).toEqual(items("small"));
  });

  it("keeps only the most recently saved chats", () => {
    for (let i = 0; i < MAX_SAVED_CHATS + 3; i++) {
      // Older chats have older savedAt values.
      const text = JSON.stringify({
        v: 1,
        savedAt: 1000 + i,
        items: items(`c${i}`),
        history: [],
        cache: null,
      });
      localStorage.setItem(`${CHAT_PREFIX}alice:plan:${i}`, text);
    }
    saveChat("alice", "plan:new", chat("newest"));
    expect(chatKeys()).toHaveLength(MAX_SAVED_CHATS);
    expect(loadChat("alice", "plan:new")).not.toBeNull();
    // The oldest went first.
    for (const i of [0, 1, 2, 3])
      expect(loadChat("alice", `plan:${i}`)).toBeNull();
    expect(loadChat("alice", `plan:${MAX_SAVED_CHATS + 2}`)).not.toBeNull();
  });

  it("ignores a malformed saved chat", () => {
    localStorage.setItem(`${CHAT_PREFIX}alice:plan:1`, "{not json");
    localStorage.setItem(
      `${CHAT_PREFIX}alice:plan:2`,
      JSON.stringify({ v: 2, items: [] }),
    );
    expect(loadChat("alice", "plan:1")).toBeNull();
    expect(loadChat("alice", "plan:2")).toBeNull();
  });

  describe("after a reload cut a turn short", () => {
    const pendingProposal: MessageParam[] = [
      { role: "user", content: "clear down time" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "tool_use", id: "tu_1", name: "propose_edits", input: {} },
        ],
      } as MessageParam,
    ];

    it("answers a dangling tool call so the history stays valid", () => {
      const { history: fixed, repaired } = repairHistory(pendingProposal);
      expect(repaired).toBe(true);
      expect(fixed).toHaveLength(3);
      expect(fixed[2]).toMatchObject({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tu_1", is_error: true }],
      });
      // A finished history is left alone.
      expect(repairHistory(history("done"))).toEqual({
        history: history("done"),
        repaired: false,
      });
    });

    it("loads the repaired history with a note in the chat", () => {
      saveChat("alice", "plan:1", {
        items: [{ kind: "user", text: "clear down time" }],
        history: pendingProposal,
        cache: null,
      });
      const loaded = loadChat("alice", "plan:1")!;
      expect(loaded.history).toHaveLength(3);
      expect(loaded.items[loaded.items.length - 1]).toEqual({
        kind: "notice",
        text: "The last reply was interrupted by a reload.",
      });
    });

    it("notes a question that was still waiting for its reply", () => {
      saveChat("alice", "plan:1", {
        items: [{ kind: "user", text: "hi" }],
        history: [{ role: "user", content: "hi" }],
        cache: null,
      });
      expect(loadChat("alice", "plan:1")!.items.slice(-1)[0]?.kind).toBe(
        "notice",
      );
    });
  });
});
