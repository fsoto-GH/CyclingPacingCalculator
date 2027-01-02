// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppSettingsProvider } from "./AppSettingsProvider";
import {
  useAppSettings,
  type AppSettingsContextValue,
} from "./AppSettingsContext";
import { NUTRITION_DEFAULTS } from "./nutritionSettings";
import {
  loadSettingsFromStorage,
  normalizeUserSettings,
  saveSettingsToStorage,
} from "./userSettings";

const api = vi.hoisted(() => ({
  fetchUserSettings: vi.fn().mockResolvedValue({}),
  putUserSettings: vi.fn().mockResolvedValue(undefined),
  syncUser: vi.fn().mockResolvedValue({
    flags: {
      enable_google_maps: false,
      enable_google_places: false,
      enable_google_geocoding: false,
    },
  }),
}));

const SIGNED_IN = {
  data: { session: { user: { id: "user", email: "" }, access_token: "token" } },
};
const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  emit: (() => {}) as (event: string, session: unknown) => void,
}));
const rides = vi.hoisted(() => ({
  release: vi.fn(),
  keepRidesSynced: vi.fn(),
  wakeRides: vi.fn(),
  forgetRides: vi.fn(),
}));

vi.mock("./api", () => api);
vi.mock("./realtime/rideStore", () => rides);
vi.mock("./config", () => ({ SERVER_FUNCTIONS_ENABLED: true }));
vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: auth.getSession,
      onAuthStateChange: (callback: typeof auth.emit) => {
        auth.emit = callback;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  },
}));

beforeEach(() => {
  auth.getSession.mockResolvedValue(SIGNED_IN);
  rides.keepRidesSynced.mockReturnValue(rides.release);
});

describe("user settings synchronization", () => {
  afterEach(() => {
    localStorage.clear();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    vi.clearAllMocks();
  });

  it("saves nutrition settings locally and reports account sync errors", async () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () =>
        root.render(
          <AppSettingsProvider>
            <Consumer />
          </AppSettingsProvider>,
        ),
      );
      expect(current?.user?.id).toBe("user");
      const nutrition = {
        ...NUTRITION_DEFAULTS,
        sweatRateLph: 0.8,
        sweatSodiumMgL: 750,
      };
      await act(async () => {
        await current?.updateUserSettings({ nutrition });
      });
      expect(api.putUserSettings).toHaveBeenCalledWith(
        expect.objectContaining({ nutrition }),
      );
      expect(loadSettingsFromStorage().nutrition).toEqual(nutrition);

      api.putUserSettings.mockRejectedValueOnce(new Error("network"));
      await act(async () => {
        await expect(
          current?.updateUserSettings({ nutrition }),
        ).rejects.toThrow("network");
      });
    } finally {
      act(() => root.unmount());
    }
  });

  it("uploads settings changed on this device before signing in", async () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    const local = normalizeUserSettings({
      etaMarginOpen: 30,
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    saveSettingsToStorage(local);
    api.fetchUserSettings.mockResolvedValueOnce({
      etaMarginOpen: 10,
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () =>
        root.render(
          <AppSettingsProvider>
            <Consumer />
          </AppSettingsProvider>,
        ),
      );
      expect(current?.userSettings.etaMarginOpen).toBe(30);
      expect(api.putUserSettings).toHaveBeenCalledWith(
        expect.objectContaining({ etaMarginOpen: 30 }),
      );
      expect(localStorage.getItem("user_settings_account")).toBe("user");
    } finally {
      act(() => root.unmount());
    }
  });

  it("ignores a settings fetch that completes after an account switch", async () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    saveSettingsToStorage(
      normalizeUserSettings({
        etaMarginOpen: 30,
        updatedAt: "2026-07-01T00:00:00.000Z",
      }),
    );
    // The first account's fetch is held back until after the switch.
    let resolveFirst: (raw: Record<string, unknown>) => void = () => {};
    api.fetchUserSettings
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        etaMarginOpen: 50,
        updatedAt: "2026-08-01T00:00:00.000Z",
      });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () =>
        root.render(
          <AppSettingsProvider>
            <Consumer />
          </AppSettingsProvider>,
        ),
      );
      expect(current?.user?.id).toBe("user");
      await act(async () =>
        current?.setUser({
          id: "other",
          email: "",
          name: "",
          avatar_url: null,
        }),
      );
      expect(current?.userSettings.etaMarginOpen).toBe(50);
      expect(localStorage.getItem("user_settings_account")).toBe("other");

      // An older account copy: acted on, the device copy would win and upload.
      await act(async () =>
        resolveFirst({
          etaMarginOpen: 10,
          updatedAt: "2026-06-01T00:00:00.000Z",
        }),
      );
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
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    vi.clearAllMocks();
  });

  async function flagsAfterSync(flags: Record<string, boolean>) {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    api.syncUser.mockResolvedValueOnce({ flags });
    const host = document.createElement("div");
    const root = createRoot(host);
    let current: AppSettingsContextValue | undefined;
    function Consumer() {
      current = useAppSettings();
      return null;
    }
    try {
      await act(async () =>
        root.render(
          <AppSettingsProvider>
            <Consumer />
          </AppSettingsProvider>,
        ),
      );
      expect(api.syncUser).toHaveBeenCalledWith("token");
      return current;
    } finally {
      act(() => root.unmount());
    }
  }

  const GOOGLE_OFF = {
    enable_google_maps: false,
    enable_google_places: false,
    enable_google_geocoding: false,
  };

  it("turns the AI assistant and realtime view on when the account has them", async () => {
    const current = await flagsAfterSync({
      ...GOOGLE_OFF,
      enable_realtime_view: true,
      enable_ai_assistant: true,
    });
    expect(current?.enableAiAssistant).toBe(true);
    expect(current?.enableRealtimeView).toBe(true);
  });

  it("keeps the AI assistant off when the flag is false", async () => {
    const current = await flagsAfterSync({
      ...GOOGLE_OFF,
      enable_realtime_view: true,
      enable_ai_assistant: false,
    });
    expect(current?.enableAiAssistant).toBe(false);
    expect(current?.enableRealtimeView).toBe(true);
  });

  it("keeps the AI assistant off when the sync response has no such flag", async () => {
    const current = await flagsAfterSync(GOOGLE_OFF);
    expect(current?.enableAiAssistant).toBe(false);
    expect(current?.enableRealtimeView).toBe(false);
  });
});

