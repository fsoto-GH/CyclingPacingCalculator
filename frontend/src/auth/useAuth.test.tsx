// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppSettingsProvider } from "../AppSettingsProvider";
import {
  useAppSettings,
  type AppSettingsContextValue,
} from "../AppSettingsContext";
import { logoutRequest, useAuth } from "./useAuth";

// The real Supabase client, so these tests fail if an upgrade changes how it
// signs out. Only the network is fake.
const current = vi.hoisted(() => ({ supabase: null as unknown }));

vi.mock("../supabaseClient", () => ({
  get supabase() {
    return current.supabase;
  },
}));
vi.mock("../config", () => ({ SERVER_FUNCTIONS_ENABLED: true }));
vi.mock("../realtime/rideStore", () => ({
  keepRidesSynced: () => () => {},
  wakeRides: () => {},
  forgetRides: () => {},
}));
vi.mock("../api", () => ({
  fetchUserSettings: async () => ({}),
  putUserSettings: async () => {},
  syncUser: async () => ({
    flags: {
      enable_google_maps: true,
      enable_google_places: true,
      enable_google_geocoding: true,
      enable_realtime_view: true,
      enable_ai_assistant: true,
    },
  }),
}));

const HOUR_S = 3600;
const network = vi.fn<[string, RequestInit?], Promise<Response>>();
const noSignal = () => Promise.reject(new TypeError("Failed to fetch"));
const never = () => new Promise<Response>(() => {});
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

let projects = 0;
let projectUrl = "";
let storageKey = "";
let clients: SupabaseClient[] = [];

const session = (secondsLeft: number, accessToken = "access") => ({
  access_token: accessToken,
  refresh_token: "refresh",
  token_type: "bearer",
  expires_in: HOUR_S,
  expires_at: Math.floor(Date.now() / 1000) + secondsLeft,
  user: {
    id: "rider",
    email: "rider@example.com",
    user_metadata: {},
    app_metadata: {},
  },
});

/** Opens the app: a client that reads whatever session the device has. */
function openClient(): SupabaseClient {
  const client = createClient(projectUrl, "anon", {
    global: { fetch: (url, init) => network(String(url), init) },
  });
  clients.push(client);
  return client;
}

function signedIn(secondsLeft = HOUR_S): SupabaseClient {
  localStorage.setItem(storageKey, JSON.stringify(session(secondsLeft)));
  const client = openClient();
  current.supabase = client;
  return client;
}

const eventsOf = (client: SupabaseClient) => {
  const events: string[] = [];
  client.auth.onAuthStateChange((event) => void events.push(event));
  return events;
};
const setOnline = (online: boolean) =>
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
const requests = (path: string) =>
  network.mock.calls.filter(([url]) => url.includes(path));

