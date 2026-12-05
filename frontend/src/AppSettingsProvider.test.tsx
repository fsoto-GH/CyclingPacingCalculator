// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppSettingsProvider } from "./AppSettingsProvider";
import { useAppSettings, type AppSettingsContextValue } from "./AppSettingsContext";
import { NUTRITION_DEFAULTS } from "./nutritionSettings";
import { loadSettingsFromStorage } from "./userSettings";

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
});
