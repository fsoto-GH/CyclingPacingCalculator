/**
 * The rider's own Anthropic API key (kept in this browser only) and the SDK
 * client built from it. Calls go straight from the browser to the Claude API;
 * the key never reaches the CPC backend.
 */
import Anthropic from "@anthropic-ai/sdk";

export const KEY_STORAGE = "cpc-anthropic-key";

export function getKey(): string | null {
  try {
    const k = localStorage.getItem(KEY_STORAGE);
    return k && k.trim() ? k.trim() : null;
  } catch {
    return null;
  }
}

export function hasKey(): boolean {
  return getKey() != null;
}

export function setKey(key: string): void {
  localStorage.setItem(KEY_STORAGE, key.trim());
  client = null;
}

export function clearKey(): void {
  try {
    localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* storage unavailable: nothing to clear */
  }
  client = null;
}

let client: Anthropic | null = null;
let clientKey: string | null = null;

/** The SDK client for the stored key. Throws when no key is saved. */
export function getClient(): Anthropic {
  const key = getKey();
  if (!key) throw new Error("No Anthropic API key saved.");
  if (!client || clientKey !== key) {
    client = new Anthropic({
      apiKey: key,
      // Acceptable here: it is the rider's own key, used on the rider's own
      // device, and never sent anywhere but api.anthropic.com.
      dangerouslyAllowBrowser: true,
    });
    clientKey = key;
  }
  return client;
}

/** True for an abort the rider caused (closing the panel, New chat). */
export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Anthropic.APIUserAbortError ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/** A short message for the panel, by SDK error type (most specific first). */
export function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) {
    return "Your API key was rejected. Check it, or clear it and paste a new one.";
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return "Your API key isn't allowed to use this model.";
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "Rate limited by Anthropic. Wait a moment and try again.";
  }
  if (err instanceof Anthropic.BadRequestError) {
    return `The request was rejected: ${err.message}`;
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "Couldn't reach Anthropic. Check your connection and try again.";
  }
  if (err instanceof Anthropic.InternalServerError) {
    return "Anthropic's service had a problem. Try again in a moment.";
  }
  if (err instanceof Anthropic.APIError) {
    return `Anthropic API error${err.status ? ` ${err.status}` : ""}: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}
