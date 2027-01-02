/**
 * The rider's own Anthropic API key, kept in this browser only and bound to
 * the account that saved it: another account signing in on this browser
 * never gets it (useAssistantChats deletes it), and signing out deletes it.
 *
 * No SDK dependency, so CourseForm can clean up without loading the SDK.
 */

export const KEY_STORAGE = "cpc-anthropic-key";
/** The account id that saved the key. */
export const KEY_OWNER_STORAGE = "cpc-anthropic-key-owner";

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** Calls `f` when the key changes, here or in another tab. */
export function subscribeKey(f: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY_STORAGE || e.key === KEY_OWNER_STORAGE)
      f();
  };
  listeners.add(f);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(f);
    window.removeEventListener("storage", onStorage);
  };
}

/** The stored key, whoever saved it (getClient; the panel checks the owner first). */
export function getKey(): string | null {
  try {
    const k = localStorage.getItem(KEY_STORAGE);
    return k && k.trim() ? k.trim() : null;
  } catch {
    return null;
  }
}

function keyOwner(): string | null {
  try {
    return localStorage.getItem(KEY_OWNER_STORAGE);
  } catch {
    return null;
  }
}

/** True when this rider has a key saved. */
export function hasKey(userId: string): boolean {
  return getKey() != null && keyOwner() === userId;
}

/** Saves the rider's key. Throws when storage is unavailable. */
export function setKey(key: string, userId: string): void {
  localStorage.setItem(KEY_STORAGE, key.trim());
  localStorage.setItem(KEY_OWNER_STORAGE, userId);
  changed();
}

export function clearKey(): void {
  try {
    localStorage.removeItem(KEY_STORAGE);
    localStorage.removeItem(KEY_OWNER_STORAGE);
  } catch {
    /* storage unavailable: nothing to clear */
  }
  changed();
}

/** Deletes a key saved by anyone but this rider (or by no known account). */
export function clearKeyUnlessOwnedBy(userId: string): void {
  if (getKey() != null && keyOwner() !== userId) clearKey();
}
