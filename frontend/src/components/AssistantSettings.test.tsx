// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AppSettingsContext,
  type AppSettingsContextValue,
} from "../AppSettingsContext";
import { CHAT_PREFIX, saveChat } from "../ai/chatStore";
import { getKey, hasKey, setKey } from "../ai/keyStore";
import { USER_SETTINGS_DEFAULTS, type UserSettings } from "../userSettings";
import UserSettingsModal from "./UserSettingsModal";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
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

function renderModal(
  enableAiAssistant: boolean,
  stored: Partial<UserSettings> = {},
) {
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
    userSettings: { ...USER_SETTINGS_DEFAULTS, ...stored },
    updateUserSettings: update,
  };
  act(() =>
    root.render(
      <AppSettingsContext.Provider value={context}>
        <UserSettingsModal
          open
          onClose={() => {}}
          unitSystem="metric"
          initialTab="assistant"
        />
      </AppSettingsContext.Provider>,
    ),
  );
}

const selected = () =>
  host.querySelector('[role="tab"][aria-selected="true"]')!.textContent;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label,
  )!;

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
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, " sk-ant-secretsecret-a1b2 ");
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
    saveChat("alice", "plan:1", {
      items: [{ kind: "user", text: "hi" }],
      history: [],
      cache: null,
    });
    renderModal(true);
    act(() => button("Clear key and chats").click());
    expect(getKey()).toBeNull();
    expect(
      Object.keys(localStorage).filter((k) => k.startsWith(CHAT_PREFIX)),
    ).toEqual([]);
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
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ aiModel: "haiku", aiEffort: "medium" }),
    );
  });
});

describe("Settings: plan review limits", () => {
  const field = (label: string) => {
    const found = [...host.querySelectorAll("label")].find(
      (l) => l.textContent === label,
    );
    return host.querySelector<HTMLInputElement>(`#${found?.htmlFor}`)!;
  };
  const note = () => field("No open stop: note after (h)");
  const warn = () => field("No open stop: warn after (h)");
  const sleep = () => field("No sleep: warn after (h)");
  const values = () => [note(), warn(), sleep()].map((i) => i.value);
  const fill = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const save = () => act(async () => button("Save").click());
  const errors = () =>
    [...host.querySelectorAll("#usm-panel-assistant .field-error")].map(
      (e) => e.textContent,
    );
  const stored = { gapNoteHours: 2.5, gapWarnHours: 5, noSleepHours: 30 };

  it("shows the defaults, or what's stored", () => {
    renderModal(true);
    expect(values()).toEqual(["3", "6", "24"]);
    expect(note().inputMode).toBe("decimal");
    act(() => root.unmount());
    root = createRoot(host);
    renderModal(true, { reviewLimits: stored });
    expect(values()).toEqual(["2.5", "5", "30"]);
  });

  it("saves changed limits, decimals included, and leaves the key, model and effort alone", async () => {
    setKey("sk-ant-secretsecret-a1b2", "alice");
    renderModal(true, { aiModel: "haiku", aiEffort: "medium" });
    fill(note(), "4.5");
    fill(warn(), "7,5");
    fill(sleep(), "20");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewLimits: {
          gapNoteHours: 4.5,
          gapWarnHours: 7.5,
          noSleepHours: 20,
        },
        aiModel: "haiku",
        aiEffort: "medium",
      }),
    );
    expect(getKey()).toBe("sk-ant-secretsecret-a1b2");
  });

  it("keeps stored limits when other settings are saved", async () => {
    renderModal(true, { reviewLimits: stored });
    fill(host.querySelector<HTMLInputElement>("#usm-eta-open")!, "20");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ etaMarginOpen: 20, reviewLimits: stored }),
    );
  });

  it("saves a blank limit as its default", async () => {
    renderModal(true, { reviewLimits: stored });
    fill(note(), "");
    fill(sleep(), " ");
    expect(note().placeholder).toBe("3");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewLimits: { gapNoteHours: 3, gapWarnHours: 5, noSleepHours: 24 },
      }),
    );
  });

  it.each(["0.4", "49", "-3", "abc", "1.2.3"])(
    "rejects %s and opens the tab holding it",
    async (bad) => {
      renderModal(true);
      fill(note(), bad);
      act(() => host.querySelector<HTMLButtonElement>("#usm-tab-map")!.click());
      await save();
      expect(update).not.toHaveBeenCalled();
      expect(selected()).toBe("Assistant");
      expect(errors()).toEqual(["Must be between 0.5 and 48 hours"]);
      expect(note().getAttribute("aria-invalid")).toBe("true");
      expect(
        host.querySelector(".legend-footer .fnm-validation-error")?.textContent,
      ).toBe("The no-open-stop note must be between 0.5 and 48 hours.");
    },
  );

  it("has its own range for the time without sleep", async () => {
    renderModal(true);
    fill(sleep(), "11");
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(errors()).toEqual(["Must be between 12 and 72 hours"]);
  });

  it("needs the warning to come after the note, a blank one counting as its default", async () => {
    renderModal(true);
    fill(note(), "6");
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(errors()).toEqual(["Must be more than the note's 6 hours"]);
    fill(note(), "8");
    fill(warn(), "");
    await save();
    expect(update).not.toHaveBeenCalled();
    fill(warn(), "8.5");
    expect(errors()).toEqual([]);
    await save();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("isn't shown or saved without the assistant", async () => {
    renderModal(false, { reviewLimits: stored });
    expect(host.textContent).not.toContain("Plan review");
    await save();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]).not.toHaveProperty("0.reviewLimits");
  });
});
