// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppSettingsContext, type AppSettingsContextValue } from "../AppSettingsContext";
import { CHAT_PREFIX, saveChat } from "../ai/chatStore";
import { getKey, hasKey, setKey } from "../ai/keyStore";
import { USER_SETTINGS_DEFAULTS } from "../userSettings";
import UserSettingsModal from "./UserSettingsModal";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

const update = vi.fn(async () => {});

function renderModal(enableAiAssistant: boolean) {
  update.mockClear();
  const context: AppSettingsContextValue = {
    enableServerFunctions: true,
    user: { id: "alice", email: "", name: "", avatar_url: null },
    setUser: () => {},
    authLoading: false,
    flagsLoading: false,
    enableGoogleMaps: false,
    enableGooglePlaces: false,
    enableGoogleGeocoding: false,
    enableRealtimeView: false,
    realtimeUserId: null,
    enableAiAssistant,
    userSettings: USER_SETTINGS_DEFAULTS,
    updateUserSettings: update,
  };
  act(() => root.render(
    <AppSettingsContext.Provider value={context}>
      <UserSettingsModal open onClose={() => {}} unitSystem="metric" initialTab="assistant" />
    </AppSettingsContext.Provider>,
  ));
}

const selected = () => host.querySelector('[role="tab"][aria-selected="true"]')!.textContent;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;

describe("Settings: Assistant tab", () => {
  it("is there only when the account has the assistant", () => {
    renderModal(false);
    expect(host.querySelector("#usm-tab-assistant")).toBeNull();
    expect(selected()).toBe("Rest stops");
    renderModal(true);
    expect(selected()).toBe("Assistant");
  });

  it("saves the key at once for this account, masked, and never with the settings", async () => {
    renderModal(true);
    const input = host.querySelector<HTMLInputElement>("#assistant-key")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, " sk-ant-secretsecret-a1b2 ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => button("Save key").click());
    expect(hasKey("alice")).toBe(true);
    expect(host.textContent).toContain("sk-ant-…a1b2");
    expect(host.innerHTML).not.toContain("secretsecret");

    await act(async () => button("Save").click());
    expect(update).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(update.mock.calls)).not.toContain("sk-ant");
  });

  it("clears the key and every saved chat", () => {
    setKey("sk-ant-secretsecret-a1b2", "alice");
    saveChat("alice", "plan:1", { items: [{ kind: "user", text: "hi" }], history: [], cache: null });
    renderModal(true);
    act(() => button("Clear key and chats").click());
    expect(getKey()).toBeNull();
    expect(Object.keys(localStorage).filter((k) => k.startsWith(CHAT_PREFIX))).toEqual([]);
    expect(host.querySelector("#assistant-key")).not.toBeNull();
  });

  it("saves the model and effort with the other settings", async () => {
    renderModal(true);
    const pick = (label: string) =>
      act(() =>
        [...host.querySelectorAll<HTMLLabelElement>(".assistant-choice")]
          .find((l) => l.textContent?.startsWith(label))!
          .querySelector("input")!
          .click(),
      );
    pick("Haiku");
    pick("Medium");
    await act(async () => button("Save").click());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ aiModel: "haiku", aiEffort: "medium" }));
  });
});
