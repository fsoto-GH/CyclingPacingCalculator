/**
 * Saved assistant chats: one per signed-in rider and plan, in localStorage,
 * so a chat survives a reload.
 *
 * Privacy: a chat holds a summary of the rider's plan, so it stays on this
 * device and is keyed by the rider's account id. The panel only ever loads
 * the signed-in rider's own chats. All chats are deleted on sign-out and on
 * Clear key, and another rider's chats are deleted when someone signs in.
 *
 * This module has no SDK dependency, so CourseForm can import it without
 * loading the assistant.
 */
import type { MessageParam } from "./agentLoop";
import type { Effort, ModelKey } from "./models";

/** One entry in the chat as the rider sees it. */
export type ChatItem =
  | { kind: "user" | "assistant"; text: string }
  | { kind: "notice"; text: string }
  /** A request that failed; kept in the chat so a resent message makes sense. */
  | { kind: "error"; text: string };

/** The last request's prompt-cache use, for the status under the chat box. */
export interface CacheInfo {
  /** When the request started (ms): the cache lifetime counts from here. */
  startedAt: number;
  /** Tokens read from the cache. */
  read: number;
  /** Tokens written to the cache. */
  written: number;
  /** Tokens sent without the cache. */
  uncached: number;
  /** The model that wrote the cache: another model can't read it. */
  model?: ModelKey;
}

/** The model and effort a chat is using. */
export interface ChatSettings {
  model: ModelKey;
  /** Sent with every request; fixed once the chat has started. */
  baseEffort: Effort;
  /** The effort in force now (changes after the start are in the history). */
  effort: Effort;
}

export interface SavedChat {
  v: 1;
  savedAt: number;
  items: ChatItem[];
  /** The conversation as sent to the API, thinking blocks included. */
  history: MessageParam[];
  cache: CacheInfo | null;
  /** Absent in chats saved before riders could choose. */
  settings?: ChatSettings | null;
  /** Estimated cost of this chat so far, USD. */
  cost?: number;
}

export const CHAT_PREFIX = "cpc-assistant-chat:";
/** Saved chats are capped at about 1 MB of text each. */
export const CHAT_MAX_CHARS = 1_000_000;
/** The most chats kept; the least recently saved go first. */
export const MAX_SAVED_CHATS = 20;
/** The id of the unsaved plan in the form (see localPlanKey). */
export const LOCAL_PLAN_KEY = "cpc-assistant-local-plan";

/** The chat key of a plan saved to the rider's account. */
export const savedPlanKey = (planId: string) => `plan:${planId}`;

function storageKey(userId: string, planKey: string): string {
  return `${CHAT_PREFIX}${userId}:${planKey}`;
}

function allChatKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(CHAT_PREFIX)) keys.push(key);
    }
  } catch {
    // Storage unavailable: nothing saved.
  }
  return keys;
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing to remove.
  }
}

/** The chat key of the unsaved plan in the form, created on first use. */
export function localPlanKey(): string {
  try {
    const existing = localStorage.getItem(LOCAL_PLAN_KEY);
    if (existing) return existing;
    const created = `local:${crypto.randomUUID()}`;
    localStorage.setItem(LOCAL_PLAN_KEY, created);
    return created;
  } catch {
    return "local:session";
  }
}

/**
 * Starts a new unsaved plan (the form was reset or replaced): its chat is
 * new, and every rider's chat about the replaced one is deleted.
 */
export function rotateLocalPlanKey(): string {
  deletePlanChats(localPlanKey());
  try {
    localStorage.removeItem(LOCAL_PLAN_KEY);
  } catch {
    // Storage unavailable.
  }
  return localPlanKey();
}

/**
 * A reload can cut a turn short. A dangling tool call (a proposal waiting
 * for Apply, or a request in flight) gets an error result, so the history
 * stays valid for the API.
 */
export function repairHistory(history: MessageParam[]): {
  history: MessageParam[];
  repaired: boolean;
} {
  const last = history[history.length - 1];
  if (!last || last.role !== "assistant" || typeof last.content === "string") {
    return { history, repaired: false };
  }
  const calls = last.content.filter((b) => b.type === "tool_use");
  if (calls.length === 0) return { history, repaired: false };
  return {
    history: [
      ...history,
      {
        role: "user",
        content: calls.map((c) => ({
          type: "tool_result" as const,
          tool_use_id: (c as { id: string }).id,
          is_error: true,
          content:
            "Not run: the page was reloaded before this finished. Nothing was changed.",
        })),
      },
    ],
    repaired: true,
  };
}

