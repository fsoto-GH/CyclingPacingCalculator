/**
 * The AI planning assistant: a side panel (a full-width sheet on phones) with
 * key setup, the chat, and the preview card for proposed edits.
 *
 * Calls go from the browser to the Claude API with the rider's own key. The
 * conversation lives in this component for the session only.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CourseForm } from "../types";
import { runTurn, type MessageParam } from "../ai/agentLoop";
import { clearKey, describeError, hasKey, isAbortError, setKey } from "../ai/client";
import { applyEditOps, type Change, type ProposeEditsInput } from "../ai/editOps";

export interface AssistantPanelProps {
  open: boolean;
  onClose: () => void;
  /** The current form. */
  form: CourseForm;
  /** The get_plan result (built with buildPlanContext). */
  getPlanContext: () => unknown;
  /** Field and calculation errors for a candidate form; [] = ok. */
  validate: (f: CourseForm) => string[];
  /** Totals / finish ETA for a candidate form, for the "applied" tool result. */
  summarize: (f: CourseForm) => unknown;
  /** Commits an applied edit (with an undo snapshot). */
  onApply: (next: CourseForm, summary: string) => void;
  /** True while the last applied edit can still be undone. */
  canUndo?: boolean;
  /** Restores the plan as it was before the last applied edit. */
  onUndo?: () => void;
  /** For tests: replaces the agent loop. */
  turnRunner?: typeof runTurn;
}

type ChatItem =
  | { kind: "user" | "assistant"; text: string }
  | { kind: "notice"; text: string };

interface PendingProposal {
  input: ProposeEditsInput;
  next: CourseForm;
  changes: Change[];
  resolve: (result: unknown) => void;
}

const KEY_URL = "https://platform.claude.com/";

const FIELD_LABELS: Record<string, string> = {
  down_time: "Down time",
  adjustment_time: "Adjustment",
  moving_speed: "Moving speed",
  notes: "Notes",
  sleep_time: "Sleep",
  down_time_ratio: "Down time ratio",
  split_delta: "Speed ∆",
  min_moving_speed: "Min speed",
  include_end_down_time: "End down time",
  init_moving_speed: "Speed",
  start_time: "Start time",
  rest_stop: "Rest stop",
};

/** Fields where blank means "none" (0 or empty) rather than an inherited value. */
const BLANK_IS_NONE = new Set(["adjustment_time", "sleep_time", "notes"]);

function shown(field: string, value: string): string {
  if (value !== "") return value;
  return BLANK_IS_NONE.has(field) ? "none" : "inherit";
}

function unitOf(path: string, n: number): string {
  const word = path === "Course" ? "course" : path.includes(" / ") ? "split" : "segment";
  return word === "course" ? "course" : `${n} ${word}${n === 1 ? "" : "s"}`;
}

interface ChangeGroup {
  label: string;
  changes: Change[];
}

/** "Down time → inherit: 14 splits", keeping first-seen order. */
function groupChanges(changes: Change[]): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup>();
  for (const c of changes) {
    const key = `${c.field}\u0000${c.to}`;
    let g = groups.get(key);
    if (!g) {
      g = { label: `${FIELD_LABELS[c.field] ?? c.field} → ${shown(c.field, c.to)}`, changes: [] };
      groups.set(key, g);
    }
    g.changes.push(c);
  }
  return [...groups.values()];
}