describe("the cached Realtime flag", () => {
  const KEY = "ultra-cycling-planner-flag-realtime-user";
  const NO_SESSION = {
    data: { session: null },
    error: { name: "AuthRetryableFetchError" },
  };
  const flags = (realtime: boolean) => ({
    flags: {
      enable_google_maps: true,
      enable_google_places: false,
      enable_google_geocoding: false,
      enable_realtime_view: realtime,
    },
  });
  const session = (id: string) => ({
    user: { id, email: "" },
    access_token: `token-${id}`,
  });
  let root: ReturnType<typeof createRoot>;
  let current: AppSettingsContextValue;
  let seen: (string | null)[];

  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    root = createRoot(document.createElement("div"));
    seen = [];
  });
  afterEach(() => {
    act(() => root.unmount());
    localStorage.clear();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    vi.clearAllMocks();
  });

  function Consumer() {
    current = useAppSettings();
    seen.push(current.realtimeUserId);
    return null;
  }
  const open = () =>
    act(async () =>
      root.render(
        <AppSettingsProvider>
          <Consumer />
        </AppSettingsProvider>,
      ),
    );
  const emit = (event: string, value: unknown) =>
    act(async () => auth.emit(event, value));

  it("is on from the first render after a reload, and stays on when sync agrees", async () => {
    api.syncUser.mockResolvedValueOnce(flags(true));
    await open();
    expect(localStorage.getItem(KEY)).toBe("user");
    expect(seen[0]).toBeNull();
    act(() => root.unmount());

    root = createRoot(document.createElement("div"));
    seen = [];
    api.syncUser.mockResolvedValueOnce(flags(true));
    await open();
    expect(new Set(seen)).toEqual(new Set(["user"]));
    expect(current).toMatchObject({
      enableRealtimeView: true,
      realtimeUserId: "user",
    });
  });

  it("survives a token refresh that can't get through", async () => {
    localStorage.setItem(KEY, "user");
    auth.getSession.mockResolvedValue(NO_SESSION);
    await open();
    await emit("INITIAL_SESSION", null);
    expect(current).toMatchObject({
      user: null,
      enableRealtimeView: true,
      realtimeUserId: "user",
    });
    expect(current.enableGoogleMaps).toBe(false);
    expect(localStorage.getItem(KEY)).toBe("user");
    expect(rides.forgetRides).not.toHaveBeenCalled();
    expect(rides.wakeRides).not.toHaveBeenCalled();
    // Back online.
    await emit("TOKEN_REFRESHED", session("user"));
    expect(rides.wakeRides).toHaveBeenCalledWith("user");
    expect(current).toMatchObject({
      user: { id: "user" },
      realtimeUserId: "user",
    });
    expect(new Set(seen)).toEqual(new Set(["user"]));
  });

  it("goes off when there is no session and no error, a missed sign-out", async () => {
    localStorage.setItem(KEY, "user");
    auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await open();
    expect(current).toMatchObject({
      enableRealtimeView: false,
      realtimeUserId: null,
    });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(rides.forgetRides).toHaveBeenCalledWith("user", {
      keepUnsent: true,
    });
  });

  it("stays on when the sync itself fails", async () => {
    localStorage.setItem(KEY, "user");
    api.syncUser.mockRejectedValueOnce(new Error("network"));
    await open();
    expect(current.realtimeUserId).toBe("user");
  });

  it("goes off when the sync says so", async () => {
    localStorage.setItem(KEY, "user");
    api.syncUser.mockResolvedValueOnce(flags(false));
    await open();
    expect(current).toMatchObject({
      enableRealtimeView: false,
      realtimeUserId: null,
    });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("goes off on SIGNED_OUT, also when the server rejected the refresh", async () => {
    localStorage.setItem(KEY, "user");
    auth.getSession.mockResolvedValue(NO_SESSION);
    await open();
    await emit("SIGNED_OUT", null);
    expect(current).toMatchObject({
      enableRealtimeView: false,
      realtimeUserId: null,
    });
    expect(rides.forgetRides).toHaveBeenCalledWith("user", {
      keepUnsent: true,
    });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("goes off when the app signs out, even if Supabase sends nothing", async () => {
    api.syncUser.mockResolvedValueOnce(flags(true));
    await open();
    act(() => current.setUser(null));
    expect(current.realtimeUserId).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("is replaced when another user signs in", async () => {
    localStorage.setItem(KEY, "user");
    auth.getSession.mockResolvedValue(NO_SESSION);
    await open();
    let answer: (value: unknown) => void = () => {};
    api.syncUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await emit("SIGNED_IN", session("other"));
    expect(current).toMatchObject({
      enableRealtimeView: false,
      realtimeUserId: null,
    });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(rides.forgetRides).toHaveBeenCalledWith("user", {
      keepUnsent: true,
    });
    expect(current.flagsLoading).toBe(false);
    rides.wakeRides.mockClear();
    await act(async () => answer(flags(true)));
    expect(rides.wakeRides).toHaveBeenCalledWith("other");
    expect(current.realtimeUserId).toBe("other");
    expect(localStorage.getItem(KEY)).toBe("other");
  });

  it("ignores a sync answer for a user who has since signed out", async () => {
    let answer: (value: unknown) => void = () => {};
    api.syncUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await open();
    await emit("SIGNED_OUT", null);
    await act(async () => answer(flags(true)));
    expect(current.realtimeUserId).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("says the flags are loading until the first sync answers or fails", async () => {
    let answer: (value: unknown) => void = () => {};
    api.syncUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await open();
    expect(current).toMatchObject({
      authLoading: false,
      flagsLoading: true,
      enableRealtimeView: false,
    });
    await act(async () => answer(flags(true)));
    expect(current).toMatchObject({
      flagsLoading: false,
      enableRealtimeView: true,
    });
    act(() => root.unmount());

    root = createRoot(document.createElement("div"));
    api.syncUser.mockRejectedValueOnce(new Error("network"));
    await open();
    expect(current.flagsLoading).toBe(false);
    act(() => root.unmount());

    root = createRoot(document.createElement("div"));
    auth.getSession.mockResolvedValue(NO_SESSION);
    await open();
    expect(current.flagsLoading).toBe(false);
  });

  it("keeps rides syncing while it is on", async () => {
    localStorage.setItem(KEY, "user");
    auth.getSession.mockResolvedValue(NO_SESSION);
    await open();
    expect(rides.keepRidesSynced).toHaveBeenCalledWith("user");
    expect(rides.release).not.toHaveBeenCalled();
    await emit("SIGNED_OUT", null);
    expect(rides.release).toHaveBeenCalledTimes(1);
  });
});

describe("auth sync on load", () => {
  const FLAGS = {
    enable_google_maps: true,
    enable_google_places: true,
    enable_google_geocoding: true,
  };
  const SESSION = SIGNED_IN.data.session;
  let current: AppSettingsContextValue | undefined;
  let root: ReturnType<typeof createRoot>;
  function Consumer() {
    current = useAppSettings();
    return null;
  }
  const mount = () =>
    act(async () =>
      root.render(
        <StrictMode>
          <AppSettingsProvider>
            <Consumer />
          </AppSettingsProvider>
        </StrictMode>,
      ),
    );
  beforeEach(() => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    vi.clearAllMocks();
    api.syncUser.mockResolvedValue({ flags: FLAGS });
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    localStorage.clear();
    delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    vi.clearAllMocks();
  });

  it("asks once, though Supabase also announces the session it loaded", async () => {
    await mount();
    await act(async () => auth.emit("SIGNED_IN", SESSION));
    expect(api.syncUser).toHaveBeenCalledTimes(1);
    expect(current?.enableGoogleMaps).toBe(true);
    expect(current?.flagsLoading).toBe(false);
  });

  it("asks again when the rider comes back to the tab later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await mount();
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await act(async () => auth.emit("SIGNED_IN", SESSION));
    expect(api.syncUser).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failure, and after a sign-out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.syncUser.mockRejectedValueOnce(new Error("network"));
    await mount();
    expect(current?.enableGoogleMaps).toBe(false);
    expect(current?.flagsLoading).toBe(false);
    await act(async () => auth.emit("SIGNED_IN", SESSION));
    expect(current?.enableGoogleMaps).toBe(true);
    await act(async () => auth.emit("SIGNED_OUT", null));
    expect(current?.enableGoogleMaps).toBe(false);
    await act(async () => auth.emit("SIGNED_IN", SESSION));
    expect(current?.enableGoogleMaps).toBe(true);
    expect(api.syncUser).toHaveBeenCalledTimes(3);
  });

  it("drops an answer that comes after a sign-out", async () => {
    let answer: (res: unknown) => void = () => {};
    api.syncUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await mount();
    await act(async () => auth.emit("SIGNED_OUT", null));
    await act(async () => answer({ flags: FLAGS }));
    expect(current?.enableGoogleMaps).toBe(false);
  });
});