function isSavedChat(x: unknown): x is SavedChat {
  const c = x as SavedChat | null;
  return (
    !!c &&
    c.v === 1 &&
    typeof c.savedAt === "number" &&
    Array.isArray(c.items) &&
    Array.isArray(c.history) &&
    c.items.every(
      (i) => i && typeof i.kind === "string" && typeof i.text === "string",
    )
  );
}

/** The rider's saved chat for a plan, repaired after a reload, or null. */
export function loadChat(userId: string, planKey: string): SavedChat | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(storageKey(userId, planKey));
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isSavedChat(parsed)) return null;
  const { history, repaired } = repairHistory(parsed.history);
  // The last thing the rider sent got no reply (a request in flight or a
  // proposal waiting at reload): say so, so the chat makes sense.
  const lastItem = parsed.items[parsed.items.length - 1];
  const interrupted =
    repaired ||
    (history[history.length - 1]?.role === "user" && lastItem?.kind === "user");
  const items: ChatItem[] = interrupted
    ? [
        ...parsed.items,
        { kind: "notice", text: "The last reply was interrupted by a reload." },
      ]
    : parsed.items;
  return { ...parsed, items, history, cache: parsed.cache ?? null };
}

export type SaveResult = "saved" | "too-large" | "failed";

/** Saves the rider's chat for a plan; an empty chat deletes it. */
export function saveChat(
  userId: string,
  planKey: string,
  chat: Pick<SavedChat, "items" | "history" | "cache" | "settings" | "cost">,
): SaveResult {
  const key = storageKey(userId, planKey);
  if (chat.items.length === 0 && chat.history.length === 0) {
    remove(key);
    return "saved";
  }
  // savedAt near the start of the text, so pruning can read it without
  // parsing the whole chat.
  const { items, history, cache, settings, cost } = chat;
  const saved: SavedChat = {
    v: 1,
    savedAt: Date.now(),
    items,
    history,
    cache,
    settings,
    cost,
  };
  const text = JSON.stringify(saved);
  if (text.length > CHAT_MAX_CHARS) return "too-large";
  try {
    localStorage.setItem(key, text);
  } catch {
    return "failed";
  }
  prune();
  return "saved";
}

/** Keeps the MAX_SAVED_CHATS most recently saved chats. */
function prune() {
  const keys = allChatKeys();
  if (keys.length <= MAX_SAVED_CHATS) return;
  const dated = keys.map((key) => {
    let savedAt = 0;
    try {
      const head = localStorage.getItem(key)?.slice(0, 40) ?? "";
      savedAt = Number(/"savedAt":(\d+)/.exec(head)?.[1] ?? 0);
    } catch {
      // Unreadable: pruned first.
    }
    return { key, savedAt };
  });
  dated.sort((a, b) => b.savedAt - a.savedAt);
  for (const { key } of dated.slice(MAX_SAVED_CHATS)) remove(key);
}

export function deleteChat(userId: string, planKey: string) {
  remove(storageKey(userId, planKey));
}

/** Deletes every rider's chat about a plan (the plan was deleted or replaced). */
export function deletePlanChats(planKey: string) {
  for (const key of allChatKeys()) if (key.endsWith(`:${planKey}`)) remove(key);
}

/**
 * Gives the rider's chat to another plan key: moved when an unsaved plan is
 * saved, copied when a saved plan is saved as a new one (both keep it).
 */
export function transferChat(
  userId: string,
  from: string,
  to: string,
  mode: "move" | "copy",
) {
  if (from === to) return;
  try {
    const raw = localStorage.getItem(storageKey(userId, from));
    if (raw === null) return;
    localStorage.setItem(storageKey(userId, to), raw);
    if (mode === "move") localStorage.removeItem(storageKey(userId, from));
  } catch {
    // Storage unavailable or full: the chat stays where it was.
  }
}

/**
 * Deletes saved chats: every one, or with `keepUserId` every one that isn't
 * that rider's.
 */
export function clearChats(keepUserId?: string) {
  const keep = keepUserId ? `${CHAT_PREFIX}${keepUserId}:` : null;
  for (const key of allChatKeys())
    if (!keep || !key.startsWith(keep)) remove(key);
}
