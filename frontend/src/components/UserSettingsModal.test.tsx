// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AppSettingsContext,
  type AppSettingsContextValue,
} from "../AppSettingsContext";
import { USER_SETTINGS_DEFAULTS } from "../userSettings";
import UserSettingsModal from "./UserSettingsModal";

describe("nutrition settings modal", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  function renderModal(
    update: AppSettingsContextValue["updateUserSettings"],
    onClose: () => void,
    signedIn = true,
  ) {
    const context: AppSettingsContextValue = {
      enableServerFunctions: true,
      user: signedIn
        ? { id: "user", email: "", name: "", avatar_url: null }
        : null,
      setUser: () => {},
      authLoading: false,
      flagsLoading: false,
      enableGoogleMaps: false,
      enableGooglePlaces: false,
      enableGoogleGeocoding: false,
      enableRealtimeView: false,
      realtimeUserId: null,
      enableAiAssistant: false,
      userSettings: USER_SETTINGS_DEFAULTS,
      updateUserSettings: update,
    };
    act(() =>
      root.render(
        <AppSettingsContext.Provider value={context}>
          <UserSettingsModal open onClose={onClose} unitSystem="metric" />
        </AppSettingsContext.Provider>,
      ),
    );
    openTab("Fueling");
  }

  function tabButton(label: string) {
    const tab = [
      ...host.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ].find((item) => item.textContent === label);
    expect(tab).toBeDefined();
    return tab!;
  }

  function openTab(label: string) {
    act(() => tabButton(label).click());
  }

  function shownPanel() {
    return [...host.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter(
      (panel) => !panel.hidden,
    );
  }

  function fill(id: string, value: string) {
    const input = host.querySelector<HTMLInputElement>(`#${id}`);
    expect(input).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(input, value);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function save() {
    const button = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === "Save",
    );
    expect(button).toBeDefined();
    await act(async () => {
      button?.click();
    });
  }

  it("saves editable nutrition defaults and optional measurements", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn();
    renderModal(update, close);
    fill("usm-nutrition-sipCadenceMin", "12");
    fill("usm-nutrition-solidOffsetMin", "6");
    fill("usm-nutrition-targetCarbsGph", "80");
    openTab("Sweat");
    fill("usm-nutrition-sweatRateLph", "0.8");
    fill("usm-nutrition-sweatSodiumMgL", "750");
    fill("usm-nutrition-sodiumSharePct", "75");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        nutrition: expect.objectContaining({
          sipCadenceMin: 12,
          solidOffsetMin: 6,
          sweatRateLph: 0.8,
          sweatSodiumMgL: 750,
          targetCarbsGph: 80,
          targetSodiumMgph: null,
          sodiumSharePct: 75,
        }),
      }),
    );
    expect(close).toHaveBeenCalled();
  });

  it("does not save invalid values and shows account sync failures", async () => {
    const update = vi.fn().mockRejectedValue(new Error("network"));
    const close = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderModal(update, close);
    fill("usm-nutrition-solidOffsetMin", "10");
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(host.querySelector(".fnm-validation-error")?.textContent).toContain(
      "less than sip cadence",
    );
    fill("usm-nutrition-solidOffsetMin", "5");
    await save();
    expect(update).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(host.querySelector(".fnm-validation-error")?.textContent).toContain(
      "Could not sync",
    );
  });

  it("opens for signed-out riders, saving on this device", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn();
    renderModal(update, close, false);
    expect(
      host.querySelector(".user-settings-storage-note")?.textContent,
    ).toContain("Saved on this device");
    fill("usm-nutrition-targetCarbsGph", "70");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        nutrition: expect.objectContaining({ targetCarbsGph: 70 }),
      }),
    );
    expect(close).toHaveBeenCalled();
  });
  it("shows one tab's panel at a time", () => {
    renderModal(vi.fn(), vi.fn());
    expect(shownPanel()).toHaveLength(1);
    expect(shownPanel()[0].id).toBe("usm-panel-fueling");
    expect(tabButton("Fueling").getAttribute("aria-selected")).toBe("true");
    openTab("Map");
    expect(shownPanel()[0].id).toBe("usm-panel-map");
    expect(tabButton("Fueling").getAttribute("aria-selected")).toBe("false");
  });

  it("moves between tabs with the arrow keys", () => {
    renderModal(vi.fn(), vi.fn());
    const tab = tabButton("Fueling");
    act(() => {
      tab.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    expect(shownPanel()[0].id).toBe("usm-panel-sweat");
    act(() => {
      tabButton("Sweat").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      );
    });
    expect(shownPanel()[0].id).toBe("usm-panel-stops");
  });

  it("saves the course cue cut-off in km and rejects one out of range", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    renderModal(update, vi.fn());
    openTab("Race Sheet");
    expect(host.querySelector<HTMLInputElement>("#usm-cue-min")?.value).toBe(
      "2.4",
    );
    fill("usm-cue-min", "0");
    openTab("Map");
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(shownPanel()[0].id).toBe("usm-panel-raceSheet");
    expect(host.querySelector(".fnm-validation-error")?.textContent).toContain(
      "cut-off",
    );
    fill("usm-cue-min", "3");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ cueUnpavedMinKm: 3 }),
    );
  });

  it("saves which climbs are listed", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    renderModal(update, vi.fn());
    openTab("Race Sheet");
    const select = host.querySelector<HTMLSelectElement>("#usm-climb-min-cat")!;
    expect(select.value).toBe("4");
    act(() => {
      select.value = "3";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    fill("usm-climb-steep-pct", "2");
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(host.querySelector(".fnm-validation-error")?.textContent).toContain(
      "Steep pitch",
    );
    fill("usm-climb-steep-pct", "9");
    await save();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ climbMinCat: "3", climbSteepPct: 9 }),
    );

    const off = host.querySelector<HTMLInputElement>("#usm-climb-steep-on")!;
    act(() => off.click());
    await save();
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ climbSteepPct: null }),
    );
  });

  it("opens the tab holding an invalid value on save", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    renderModal(update, vi.fn());
    openTab("Sweat");
    fill("usm-nutrition-sodiumSharePct", "150");
    openTab("Map");
    await save();
    expect(update).not.toHaveBeenCalled();
    expect(shownPanel()[0].id).toBe("usm-panel-sweat");
  });
});
