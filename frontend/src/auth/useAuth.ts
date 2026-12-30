import { supabase } from "../supabaseClient";
import { useAppSettings } from "../AppSettingsContext";

/** Initiates Google OAuth login via Supabase Auth. */
export function login() {
  // Keep the deployed path (e.g. GitHub Pages project subpath) instead of
  // redirecting only to origin.
  const redirectTo = window.location.href.split("#")[0];
  supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo,
    },
  });
}

/** How long to wait for the server before signing out on this device alone. */
const SIGN_OUT_WAIT_MS = 5000;

/**
 * Signs out the current user via Supabase Auth: everywhere if the server can be
 * reached, and always on this device.
 */
export async function logoutRequest(): Promise<void> {
  if (!(await signOutEverywhere())) await signOutHere();
}

/**
 * Whether Supabase signed out. Without an answer from the server it keeps the
 * stored session, and with an expired one it first retries for up to 30 s.
 */
async function signOutEverywhere(): Promise<boolean> {
  if (!navigator.onLine) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), SIGN_OUT_WAIT_MS);
  });
  const signedOut = supabase.auth.signOut().then(
    ({ error }) => !error,
    () => false,
  );
  try {
    return await Promise.race([signedOut, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

/** Removes the stored session and sends SIGNED_OUT, without the server. */
async function signOutHere(): Promise<void> {
  // A refresh that was already under way stores a new session if it gets
  // through. Nothing else can: signing in again reloads the page, or happens in
  // another tab, which sends SIGNED_IN.
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event !== "SIGNED_IN" && event !== "TOKEN_REFRESHED") return;
    data.subscription.unsubscribe();
    if (event === "TOKEN_REFRESHED" && session) {
      void removeStoredSession();
      // The server can be reached again, so finish signing out everywhere.
      void supabase.auth.admin.signOut(session.access_token);
    }
  });
  await removeStoredSession();
}

/**
 * What signOut() itself calls once the server has answered. It's private, but
 * every public way to it asks the server first, also with scope "local".
 */
function removeStoredSession(): Promise<void> {
  const auth = supabase.auth as unknown as {
    _removeSession(): Promise<void>;
  };
  return auth._removeSession();
}

/**
 * Convenience hook exposing auth state and actions.
 * Must be used inside <AppSettingsProvider>.
 */
export function useAuth() {
  const { user, setUser, authLoading } = useAppSettings();

  async function logout() {
    await logoutRequest();
    setUser(null);
  }

  return { user, authLoading, login, logout };
}
