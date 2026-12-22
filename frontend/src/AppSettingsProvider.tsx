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

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(SERVER_FUNCTIONS_ENABLED);
  const [enableGoogleMaps, setEnableGoogleMaps] = useState(false);
  const [enableGooglePlaces, setEnableGooglePlaces] = useState(false);
  const [enableGoogleGeocoding, setEnableGoogleGeocoding] = useState(false);
  const [enableRealtimeView, setEnableRealtimeView] = useState(false);
  const [enableAiAssistant, setEnableAiAssistant] = useState(false);
  const [userSettings, setUserSettingsState] = useState<UserSettings>(
    loadSettingsFromStorage,
  );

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
    supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user ?? null;
      setUser(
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
      if (data.session?.access_token) {
        syncUser(data.session.access_token)
          .then((res) => {
            setEnableGoogleMaps(res.flags.enable_google_maps);
            setEnableGooglePlaces(res.flags.enable_google_places);
            setEnableGoogleGeocoding(res.flags.enable_google_geocoding);
            setEnableRealtimeView(Boolean(res.flags.enable_realtime_view));
            setEnableAiAssistant(Boolean(res.flags.enable_ai_assistant));
          })
          .catch(() => {});
      }
      setAuthLoading(false);
    });

    // Keep in sync for sign-in / sign-out events.
    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const u = session?.user ?? null;
        setUser(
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
          setEnableGoogleMaps(false);
          setEnableGooglePlaces(false);
          setEnableGoogleGeocoding(false);
          setEnableRealtimeView(false);
          setEnableAiAssistant(false);
        }

        // Upsert the user in our local DB on every fresh sign-in.
        if (event === "SIGNED_IN" && session?.access_token) {
          syncUser(session.access_token)
            .then((res) => {
              setEnableGoogleMaps(res.flags.enable_google_maps);
              setEnableGooglePlaces(res.flags.enable_google_places);
              setEnableGoogleGeocoding(res.flags.enable_google_geocoding);
              setEnableRealtimeView(Boolean(res.flags.enable_realtime_view));
              setEnableAiAssistant(Boolean(res.flags.enable_ai_assistant));
            })
            .catch((err) => console.error("[auth] sync failed:", err));
        }
      },
    );

    return () => {
      listener.subscription.unsubscribe();
    };
  }, []);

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
        enableGoogleMaps,
        enableGooglePlaces,
        enableGoogleGeocoding,
        enableRealtimeView,
        enableAiAssistant,
        userSettings,
        updateUserSettings,
      }}
    >
      {children}
    </AppSettingsContext.Provider>
  );
}