export default function AssistantPanel({
  open,
  onClose,
  form,
  getPlanContext,
  validate,
  summarize,
  onApply,
  canUndo = false,
  onUndo,
  turnRunner = runTurn,
}: AssistantPanelProps) {
  const [keySaved, setKeySaved] = useState(() => hasKey());
  const [keyDraft, setKeyDraft] = useState("");
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingProposal | null>(null);

  // Latest props for the async loop, which outlives renders.
  const formRef = useRef(form);
  formRef.current = form;
  const getPlanRef = useRef(getPlanContext);
  getPlanRef.current = getPlanContext;
  const validateRef = useRef(validate);
  validateRef.current = validate;

  const historyRef = useRef<MessageParam[]>([]);
  const ctrlRef = useRef<AbortController | null>(null);
  const pendingRef = useRef<PendingProposal | null>(null);
  /** Bumped on New chat / abort so a finished old turn doesn't write to the new chat. */
  const genRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);

  const push = useCallback((item: ChatItem) => setItems((prev) => [...prev, item]), []);

  const settle = useCallback((result: unknown) => {
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    setPending(null);
    p.resolve(result);
  }, []);

  /** Stops the running turn; a waiting proposal counts as discarded. */
  const abortTurn = useCallback(() => {
    if (!ctrlRef.current) return;
    genRef.current++;
    ctrlRef.current.abort();
    ctrlRef.current = null;
    settle({ status: "rejected", reason: "rider closed the assistant" });
    setBusy(false);
    setStatus("");
  }, [settle]);

  // Closing the panel aborts a running turn.
  useEffect(() => {
    if (!open) abortTurn();
  }, [open, abortTurn]);

  // Abort on unmount too.
  useEffect(() => () => abortTurn(), [abortTurn]);

  // Esc closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Focus the input when the panel opens.
  useEffect(() => {
    if (!open) return;
    (keySaved ? inputRef.current : keyInputRef.current)?.focus();
  }, [open, keySaved]);

  // Keep the newest message in view.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, pending, status, error]);

  const onProposal = useCallback(
    (proposal: ProposeEditsInput) =>
      new Promise<unknown>((resolve) => {
        const r = applyEditOps(formRef.current, proposal.ops, validateRef.current);
        if (!r.ok) {
          resolve({ status: "invalid", errors: r.errors });
          return;
        }
        const p: PendingProposal = { input: proposal, next: r.form, changes: r.changes, resolve };
        pendingRef.current = p;
        setPending(p);
      }),
    [],
  );

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setError(null);
    push({ kind: "user", text });
    setBusy(true);
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    const gen = ++genRef.current;
    try {
      const res = await turnRunner(historyRef.current, text, {
        getPlan: () => getPlanRef.current(),
        onProposal,
        onText: (t) => {
          if (gen === genRef.current) push({ kind: "assistant", text: t });
        },
        onStatus: (s) => {
          if (gen === genRef.current) setStatus(s);
        },
        signal: ctrl.signal,
      });
      if (gen !== genRef.current) return;
      if (res.text) push({ kind: "assistant", text: res.text });
    } catch (err) {
      if (gen !== genRef.current || isAbortError(err)) return;
      setError(describeError(err));
    } finally {
      if (gen === genRef.current) {
        ctrlRef.current = null;
        setBusy(false);
        setStatus("");
      }
    }
  }, [input, busy, push, turnRunner, onProposal]);

  const applyPending = () => {
    const p = pendingRef.current;
    if (!p) return;
    onApply(p.next, p.input.summary);
    formRef.current = p.next;
    push({
      kind: "notice",
      text: `Applied: ${p.input.summary} (${p.changes.length} change${p.changes.length === 1 ? "" : "s"}).`,
    });
    let result: unknown = null;
    try {
      result = summarize(p.next);
    } catch {
      result = null;
    }
    settle({ status: "applied", changed: p.changes.length, result });
  };

  const discardPending = () => {
    if (!pendingRef.current) return;
    push({ kind: "notice", text: "Discarded the proposed changes." });
    settle({ status: "rejected", reason: "rider discarded" });
  };

  const newChat = () => {
    abortTurn();
    genRef.current++;
    historyRef.current = [];
    setItems([]);
    setError(null);
    setInput("");
    inputRef.current?.focus();
  };

  const saveKey = (e: FormEvent) => {
    e.preventDefault();
    const k = keyDraft.trim();
    if (!k) return;
    try {
      setKey(k);
    } catch {
      setError("Couldn't save the key: this browser's storage is unavailable.");
      return;
    }
    setKeyDraft("");
    setError(null);
    setKeySaved(true);
  };

  const forgetKey = () => {
    abortTurn();
    clearKey();
    setKeySaved(false);
    setError(null);
  };

  if (!open) return null;

  const groups = pending ? groupChanges(pending.changes) : [];

  return (
    <aside
      className="legend-modal assistant-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="assistant-title"
    >
      <div className="legend-header">
        <div className="legend-header-left">
          <h2 id="assistant-title">
            <i className="fa-solid fa-wand-magic-sparkles" aria-hidden="true" /> Assistant
          </h2>
        </div>
        <div className="legend-header-right">
          {canUndo && onUndo && (
            <button
              type="button"
              className="legend-guide-btn"
              onClick={onUndo}
              title="Restore the plan as it was before the last assistant edit"
            >
              <i className="fa-solid fa-rotate-left" aria-hidden="true" /> Undo last edit
            </button>
          )}
          {keySaved && (
            <>
              <button type="button" className="legend-guide-btn" onClick={newChat}>
                New chat
              </button>
              <button type="button" className="legend-guide-btn" onClick={forgetKey}>
                Clear key
              </button>
            </>
          )}
          <button type="button" className="legend-close" onClick={onClose} aria-label="Close">
            <i className="fas fa-times" />
          </button>
        </div>
      </div>

      {!keySaved ? (
        <div className="legend-body assistant-body">
          <p className="user-settings-hint">
            The assistant can change your plan in bulk (for example, &ldquo;clear down time
            and adjustment on all splits&rdquo;) and answer questions about the app. You
            approve every change before it is applied.
          </p>
          <ul className="assistant-key-facts">
            <li>It uses your own Anthropic API key, and Anthropic bills you for its use.</li>
            <li>
              A summary of your plan (segment, split and stop names, times and settings) is
              sent to Anthropic with each request. GPX data is not.
            </li>
            <li>A typical bulk edit costs a few cents.</li>
            <li>The key is kept in this browser only. Clear it here at any time.</li>
          </ul>
          <form onSubmit={saveKey}>
            <div className="field">
              <label htmlFor="assistant-key">Anthropic API key</label>
              <input
                id="assistant-key"
                ref={keyInputRef}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-ant-…"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
              />
            </div>
            {error && (
              <p className="fnm-validation-error" role="alert">
                {error}
              </p>
            )}
            <div className="confirm-modal__actions">
              <a className="ghost-btn" href={KEY_URL} target="_blank" rel="noopener noreferrer">
                Get a key <i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
              </a>
              <button type="submit" className="action-btn action-btn-export" disabled={!keyDraft.trim()}>
                Save
              </button>
            </div>
          </form>
        </div>
      ) : (
        <>
          <div className="legend-body assistant-body" ref={listRef} aria-live="polite">
            {items.length === 0 && !busy && (
              <p className="user-settings-hint">
                Ask for a change across your plan, such as &ldquo;set down time to 20 minutes
                on every split of day 2&rdquo;, or ask how a feature works.
              </p>
            )}
            {items.map((m, k) => (
              <div key={k} className={`assistant-msg assistant-msg--${m.kind}`}>
                {m.text}
              </div>
            ))}

            {pending && (
              <section className="assistant-proposal" aria-label="Proposed changes">
                <p className="assistant-proposal-summary">{pending.input.summary}</p>
                <p className="assistant-proposal-count">
                  {pending.changes.length} change{pending.changes.length === 1 ? "" : "s"}
                </p>
                <ul className="assistant-proposal-groups">
                  {groups.map((g) => (
                    <li key={g.label}>
                      <details>
                        <summary>
                          {g.label}: {unitOf(g.changes[0].path, g.changes.length)}
                        </summary>
                        <ul className="assistant-proposal-changes">
                          {g.changes.map((c) => (
                            <li key={c.path}>
                              {c.path}: {shown(c.field, c.from)} → {shown(c.field, c.to)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  ))}
                </ul>
                <div className="confirm-modal__actions">
                  <button type="button" className="ghost-btn" onClick={discardPending}>
                    Discard
                  </button>
                  <button
                    type="button"
                    className="action-btn action-btn-primary"
                    onClick={applyPending}
                  >
                    Apply
                  </button>
                </div>
              </section>
            )}

            {busy && !pending && (
              <p className="assistant-status">
                <i className="fa-solid fa-spinner fa-spin" aria-hidden="true" />{" "}
                {status || "Thinking…"}
              </p>
            )}
            {error && (
              <div className="error-banner assistant-error" role="alert">
                {error}
              </div>
            )}
          </div>

          <form
            className="legend-footer assistant-input-row"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
          >
            <label htmlFor="assistant-input" className="sr-only">
              Message
            </label>
            <textarea
              id="assistant-input"
              ref={inputRef}
              className="split-notes-textarea assistant-input"
              rows={2}
              placeholder="Ask the assistant…"
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
            />
            <button
              type="submit"
              className="action-btn action-btn-primary"
              disabled={busy || !input.trim()}
            >
              Send
            </button>
          </form>
        </>
      )}
    </aside>
  );
}
