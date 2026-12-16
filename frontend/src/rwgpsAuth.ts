/**
 * RideWithGPS OAuth helpers.
 *
 * Flow:
 *  1. Call startRwgpsOAuth() — opens a popup to /v1/cycling/rwgps/oauth/start.
 *  2. The backend redirects the popup to the RideWithGPS consent page.
 *  3. After the user approves, RWGPS redirects to /v1/cycling/rwgps/oauth/callback.
 *  4. The backend exchanges the code for an access_token and returns a tiny HTML
 *     page that calls window.opener.postMessage({type:'rwgps-token', ...}).
 *  5. startRwgpsOAuth() resolves and the token is stored in localStorage.
 *
 * The stored token is used by frontend RWGPS API calls via
 * Authorization: Bearer <token>.
 *
 * NOTE: The /start endpoint accepts an optional Supabase access token for
 * additional verification when the user is signed in.  When the user is not
 * signed in (self-hosted / SERVER_FUNCTIONS_ENABLED=false), the token is
 * omitted and the backend still allows the RWGPS OAuth flow to proceed.
 */

import { supabase } from "./supabaseClient";

const TOKEN_KEY = "rwgps_access_token";
const USER_ID_KEY = "rwgps_user_id";
const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)
  ?.trim()
  .replace(/\/+$/, "");

// ── Error messages ────────────────────────────────────────────────────────────

/**
 * Turn an RWGPS HTTP status into a message a non-technical user can act on.
 * Pass `routeId` when fetching a route so the message can name it.
 */
export function rwgpsErrorMessage(status: number, routeId?: number): string {
  const what = routeId != null ? `Route ${routeId}` : "That item";
  switch (status) {
    case 401:
      return "Your Ride with GPS connection has expired. Please reconnect and try again.";
    case 403:
      return `${what} is private or you don't have access to it. Check its privacy settings on Ride with GPS.`;
    case 404:
      return routeId != null
        ? `${what} wasn't found on Ride with GPS. Check that this is a route ID, not a collection or ride ID.`
        : `${what} wasn't found on Ride with GPS.`;
    case 429:
      return "Ride with GPS is limiting requests right now. Wait a moment and try again.";
    default:
      return status >= 500
        ? "Ride with GPS is having trouble right now. Please try again in a few minutes."
        : `Couldn't load from Ride with GPS (error ${status}).`;
  }
}

/** A failed RWGPS request; carries the status and, for routes, the route ID. */
export class RwgpsError extends Error {
  readonly status: number;
  readonly routeId?: number;

  constructor(status: number, routeId?: number) {
    super(rwgpsErrorMessage(status, routeId));
    this.name = "RwgpsError";
    this.status = status;
    this.routeId = routeId;
  }
}

/** Public page for a route on ridewithgps.com. */
export function rwgpsRouteUrl(routeId: number): string {
  return `https://ridewithgps.com/routes/${routeId}`;
}

// ── Storage helpers ───────────────────────────────────────────────────────────

export function getRwgpsToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getRwgpsUserId(): number | null {
  const v = localStorage.getItem(USER_ID_KEY);
  return v !== null ? Number(v) : null;
}

export function clearRwgpsAuth(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_ID_KEY);
}

function saveRwgpsAuth(token: string, userId: number): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_ID_KEY, String(userId));
}

// ── OAuth popup ───────────────────────────────────────────────────────────────

interface RwgpsAuthResult {
  token: string;
  userId: number;
}

/**
 * Open a popup window to the RideWithGPS OAuth consent page.
 * Returns a promise that resolves with the access token once the user
 * authorizes, or rejects if the popup is blocked or the user closes it.
 */
export function startRwgpsOAuth(): Promise<RwgpsAuthResult> {
  return new Promise((resolve, reject) => {
    // Open immediately in the user-click call stack. If we await before
    // window.open(), browsers may treat this as a non-user-initiated popup
    // and block it.
    const popup = window.open(
      "about:blank",
      "rwgps-oauth",
      "width=560,height=680,resizable=yes,scrollbars=yes",
    );

    if (!popup) {
      reject(
        new Error(
          "Popup was blocked. Please allow popups for this site and try again.",
        ),
      );
      return;
    }
    const popupWindow = popup;

    let settled = false;

    function fail(err: Error) {
      if (settled) return;
      settled = true;
      clearInterval(closedTimer);
      window.removeEventListener("message", onMessage);
      try {
        popupWindow.close();
      } catch {
        // ignore close errors
      }
      reject(err);
    }

    function onMessage(event: MessageEvent) {
      if (event.data?.type !== "rwgps-token") return;
      settled = true;
      clearInterval(closedTimer);
      window.removeEventListener("message", onMessage);

      const { token, userId } = event.data as RwgpsAuthResult & {
        type: string;
      };
      saveRwgpsAuth(token, userId);
      resolve({ token, userId });
    }

    window.addEventListener("message", onMessage);

    // Resolve Supabase session after opening popup, then navigate popup to
    // the backend start endpoint. The access token is optional — if the user
    // is not signed into Supabase the backend will still allow the RWGPS flow.
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        const accessToken = data.session?.access_token ?? "";

        const state = encodeURIComponent(window.location.origin);
        const base = API_BASE ?? "";
        const url = accessToken
          ? `${base}/v1/cycling/rwgps/oauth/start?state=${state}&access_token=${encodeURIComponent(accessToken)}`
          : `${base}/v1/cycling/rwgps/oauth/start?state=${state}`;
        try {
          popupWindow.location.href = url;
        } catch {
          fail(new Error("Failed to launch authorization popup."));
        }
      })
      .catch(() => {
        // Even if we can't read the session, proceed without a token.
        const state = encodeURIComponent(window.location.origin);
        const base = API_BASE ?? "";
        try {
          popupWindow.location.href = `${base}/v1/cycling/rwgps/oauth/start?state=${state}`;
        } catch {
          fail(new Error("Failed to launch authorization popup."));
        }
      });

    // Detect if the user closes the popup without completing auth.
    const closedTimer = setInterval(() => {
      if (popupWindow.closed && !settled) {
        fail(new Error("Authorization cancelled."));
      }
    }, 500);
  });
}
