/**
 * Settings → Assistant: the rider's API key (saved at once, on this device
 * only) and the model and effort new chats start with (saved with the rest
 * of Settings).
 */
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { clearChats } from "../ai/chatStore";
import { clearKey, getKey, hasKey, setKey, subscribeKey } from "../ai/keyStore";
import { MODELS } from "../ai/models";
import { ModelPicker, type ModelChoice } from "./AssistantModelPicker";

const KEY_URL = "https://platform.claude.com/";

/** "sk-ant-…a1b2": enough to recognise a key, not to use it. */
function maskKey(key: string): string {
  return key.length > 16 ? `${key.slice(0, 7)}…${key.slice(-4)}` : "…";
}

interface Props {
  userId: string;
  choice: ModelChoice;
  onChoice: (next: ModelChoice) => void;
}

export default function AssistantSettings({ userId, choice, onChoice }: Props) {
  const masked = useSyncExternalStore(subscribeKey, () =>
    hasKey(userId) ? maskKey(getKey()!) : null,
  );
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<"idle" | "testing" | "ok">("idle");

  const save = (e: FormEvent) => {
    e.preventDefault();
    const k = draft.trim();
    if (!k) return;
    try {
      setKey(k, userId);
    } catch {
      setError("Couldn't save the key: this browser's storage is unavailable.");
      return;
    }
    setDraft("");
    setError(null);
    setTest("idle");
  };

  const runTest = async () => {
    const key = getKey();
    if (!key) return;
    setError(null);
    setTest("testing");
    try {
      const { testKey } = await import("../ai/client");
      const problem = await testKey(key, MODELS[choice.model].id);
      setError(problem);
      setTest(problem ? "idle" : "ok");
    } catch {
      setError("Couldn't run the test. Check your connection and try again.");
      setTest("idle");
    }
  };

  /** Forgets the key and, for privacy, every saved chat on this device. */
  const forget = () => {
    clearKey();
    clearChats();
    setError(null);
    setTest("idle");
  };

  return (
    <>
      <section className="nutrition-settings-group" aria-label="API key">
        <h4 className="nutrition-settings-heading">API key</h4>
        <p className="nutrition-setting-description">
          Your own Anthropic key; Anthropic bills you for its use. It stays in this
          browser, is never sent to our server, and is deleted when you sign out.
        </p>
        {masked ? (
          <div className="assistant-key-row">
            <code>{masked}</code>
            <button
              type="button"
              className="legend-guide-btn"
              onClick={() => void runTest()}
              disabled={test === "testing"}
              title="Checks the key with a free request"
            >
              <i className="fa-solid fa-plug" aria-hidden="true" />{" "}
              {test === "testing" ? "Testing…" : "Test key"}
            </button>
            <button
              type="button"
              className="legend-guide-btn"
              onClick={forget}
              title="Remove your API key and every saved chat from this browser"
            >
              <i className="fa-solid fa-key" aria-hidden="true" /> Clear key and chats
            </button>
          </div>
        ) : (
          <form onSubmit={save} className="assistant-key-row">
            <div className="field">
              <label htmlFor="assistant-key">Anthropic API key</label>
              <input
                id="assistant-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-ant-…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </div>
            <button type="submit" className="action-btn" disabled={!draft.trim()}>
              Save key
            </button>
            <a className="ghost-btn" href={KEY_URL} target="_blank" rel="noopener noreferrer">
              Get a key <i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
            </a>
          </form>
        )}
        {error && (
          <p className="fnm-validation-error" role="alert">
            {error}
          </p>
        )}
        {test === "ok" && (
          <p className="nutrition-setting-description" role="status">
            <i className="fa-solid fa-check" aria-hidden="true" /> The key works.
          </p>
        )}
      </section>
      <section className="nutrition-settings-group" aria-label="New chats">
        <h4 className="nutrition-settings-heading">New chats start with</h4>
        <p className="nutrition-setting-description">
          Change it for one chat with the button under the chat box.
        </p>
        <ModelPicker model={choice.model} effort={choice.effort} onChange={onChoice} />
      </section>
    </>
  );
}
