/**
 * Which saved assistant chat goes with the plan in the form (ai/chatStore),
 * and the privacy clean-up around it.
 *
 * - `chatKey` names the plan's chat: a saved plan's id, or the unsaved
 *   plan's local key.
 * - `chatEpoch` changes when the plan in the form is replaced. CourseForm
 *   uses it in the panel's `key`, so the panel remounts with that plan's
 *   chat and one panel only ever holds one plan's chat.
 * - Saving a plan keeps its chat (and the panel): the chat moves to, or is
 *   copied for, the saved plan.
 * - A rider signing in never gets another account's chats or API key, and
 *   signing out (here, or in another tab) deletes them all. So does finding
 *   nobody signed in once the session check is done: a session that ended
 *   while the page was closed leaves nothing behind.
 *
 * Callbacks read the rider and key from refs, so an async caller (saving a
 * plan) acts on the state at the moment it finishes, not when it started.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearChats,
  localPlanKey,
  rotateLocalPlanKey,
  savedPlanKey,
  transferChat,
} from "../ai/chatStore";
import { clearKey, clearKeyUnlessOwnedBy } from "../ai/keyStore";

/**
 * @param userId The signed-in rider, or null.
 * @param initialPlanId The saved plan in the form at mount, if any.
 * @param authReady False while the session is still being checked (a reload
 *   briefly has no rider); nothing is deleted for a missing rider until then.
 */
export function useAssistantChats(
  userId: string | null,
  initialPlanId: string | null,
  authReady: boolean,
) {
  const [chatKey, setChatKey] = useState(() =>
    initialPlanId ? savedPlanKey(initialPlanId) : localPlanKey(),
  );
  const [chatEpoch, setChatEpoch] = useState(0);
  const chatKeyRef = useRef(chatKey);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const setKey = useCallback((key: string, replacePanel: boolean) => {
    chatKeyRef.current = key;
    setChatKey(key);
    if (replacePanel) setChatEpoch((n) => n + 1);
  }, []);

  /** A new unsaved plan replaced the form (Reset, an example, a file). */
  const newUnsavedPlan = useCallback(
    () => setKey(rotateLocalPlanKey(), true),
    [setKey],
  );

  /** A saved plan was loaded into the form. */
  const openSavedPlan = useCallback(
    (planId: string) => setKey(savedPlanKey(planId), true),
    [setKey],
  );

  /** The form was saved as a new plan: its chat goes with it. */
  const planSaved = useCallback(
    (planId: string) => {
      const from = chatKeyRef.current;
      const to = savedPlanKey(planId);
      const wasUnsaved = from.startsWith("local:");
      const uid = userIdRef.current;
      if (uid) transferChat(uid, from, to, wasUnsaved ? "move" : "copy");
      if (wasUnsaved) rotateLocalPlanKey();
      setKey(to, false);
    },
    [setKey],
  );

  /** The plan was deleted elsewhere: the form is unsaved again, chat included. */
  const planGone = useCallback(() => {
    const from = chatKeyRef.current;
    const to = rotateLocalPlanKey();
    const uid = userIdRef.current;
    if (uid) transferChat(uid, from, to, "move");
    setKey(to, false);
  }, [setKey]);

  // Privacy on a shared browser. Signing in deletes other accounts' chats
  // and key. Signing out deletes everything; this runs after the panel has
  // unmounted (it needs a signed-in rider), so nothing can save a chat again.
  // Nobody signed in once the session check is done (the session ended while
  // the page was closed) deletes everything too.
  const prevUserIdRef = useRef(userId);
  useEffect(() => {
    const prev = prevUserIdRef.current;
    prevUserIdRef.current = userId;
    if (userId) {
      clearChats(userId);
      clearKeyUnlessOwnedBy(userId);
    } else if (prev || authReady) {
      forgetAssistantData();
    }
  }, [userId, authReady]);

  return {
    chatKey,
    chatEpoch,
    newUnsavedPlan,
    openSavedPlan,
    planSaved,
    planGone,
  };
}

/** Deletes every saved chat and the API key on this device (signing out). */
export function forgetAssistantData() {
  clearChats();
  clearKey();
}