beforeEach(() => {
  // Its own project, so clients left from other tests can't reach this one.
  projectUrl = `https://project${++projects}.supabase.co`;
  storageKey = `sb-project${projects}-auth-token`;
  network.mockImplementation(noSignal);
  setOnline(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  await Promise.all(clients.map((client) => client.auth.stopAutoRefresh()));
  clients = [];
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  network.mockReset();
});

describe("Supabase's own signOut with no signal", () => {
  // Why logoutRequest does more than call it. If this fails after an upgrade,
  // the workaround may no longer be needed.
  it.each(["global", "local"] as const)(
    "keeps the session (scope %s)",
    async (scope) => {
      const client = signedIn();
      const events = eventsOf(client);
      const { error } = await client.auth.signOut({ scope });
      expect(error).not.toBeNull();
      expect(localStorage.getItem(storageKey)).not.toBeNull();
      expect(events).not.toContain("SIGNED_OUT");
    },
  );
});

describe("logoutRequest", () => {
  it("signs out everywhere when the server answers", async () => {
    network.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    const events = eventsOf(signedIn());
    await logoutRequest();
    expect(requests("/logout").map(([url]) => url)).toEqual([
      `${projectUrl}/auth/v1/logout?scope=global`,
    ]);
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(events.filter((event) => event === "SIGNED_OUT")).toHaveLength(1);
  });

  it.each([
    ["the browser knows it's offline", false, noSignal],
    ["requests fail", true, noSignal],
    ["the server has a fault", true, () => json({ message: "down" }, 500)],
  ])("removes the session when %s", async (_, online, answer) => {
    network.mockImplementation(answer);
    setOnline(online);
    const events = eventsOf(signedIn());
    await logoutRequest();
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(events.filter((event) => event === "SIGNED_OUT")).toHaveLength(1);

    // As after a reload, back in signal.
    const { data } = await openClient().auth.getSession();
    expect(data.session).toBeNull();
  });

  it("doesn't wait long for a server that never answers", async () => {
    vi.useFakeTimers();
    network.mockImplementation(never);
    signedIn();
    const done = logoutRequest();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("doesn't wait for the retries of an expired session with no signal", async () => {
    vi.useFakeTimers();
    setOnline(false);
    const events = eventsOf(signedIn(-HOUR_S));
    await vi.advanceTimersByTimeAsync(1000);
    expect(requests("/token").length).toBeGreaterThan(0);
    await logoutRequest(); // No timers advanced: it must not need any.
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(events).toContain("SIGNED_OUT");

    await vi.advanceTimersByTimeAsync(120_000);
    expect(localStorage.getItem(storageKey)).toBeNull();
    const tried = requests("/token").length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(requests("/token")).toHaveLength(tried);
  });

  it("drops a session that a refresh under way brings back", async () => {
    vi.useFakeTimers();
    setOnline(false);
    let refreshed!: (answer: Response) => void;
    network.mockImplementation((url) =>
      url.includes("/token")
        ? new Promise((resolve) => (refreshed = resolve))
        : Promise.resolve(new Response(null, { status: 204 })),
    );
    const client = signedIn(-HOUR_S);
    const seen: [string, string | undefined][] = [];
    client.auth.onAuthStateChange(
      (event, now) => void seen.push([event, now?.access_token]),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(requests("/token")).toHaveLength(1);
    await logoutRequest();

    refreshed(
      new Response(JSON.stringify(session(HOUR_S, "renewed")), { status: 200 }),
    );
    await vi.advanceTimersByTimeAsync(100);
    const back = seen.findIndex(([event]) => event === "TOKEN_REFRESHED");
    expect(seen[back]).toEqual(["TOKEN_REFRESHED", "renewed"]);
    expect(seen[back + 1]).toEqual(["SIGNED_OUT", undefined]);
    expect(seen.slice(back + 1).every(([, token]) => !token)).toBe(true);
    expect(localStorage.getItem(storageKey)).toBeNull();
    const [[url, init]] = requests("/logout");
    expect(url).toContain("scope=global");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer renewed",
    );
  });
});

describe("signing out in the app", () => {
  async function signOutState(answer: () => Promise<Response>) {
    network.mockImplementation(answer);
    signedIn();
    const root = createRoot(document.createElement("div"));
    let settings!: AppSettingsContextValue;
    let logout!: () => Promise<void>;
    function Consumer() {
      settings = useAppSettings();
      logout = useAuth().logout;
      return null;
    }
    const state = () => ({
      user: settings.user,
      realtime: settings.realtimeUserId,
      flags: [
        settings.enableGoogleMaps,
        settings.enableGooglePlaces,
        settings.enableGoogleGeocoding,
        settings.enableRealtimeView,
        settings.enableAiAssistant,
      ],
      loading: [settings.authLoading, settings.flagsLoading],
    });
    try {
      await act(async () => {
        root.render(
          <AppSettingsProvider>
            <Consumer />
          </AppSettingsProvider>,
        );
      });
      for (let i = 0; i < 50 && !settings.enableAiAssistant; i++) {
        await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
      }
      expect(state()).toMatchObject({
        user: { id: "rider" },
        realtime: "rider",
        flags: [true, true, true, true, true],
      });
      await act(async () => logout());
      return state();
    } finally {
      await act(async () => root.unmount());
    }
  }

  it("ends in the same state with and without signal", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    try {
      const online = await signOutState(() =>
        Promise.resolve(new Response(null, { status: 204 })),
      );
      const offline = await signOutState(noSignal);
      expect(online).toEqual({
        user: null,
        realtime: null,
        flags: [false, false, false, false, false],
        loading: [false, false],
      });
      expect(offline).toEqual(online);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
