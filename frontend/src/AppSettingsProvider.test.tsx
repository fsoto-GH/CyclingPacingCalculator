// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppSettingsProvider } from "./AppSettingsProvider";
import { useAppSettings, type AppSettingsContextValue } from "./AppSettingsContext";
import { NUTRITION_DEFAULTS } from "./nutritionSettings";
import { loadSettingsFromStorage, normalizeUserSettings, saveSettingsToStorage } from "./userSettings";

const api = vi.hoisted(() => ({
  fetchUserSettings: vi.fn().mockResolvedValue({}),
  putUserSettings: vi.fn().mockResolvedValue(undefined),
  syncUser: vi.fn().mockResolvedValue({
    flags: { enable_google_maps: false, enable_google_places: false, enable_google_geocoding: false },
  }),
}));

vi.mock("./api", () => api);
vi.mock("./config", () => ({ SERVER_FUNCTIONS_ENABLED: true }));
vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: "user", email: "" }, access_token: "token" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

describe("user settings synchronization", () => {
  afterEach(() => {
    localStorage.clear();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    vi.clearAllMocks();
  });

  it("saves nutrition settings locally and reports account sync errors", async () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () => root.render(<AppSettingsProvider><Consumer /></AppSettingsProvider>));
      expect(current?.user?.id).toBe("user");
      const nutrition = { ...NUTRITION_DEFAULTS, sweatRateLph: 0.8, sweatSodiumMgL: 750 };
      await act(async () => { await current?.updateUserSettings({ nutrition }); });
      expect(api.putUserSettings).toHaveBeenCalledWith(expect.objectContaining({ nutrition }));
      expect(loadSettingsFromStorage().nutrition).toEqual(nutrition);

      api.putUserSettings.mockRejectedValueOnce(new Error("network"));
      await act(async () => {
        await expect(current?.updateUserSettings({ nutrition })).rejects.toThrow("network");
      });
    } finally {
      act(() => root.unmount());
    }
  });

  it("uploads settings changed on this device before signing in", async () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
    const local = normalizeUserSettings({ etaMarginOpen: 30, updatedAt: "2026-07-01T00:00:00.000Z" });
    saveSettingsToStorage(local);
    api.fetchUserSettings.mockResolvedValueOnce({ etaMarginOpen: 10, updatedAt: "2026-06-01T00:00:00.000Z" });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () => root.render(<AppSettingsProvider><Consumer /></AppSettingsProvider>));
      expect(current?.userSettings.etaMarginOpen).toBe(30);
      expect(api.putUserSettings).toHaveBeenCalledWith(expect.objectContaining({ etaMarginOpen: 30 }));
      expect(localStorage.getItem("user_settings_account")).toBe("user");
    } finally {
      act(() => root.unmount());
    }
  });

  it("ignores a settings fetch that completes after an account switch", async () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
    saveSettingsToStorage(normalizeUserSettings({ etaMarginOpen: 30, updatedAt: "2026-07-01T00:00:00.000Z" }));
    // The first account's fetch is held back until after the switch.
    let resolveFirst: (raw: Record<string, unknown>) => void = () => {};
    api.fetchUserSettings
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ etaMarginOpen: 50, updatedAt: "2026-08-01T00:00:00.000Z" });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () => root.render(<AppSettingsProvider><Consumer /></AppSettingsProvider>));
      expect(current?.user?.id).toBe("user");
      await act(async () => current?.setUser({ id: "other", email: "", name: "", avatar_url: null }));
      expect(current?.userSettings.etaMarginOpen).toBe(50);
      expect(localStorage.getItem("user_settings_account")).toBe("other");

      // An older account copy: acted on, the device copy would win and upload.
      await act(async () => resolveFirst({ etaMarginOpen: 10, updatedAt: "2026-06-01T00:00:00.000Z" }));
      expect(api.putUserSettings).not.toHaveBeenCalled();
      expect(current?.userSettings.etaMarginOpen).toBe(50);
      expect(localStorage.getItem("user_settings_account")).toBe("other");
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("feature flags from the auth sync", () => {
  afterEach(() => {
    localStorage.clear();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    vi.clearAllMocks();
  });

  async function flagsAfterSync(flags: Record<string, boolean>) {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
    api.syncUser.mockResolvedValueOnce({ flags });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () => root.render(<AppSettingsProvider><Consumer /></AppSettingsProvider>));
      expect(api.syncUser).toHaveBeenCalledWith("token");
      return current;
    } finally {
      act(() => root.unmount());
    }
  }

  const GOOGLE_OFF = { enable_google_maps: false, enable_google_places: false, enable_google_geocoding: false };

  it("turns the AI assistant and realtime view on when the account has them", async () => {
    const current = await flagsAfterSync({ ...GOOGLE_OFF, enable_realtime_view: true, enable_ai_assistant: true });
    expect(current?.enableAiAssistant).toBe(true);
    expect(current?.enableRealtimeView).toBe(true);
  });

  it("keeps the AI assistant off when the flag is false", async () => {
    const current = await flagsAfterSync({ ...GOOGLE_OFF, enable_realtime_view: true, enable_ai_assistant: false });
    expect(current?.enableAiAssistant).toBe(false);
    expect(current?.enableRealtimeView).toBe(true);
  });

  it("keeps the AI assistant off when the sync response has no such flag", async () => {
    const current = await flagsAfterSync(GOOGLE_OFF);
    expect(current?.enableAiAssistant).toBe(false);
    expect(current?.enableRealtimeView).toBe(false);
  });
});
