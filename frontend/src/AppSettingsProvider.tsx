import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { syncUser, fetchUserSettings, putUserSettings } from "./api";
import { AppSettingsContext } from "./AppSettingsContext";
import { SERVER_FUNCTIONS_ENABLED } from "./config";
import {
  type UserSettings,
  type StoredUserSettings,
  loadSettingsFromStorage,
  saveSettingsToStorage,
  loadSettingsAccount,
  saveSettingsAccount,
  settingsOnSignIn,
} from "./userSettings";
import { supabase } from "./supabaseClient";
import type { AuthUser } from "./AppSettingsContext";
import { setBackendGeocodingEnabled } from "./calculator/geocode";
import { forgetRides, keepRidesSynced, wakeRides } from "./realtime/rideStore";

/**
 * The last user whose account has Realtime on. A reload with no signal can't
 * ask the server, so the tab goes by this until the server answers.
 */
const REALTIME_USER_KEY = "ultra-cycling-planner-flag-realtime-user";

/**
 * On load Supabase hands over the session and then announces it as a sign-in.
 * It announces it again whenever the rider comes back to the tab, which is
 * worth a new check of the flags, but not this soon after the last.
 */
const SYNC_AGAIN_MS = 60_000;

function loadRealtimeUser(): string | null {
  if (!SERVER_FUNCTIONS_ENABLED) return null;
  try {
    return localStorage.getItem(REALTIME_USER_KEY);
  } catch {
    return null;
  }
}

