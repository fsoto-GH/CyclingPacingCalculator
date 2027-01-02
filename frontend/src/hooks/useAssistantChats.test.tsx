// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHAT_PREFIX, loadChat, saveChat } from "../ai/chatStore";
import { KEY_STORAGE, getKey, setKey } from "../ai/keyStore";
import { forgetAssistantData, useAssistantChats } from "./useAssistantChats";

type Api = ReturnType<typeof useAssistantChats>;

let host: HTMLDivElement;
let root: Root;
let api: Api;

function Harness({
  userId,
  planId,
  authReady,
}: {
  userId: string | null;
  planId: string | null;
  authReady: boolean;
}) {
  api = useAssistantChats(userId, planId, authReady);
  return null;
}

const render = (
  userId: string | null,
  planId: string | null = null,
  authReady = true,
) =>
  act(() =>
    root.render(
      <Harness userId={userId} planId={planId} authReady={authReady} />,
    ),
  );

const chat = (text: string) => ({
  items: [{ kind: "user" as const, text }],
  history: [{ role: "user" as const, content: text }],
  cache: null,
});
const chatKeys = () =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith(CHAT_PREFIX))
    .sort();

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

describe("useAssistantChats", () => {
  describe("privacy", () => {
    it("deletes other accounts' chats when someone signs in, and keeps their own", () => {
      saveChat("alice", "plan:1", chat("alice's"));
      saveChat("bob", "plan:1", chat("bob's"));
      render(null, null, false);
      // Still checking the session: nothing is deleted.
      expect(chatKeys()).toHaveLength(2);
      render("bob");
      expect(chatKeys()).toEqual([`${CHAT_PREFIX}bob:plan:1`]);
    });

    it("deletes every chat and the key on sign-out", () => {
      saveChat("alice", "plan:1", chat("a"));
      saveChat("alice", "plan:2", chat("b"));
      setKey("sk-ant-alice", "alice");
      forgetAssistantData();
      expect(chatKeys()).toEqual([]);
      expect(getKey()).toBeNull();
    });

    it("deletes chats and the key when the session ends (sign-out here or in another tab)", () => {
      render("alice");
      saveChat("alice", "plan:1", chat("a"));
      setKey("sk-ant-alice", "alice");
      render(null);
      expect(chatKeys()).toEqual([]);
      expect(getKey()).toBeNull();
    });

    it("keeps everything while a reload checks the session, then keeps the rider's own", () => {
      saveChat("alice", "plan:1", chat("a"));
      setKey("sk-ant-alice", "alice");
      render(null, null, false);
      render("alice", null, true);
      expect(chatKeys()).toEqual([`${CHAT_PREFIX}alice:plan:1`]);
      expect(getKey()).toBe("sk-ant-alice");
    });

    it("deletes chats and the key when the session ended while the page was closed", () => {
      saveChat("alice", "plan:1", chat("a"));
      setKey("sk-ant-alice", "alice");
      // The page opens with nobody signed in and the check still running…
      render(null, null, false);
      expect(getKey()).toBe("sk-ant-alice");
      // …and the check finds no session.
      render(null, null, true);
      expect(chatKeys()).toEqual([]);
      expect(getKey()).toBeNull();
    });

    it("keeps a rider's own key at sign-in and deletes anyone else's", () => {
      setKey("sk-ant-alice", "alice");
      render("alice");
      expect(getKey()).toBe("sk-ant-alice");
      act(() => root.unmount());
      root = createRoot(host);
      render("bob");
      expect(getKey()).toBeNull();
    });

    it("deletes a key saved before keys had an owner", () => {
      localStorage.setItem(KEY_STORAGE, "sk-ant-legacy");
      render("alice");
      expect(getKey()).toBeNull();
    });
  });

  it("starts on the saved plan's chat, or the unsaved plan's", () => {
    render("alice", "p1");
    expect(api.chatKey).toBe("plan:p1");
    act(() => root.unmount());
    root = createRoot(host);
    render("alice");
    expect(api.chatKey).toMatch(/^local:/);
  });

  it("gives a replaced unsaved plan a new chat and deletes the old one", () => {
    render("alice");
    const first = api.chatKey;
    saveChat("alice", first, chat("draft"));
    const epoch = api.chatEpoch;
    act(() => api.newUnsavedPlan());
    expect(api.chatKey).toMatch(/^local:/);
    expect(api.chatKey).not.toBe(first);
    expect(api.chatEpoch).toBe(epoch + 1);
    expect(loadChat("alice", first)).toBeNull();
  });

  it("switches to a loaded plan's chat, replacing the panel", () => {
    render("alice");
    const epoch = api.chatEpoch;
    act(() => api.openSavedPlan("p7"));
    expect(api.chatKey).toBe("plan:p7");
    expect(api.chatEpoch).toBe(epoch + 1);
  });

  it("moves the unsaved plan's chat to the plan it was saved as, keeping the panel", () => {
    render("alice");
    const local = api.chatKey;
    saveChat("alice", local, chat("draft"));
    const epoch = api.chatEpoch;
    act(() => api.planSaved("p2"));
    expect(api.chatKey).toBe("plan:p2");
    expect(api.chatEpoch).toBe(epoch);
    expect(loadChat("alice", "plan:p2")!.items[0].text).toBe("draft");
    expect(loadChat("alice", local)).toBeNull();
  });

  it("copies a saved plan's chat when it is saved as a new plan", () => {
    render("alice", "p1");
    saveChat("alice", "plan:p1", chat("about p1"));
    act(() => api.planSaved("p2"));
    expect(loadChat("alice", "plan:p1")).not.toBeNull();
    expect(loadChat("alice", "plan:p2")!.items[0].text).toBe("about p1");
  });

  it("uses the key current when an async save finishes, not when it started", () => {
    render("alice", "p1");
    // A save starts on plan p1 and captures the callback…
    const { planSaved } = api;
    // …the rider loads p5 while it is in flight…
    act(() => api.openSavedPlan("p5"));
    saveChat("alice", "plan:p5", chat("about p5"));
    // …and the save finishes.
    act(() => planSaved("p9"));
    expect(loadChat("alice", "plan:p9")!.items[0].text).toBe("about p5");
  });

  it("keeps the chat when the saved plan is deleted elsewhere", () => {
    render("alice", "p1");
    saveChat("alice", "plan:p1", chat("about p1"));
    act(() => api.planGone());
    expect(api.chatKey).toMatch(/^local:/);
    expect(loadChat("alice", api.chatKey)!.items[0].text).toBe("about p1");
    expect(loadChat("alice", "plan:p1")).toBeNull();
  });
});
