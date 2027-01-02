/**
 * The rider's own Anthropic API key (kept in this browser only) and the SDK
 * client built from it. Calls go straight from the browser to the Claude API;
 * the key never reaches the CPC backend.
 */
import Anthropic from "@anthropic-ai/sdk";
import { getKey } from "./keyStore";

export { KEY_STORAGE, clearKey, getKey, hasKey, setKey } from "./keyStore";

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

/** Checks a key with a free request (no tokens). Returns a problem, or null. */
export async function testKey(
  key: string,
  modelId: string,
): Promise<string | null> {
  try {
    await new Anthropic({
      apiKey: key,
      dangerouslyAllowBrowser: true,
    }).models.retrieve(modelId);
    return null;
  } catch (err) {
    return describeError(err);
  }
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
  if (
    err instanceof Anthropic.BadRequestError &&
    /retention/i.test(err.message)
  ) {
    return "This model needs 30-day data retention on your Anthropic account. Turn it on in the Claude Console, or pick another model.";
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