function saveRealtimeUser(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(REALTIME_USER_KEY, userId);
    else localStorage.removeItem(REALTIME_USER_KEY);
  } catch {
    /* storage is off or full: the tab still works until a reload */
  }
}

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(SERVER_FUNCTIONS_ENABLED);
  const [flagsLoading, setFlagsLoading] = useState(SERVER_FUNCTIONS_ENABLED);
  const [enableGoogleMaps, setEnableGoogleMaps] = useState(false);
  const [enableGooglePlaces, setEnableGooglePlaces] = useState(false);
  const [enableGoogleGeocoding, setEnableGoogleGeocoding] = useState(false);
  // The user Realtime is on for, or null when it is off.
  const [realtimeUser, setRealtimeUser] = useState(loadRealtimeUser);
  const [enableAiAssistant, setEnableAiAssistant] = useState(false);
  const [userSettings, setUserSettingsState] = useState<UserSettings>(
    loadSettingsFromStorage,
  );

  // Never another account's, even in the render before a switch is handled.
  const realtimeUserId =
    user && user.id !== realtimeUser ? null : realtimeUser;

  const authUserId = useRef<string | null>(null);

  const changeRealtimeUser = useCallback((userId: string | null) => {
    setRealtimeUser(userId);
    saveRealtimeUser(userId);
  }, []);

  /**
   * A session arrived, perhaps with a fresh token: send what waited for one.
   * Another account's Realtime flag, and rides, no longer apply.
   */
  const noteAuthUser = useCallback((userId: string) => {
    authUserId.current = userId;
    const cached = loadRealtimeUser();
    if (cached && cached !== userId) {
      saveRealtimeUser(null);
      forgetRides(cached, { keepUnsent: true });
    }
    setRealtimeUser((current) => (current === userId ? current : null));
    wakeRides(userId);
  }, []);

  const applyRealtimeFlag = useCallback(
    (userId: string, enabled: boolean) => {
      // The answer may come after a sign-out or an account switch.
      if (authUserId.current !== userId) return;
      changeRealtimeUser(enabled ? userId : null);
      if (enabled) wakeRides(userId);
    },
    [changeRealtimeUser],
  );

  const lastSync = useRef<{
    userId: string;
    at: number;
    done: Promise<void>;
  } | null>(null);

  /** Upserts the user in our DB and applies their flags. Never rejects. */
  const syncFlags = useCallback(
    (userId: string, accessToken: string): Promise<void> => {
      const last = lastSync.current;
      if (last?.userId === userId && Date.now() - last.at < SYNC_AGAIN_MS)
        return last.done;
      const sync = { userId, at: Date.now(), done: Promise.resolve() };
      lastSync.current = sync;
      sync.done = syncUser(accessToken)
        .then(({ flags }) => {
          // Signed out, switched account or asked again since.
          if (lastSync.current !== sync) return;
          setEnableGoogleMaps(flags.enable_google_maps);
          setEnableGooglePlaces(flags.enable_google_places);
          setEnableGoogleGeocoding(flags.enable_google_geocoding);
          applyRealtimeFlag(userId, Boolean(flags.enable_realtime_view));
          setEnableAiAssistant(Boolean(flags.enable_ai_assistant));
        })
        .catch((err) => {
          if (lastSync.current === sync) lastSync.current = null;
          console.error("[auth] sync failed:", err);
        });
      return sync.done;
    },
    [applyRealtimeFlag],
  );

  /**
   * Signed out. The rider may not have asked to be, so unsent times stay for
   * when they are back; signing out in the app has already removed them.
   */
  const clearRealtime = useCallback(() => {
    const userId = authUserId.current ?? loadRealtimeUser();
    if (userId) forgetRides(userId, { keepUnsent: true });
    authUserId.current = null;
    changeRealtimeUser(null);
  }, [changeRealtimeUser]);

  // Called by the app itself, so null here is an explicit sign-out. (With no
  // signal, Supabase can fail to sign out and then sends no SIGNED_OUT.)
  const setUser = useCallback(
    (next: AuthUser | null) => {
      setUserState(next);
      if (next) noteAuthUser(next.id);
      else clearRealtime();
    },
    [noteAuthUser, clearRealtime],
  );

  // Send logged times even while another tab of the app is showing.
  useEffect(() => {
    if (realtimeUserId) return keepRidesSynced(realtimeUserId);
  }, [realtimeUserId]);

  // The newest settings, so back-to-back updates (e.g. from the fueling
  // planner) each build on the previous one rather than on a stale render.
  const latestSettings = useRef(userSettings);
  latestSettings.current = userSettings;

  // When a rider signs in, reconcile this device's settings with their
  // account's: the newer copy wins (see settingsOnSignIn), and a device copy
  // that wins is uploaded. Either way the result is cached locally.
  // A fetch that completes after sign-out or an account switch is ignored:
  // putUserSettings authenticates at call time, so acting on it would cache
  // one account's settings and upload them as another's.
  useEffect(() => {
    if (!SERVER_FUNCTIONS_ENABLED || !user) return;
    const userId = user.id;
    let obsolete = false;
    fetchUserSettings()
      .then((raw) => {
        if (obsolete) return;
        const { settings, upload } = settingsOnSignIn(
          latestSettings.current,
          raw as StoredUserSettings,
          loadSettingsAccount(),
          userId,
        );
        latestSettings.current = settings;
        setUserSettingsState(settings);
        saveSettingsToStorage(settings);
        saveSettingsAccount(userId);
        if (upload) {
          return putUserSettings({ ...settings }).catch((err) =>
            console.warn("[user_settings] upload failed:", err),
          );
        }
      })
      .catch((err) => {
        if (!obsolete) console.warn("[user_settings] fetch failed:", err);
      });
    // Runs when the user signs out, switches account, or the provider unmounts.
    return () => {
      obsolete = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const updateUserSettings = useCallback(
    async (patch: Partial<UserSettings>) => {
      const next: UserSettings = {
        ...latestSettings.current,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      latestSettings.current = next;
      setUserSettingsState(next);
      saveSettingsToStorage(next);
      if (SERVER_FUNCTIONS_ENABLED && user) {
        await putUserSettings({ ...next });
      }
    },
    [user],
  );

  // Hydrate user from the Supabase session on mount, and keep in sync.
  // Skipped entirely when SERVER_FUNCTIONS_ENABLED is false.
  useEffect(() => {
    if (!SERVER_FUNCTIONS_ENABLED) return;

    setAuthLoading(true);

    // Hydrate from existing session immediately.
    supabase.auth.getSession().then(({ data, error }) => {
      const u = data.session?.user ?? null;
      if (u) noteAuthUser(u.id);
      // No session and no error: nobody is signed in, and the SIGNED_OUT came
      // before this was listening. With an error, a refresh didn't get through.
      else if (!error) clearRealtime();
      setUserState(
        u
          ? {
              id: u.id,
              email: u.email ?? "",
              name:
                (u.user_metadata?.full_name as string | undefined) ??
                (u.user_metadata?.name as string | undefined) ??
                u.email ??
                "",
              avatar_url:
                (u.user_metadata?.avatar_url as string | undefined) ?? null,
            }
          : null,
      );
      if (u && data.session?.access_token) {
        syncFlags(u.id, data.session.access_token).finally(() =>
          setFlagsLoading(false),
        );
      } else {
        setFlagsLoading(false);
      }
      setAuthLoading(false);
    });

    // Keep in sync for sign-in / sign-out events.
    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const u = session?.user ?? null;
        if (u) noteAuthUser(u.id);
        setUserState(
          u
            ? {
                id: u.id,
                email: u.email ?? "",
                name:
                  (u.user_metadata?.full_name as string | undefined) ??
                  (u.user_metadata?.name as string | undefined) ??
                  u.email ??
                  "",
                avatar_url:
                  (u.user_metadata?.avatar_url as string | undefined) ?? null,
              }
            : null,
        );
        if (!u) {
          lastSync.current = null;
          setEnableGoogleMaps(false);
          setEnableGooglePlaces(false);
          setEnableGoogleGeocoding(false);
          setEnableAiAssistant(false);
        }
        // Supabase sends SIGNED_OUT for a real sign-out and when the server
        // rejects the refresh token. A refresh that only fails to get through
        // gives a null session with no such event, and Realtime stays on.
        if (event === "SIGNED_OUT") clearRealtime();

        // Upsert the user in our local DB on every fresh sign-in.
        if (event === "SIGNED_IN" && u && session?.access_token) {
          syncFlags(u.id, session.access_token);
        }
      },
    );

    return () => {
      listener.subscription.unsubscribe();
    };
  }, [noteAuthUser, syncFlags, clearRealtime]);

  useEffect(() => {
    setBackendGeocodingEnabled(
      SERVER_FUNCTIONS_ENABLED && !!user && enableGoogleGeocoding,
    );
  }, [user?.id, enableGoogleGeocoding]);

  return (
    <AppSettingsContext.Provider
      value={{
        user,
        enableServerFunctions: SERVER_FUNCTIONS_ENABLED,
        setUser,
        authLoading,
        flagsLoading,
        enableGoogleMaps,
        enableGooglePlaces,
        enableGoogleGeocoding,
        enableRealtimeView: realtimeUserId !== null,
        realtimeUserId,
        enableAiAssistant,
        userSettings,
        updateUserSettings,
      }}
    >
      {children}
    </AppSettingsContext.Provider>
  );
}
