/**
 * The AI planning assistant: a panel opened from the chat button at the
 * bottom right, with key setup, the chat, and the preview card for proposed
 * edits. Wide screens dock it beside the page, narrower ones float it above
 * the button, and phones show it as a full-screen sheet (all in App.css).
 *
 * Calls go from the browser to the Claude API with the rider's own key. The
 * panel stays mounted while minimized, so a running reply carries on in the
 * background. Each chat is saved per rider and plan (ai/chatStore) and comes
 * back after a reload; CourseForm remounts the panel (a new `key`) when the
 * plan in the form changes, so one instance only ever holds one plan's chat.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { CourseForm } from "../types";
import { runTurn, type MessageParam } from "../ai/agentLoop";
import {
  clearChats,
  loadChat,
  saveChat,
  type CacheInfo,
  type ChatItem,
  type SaveResult,
} from "../ai/chatStore";
import { clearKey, describeError, hasKey, isAbortError, setKey } from "../ai/client";
import { applyEditOps, type Change, type ProposeEditsInput } from "../ai/editOps";
import GuideMarkdown from "../guide/GuideMarkdown";
import { HelpLink } from "./HelpLink";
import { useAutoGrowTextarea } from "../hooks/useAutoGrowTextarea";

export interface AssistantPanelProps {
  open: boolean;
  /** The signed-in rider: chats are saved under their account id. */
  userId: string;
  /** The plan's chat key (ai/chatStore): a saved plan's, or the unsaved one's. */
  planKey: string;
  /** Hides the panel and keeps everything, a running reply included. */
  onMinimize: () => void;
  /** Hides the panel and stops a running reply (a waiting proposal is discarded). */
  onClose: () => void;
  /** A reply, proposal or error arrived while the panel was hidden. */
  onUnread?: () => void;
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

/** How long a prompt-cache entry lives after the request that last used it. */
const CACHE_TTL_MS = 5 * 60_000;

/**
 * The prompt cache's state, under the chat box: whether the next message can
 * re-read the instructions and earlier turns cheaply, and for how long.
 */
function CacheStatus({ cache }: { cache: CacheInfo | null }) {
  const [now, setNow] = useState(() => Date.now());
  const expiresAt = cache ? cache.startedAt + CACHE_TTL_MS : 0;
  useEffect(() => {
    setNow(Date.now());
    if (!cache || Date.now() >= expiresAt) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= expiresAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [cache, expiresAt]);

  let icon = "fa-snowflake";
  let text = "Cache cold: the next message is sent at full price.";
  let state = "cold";
  let timer: { short: string; exact: string; label: string } | null = null;
  if (cache && cache.read + cache.written === 0) {
    text = "The last request didn't use the cache.";
  } else if (cache && now < expiresAt) {
    const left = Math.ceil((expiresAt - now) / 1000);
    const total = cache.read + cache.written + cache.uncached;
    const share = total > 0 ? Math.round((cache.read / total) * 100) : 0;
    icon = "fa-fire";
    state = "warm";
    text =
      cache.read > 0
        ? `Cache warm: ${share}% of the last request came from it.`
        : "Cache warm: saved for your next message.";
    timer = cacheTimer(left);
  } else if (cache) {
    icon = "fa-hourglass-end";
    state = "expired";
    text = "Cache expired: the next message re-sends the chat at full price.";
  }
  // The sentence stays put; only the timer chip at the end changes.
  return (
    <p className={`assistant-cache assistant-cache--${state}`}>
      <i className={`fa-solid ${icon}`} aria-hidden="true" />
      <span className="assistant-cache-text">
        {text} <HelpLink section="ai-assistant-chats" />
      </span>
      {timer && (
        <span className="assistant-cache-timer" title={`Warm for ${timer.exact} more`} aria-label={timer.label}>
          <i className="fa-regular fa-clock" aria-hidden="true" />
          {timer.short}
        </span>
      )}
    </p>
  );
}

/**
 * The time left on a warm cache, coarse so it rarely changes: whole minutes
 * (rounded up), then seconds in the last minute.
 */
function cacheTimer(secondsLeft: number): { short: string; exact: string; label: string } {
  const exact = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
  if (secondsLeft >= 60) {
    const min = Math.ceil(secondsLeft / 60);
    return { short: `${min}m`, exact, label: `About ${min} minute${min === 1 ? "" : "s"} left` };
  }
  return { short: `${secondsLeft}s`, exact, label: `${secondsLeft} second${secondsLeft === 1 ? "" : "s"} left` };
}

// ── Docked width (≥ 1200px): the rider can drag the panel's left edge. ──
const WIDTH_KEY = "cpc-assistant-width";
const DOCK_DEFAULT = 380;
const DOCK_MIN = 320;
/** Below this much room, the docked page's nav uses its compact layout (App.css). */
const NAV_FULL_MIN = 1080;

/** Widest docked panel: 60% of the window, and never over 960px. */
function dockMax(viewport: number): number {
  return Math.max(DOCK_MIN, Math.min(960, Math.floor(viewport * 0.6)));
}

function clampDock(width: number, viewport: number): number {
  return Math.round(Math.min(dockMax(viewport), Math.max(DOCK_MIN, width)));
}

function readStoredWidth(): number {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(n) && n > 0 ? n : DOCK_DEFAULT;
  } catch {
    return DOCK_DEFAULT;
  }
}

function storeWidth(width: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(width));
  } catch {
    // Storage unavailable: the width lasts until reload.
  }
}

/**
 * The page's width without its scrollbar. The docked panel's right edge sits
 * left of the scrollbar (App.css reserves the gutter), so drags and limits are
 * measured from here rather than from window.innerWidth.
 */
function pageWidth(): number {
  return document.documentElement.clientWidth || window.innerWidth;
}

/** Sets the docked width App.css reads, and the nav's compact mode to match. */
function applyDockWidth(width: number) {
  const root = document.documentElement;
  root.style.setProperty("--assistant-dock-w", `${width}px`);
  root.classList.toggle("assistant-nav-compact", pageWidth() - width < NAV_FULL_MIN);
}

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
  userId,
  planKey,
  onMinimize,
  onClose,
  onUnread,
  form,
  getPlanContext,
  validate,
  summarize,
  onApply,
  canUndo = false,
  onUndo,
  turnRunner = runTurn,
}: AssistantPanelProps) {
  const [keySaved, setKeySaved] = useState(() => hasKey(userId));
  const [keyDraft, setKeyDraft] = useState("");
  /** The chat saved for this rider and plan, read once when the panel mounts. */
  const [saved] = useState(() => loadChat(userId, planKey));
  const [items, setItems] = useState<ChatItem[]>(() => saved?.items ?? []);
  const [cache, setCache] = useState<CacheInfo | null>(() => saved?.cache ?? null);
  const [saveResult, setSaveResult] = useState<SaveResult>("saved");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingProposal | null>(null);
  /** The width the rider chose; the window may hold less (see clampDock). */
  const [dockWidth, setDockWidth] = useState(readStoredWidth);
  /** Set synchronously, so a fast second Enter can't send the message twice. */
  const busyRef = useRef(false);

  // Latest props for the async loop, which outlives renders.
  const formRef = useRef(form);
  formRef.current = form;
  const getPlanRef = useRef(getPlanContext);
  getPlanRef.current = getPlanContext;
  const validateRef = useRef(validate);
  validateRef.current = validate;
  const openRef = useRef(open);
  openRef.current = open;
  const onUnreadRef = useRef(onUnread);
  onUnreadRef.current = onUnread;
  /** Something new for the rider: flag it on the launcher if the panel is hidden. */
  const notify = useCallback(() => {
    if (!openRef.current) onUnreadRef.current?.();
  }, []);

  const historyRef = useRef<MessageParam[]>(saved?.history ?? []);
  const ctrlRef = useRef<AbortController | null>(null);
  const pendingRef = useRef<PendingProposal | null>(null);
  /** Bumped on New chat / abort so a finished old turn doesn't write to the new chat. */
  const genRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The chat box grows with its text up to its CSS max-height, then scrolls.
  // Growing takes height from the message list: if it was at the bottom,
  // keep it there so the newest lines stay in view.
  useAutoGrowTextarea(inputRef, input, keySaved, (grew) => {
    const list = listRef.current;
    if (list && list.scrollHeight - list.scrollTop - list.clientHeight <= grew + 2) {
      list.scrollTop = list.scrollHeight;
    }
  });
  const keyInputRef = useRef<HTMLInputElement>(null);

  const push = useCallback(
    (item: ChatItem) => {
      setItems((prev) => [...prev, item]);
      if (item.kind === "assistant") notify();
    },
    [notify],
  );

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
    busyRef.current = false;
    setBusy(false);
    setStatus("");
  }, [settle]);

  // Abort on unmount.
  useEffect(() => () => abortTurn(), [abortTurn]);

  // Save the chat after every change. The history (a ref) changes during a
  // turn too; a reload mid-turn is repaired when the chat is loaded.
  useEffect(() => {
    setSaveResult(saveChat(userId, planKey, { items, history: historyRef.current, cache }));
  }, [userId, planKey, items, busy, pending, cache]);

  // Apply the docked width now and whenever the window resizes.
  useEffect(() => {
    const apply = () => applyDockWidth(clampDock(dockWidth, pageWidth()));
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [dockWidth]);

  /** Commits a new docked width (already clamped) and remembers it. */
  const commitWidth = useCallback((width: number) => {
    setDockWidth(width);
    storeWidth(width);
  }, []);

  // Dragging writes the CSS variable directly and commits on release, so the
  // chat doesn't re-render on every pointer move.
  const onResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const root = document.documentElement;
    handle.setPointerCapture?.(e.pointerId);
    root.classList.add("assistant-resizing");
    let width = clampDock(dockWidth, pageWidth());
    const move = (ev: PointerEvent) => {
      width = clampDock(pageWidth() - ev.clientX, pageWidth());
      applyDockWidth(width);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      root.classList.remove("assistant-resizing");
      commitWidth(width);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const onResizeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const current = clampDock(dockWidth, pageWidth());
    const step = e.shiftKey ? 80 : 20;
    const next =
      e.key === "ArrowLeft" ? current + step : e.key === "ArrowRight" ? current - step : null;
    if (next === null) return;
    e.preventDefault();
    commitWidth(clampDock(next, pageWidth()));
  };

  /** Close stops a running reply; Minimize (and Esc) keeps it going. */
  const close = useCallback(() => {
    if (ctrlRef.current) push({ kind: "notice", text: "Stopped: you closed the assistant." });
    abortTurn();
    onClose();
  }, [abortTurn, onClose, push]);

  // Esc minimizes, unless it is closing a dialog (the Guide) opened over the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      onMinimize();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onMinimize]);

  // Focus the input when the panel opens.
  useEffect(() => {
    if (!open) return;
    (keySaved ? inputRef.current : keyInputRef.current)?.focus();
  }, [open, keySaved]);

  // Keep the newest message in view (only the message list scrolls).
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, items, pending, status, error]);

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
        notify();
      }),
    [notify],
  );

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || busyRef.current) return;
    busyRef.current = true;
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
        onUsage: (u, startedAt) => {
          if (gen !== genRef.current) return;
          setCache({
            startedAt,
            read: u.cache_read_input_tokens ?? 0,
            written: u.cache_creation_input_tokens ?? 0,
            uncached: u.input_tokens,
          });
        },
        signal: ctrl.signal,
      });
      if (gen !== genRef.current) return;
      if (res.text) push({ kind: "assistant", text: res.text });
    } catch (err) {
      if (gen !== genRef.current || isAbortError(err)) return;
      setItems((prev) => [...prev, { kind: "error", text: describeError(err) }]);
      notify();
    } finally {
      if (gen === genRef.current) {
        ctrlRef.current = null;
        busyRef.current = false;
        setBusy(false);
        setStatus("");
      }
    }
  }, [input, push, turnRunner, onProposal, notify]);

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

  /** Empties the chat; the save effect then deletes the saved copy. */
  const resetChat = () => {
    abortTurn();
    genRef.current++;
    historyRef.current = [];
    setItems([]);
    setCache(null);
    setError(null);
    setInput("");
  };

  const newChat = () => {
    resetChat();
    inputRef.current?.focus();
  };

  const saveKey = (e: FormEvent) => {
    e.preventDefault();
    const k = keyDraft.trim();
    if (!k) return;
    try {
      setKey(k, userId);
    } catch {
      setError("Couldn't save the key: this browser's storage is unavailable.");
      return;
    }
    setKeyDraft("");
    setError(null);
    setKeySaved(true);
  };

  /** Forgets the key and, for privacy, every saved chat on this device. */
  const forgetKey = () => {
    resetChat();
    clearKey();
    clearChats();
    setKeySaved(false);
  };

  if (!open) return null;

  const groups = pending ? groupChanges(pending.changes) : [];

  return (
    <aside className="assistant-panel" role="dialog" aria-modal="false" aria-labelledby="assistant-title">
      {/* Shown only when docked (≥ 1200px, App.css). */}
      <div
        className="assistant-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the assistant panel"
        aria-valuemin={DOCK_MIN}
        aria-valuemax={dockMax(pageWidth())}
        aria-valuenow={clampDock(dockWidth, pageWidth())}
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        onPointerDown={onResizeStart}
        onKeyDown={onResizeKey}
        onDoubleClick={() => commitWidth(clampDock(DOCK_DEFAULT, pageWidth()))}
      />
      <div className="assistant-header">
        <h2 id="assistant-title" className="assistant-title">
          <i className="fa-solid fa-comments" aria-hidden="true" /> AI assistant
          <span className="app-tab-beta">beta</span>
        </h2>
        <div className="assistant-header-actions">
          <HelpLink section="ai-assistant" className="assistant-help" />
          <button
            type="button"
            className="assistant-icon-btn"
            onClick={onMinimize}
            aria-label="Minimize"
            title="Minimize (keeps the chat)"
          >
            <i className="fa-solid fa-minus" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="assistant-icon-btn"
            onClick={close}
            aria-label="Close"
            title="Close (stops a reply in progress)"
          >
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>
      </div>

      {keySaved && (
        <div className="assistant-toolbar">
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
          <button type="button" className="legend-guide-btn" onClick={newChat}>
            <i className="fa-solid fa-plus" aria-hidden="true" /> New chat
          </button>
          <button
            type="button"
            className="legend-guide-btn"
            onClick={forgetKey}
            title="Remove your API key and every saved chat from this browser"
          >
            <i className="fa-solid fa-key" aria-hidden="true" /> Clear key
          </button>
        </div>
      )}

      {!keySaved ? (
        <div className="assistant-scroll">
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
          <div className="assistant-scroll assistant-messages" ref={listRef} aria-live="polite">
            {items.length === 0 && !busy && (
              <p className="user-settings-hint">
                Ask for a change across your plan, such as &ldquo;set down time to 20 minutes
                on every split of day 2&rdquo;, or ask how a feature works.
              </p>
            )}
            {items.map((m, k) =>
              m.kind === "assistant" ? (
                <div key={k} className="assistant-msg assistant-msg--assistant legend-section-body">
                  <GuideMarkdown source={m.text} untrusted />
                </div>
              ) : m.kind === "error" ? (
                <div key={k} className="assistant-msg error-banner assistant-error" role="alert">
                  No reply: {m.text}
                </div>
              ) : (
                <div key={k} className={`assistant-msg assistant-msg--${m.kind}`}>
                  {m.text}
                </div>
              ),
            )}

            {pending && (
              <section className="assistant-proposal" aria-label="Proposed changes">
                <div className="assistant-proposal-head">
                  <span className="assistant-proposal-summary">{pending.input.summary}</span>
                  <span className="assistant-proposal-count">
                    {pending.changes.length} change{pending.changes.length === 1 ? "" : "s"}
                  </span>
                </div>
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
                <div className="assistant-proposal-actions">
                  <button type="button" className="segments-toggle-btn" onClick={discardPending}>
                    Discard
                  </button>
                  <button
                    type="button"
                    className="segments-toggle-btn segments-toggle-btn--export"
                    onClick={applyPending}
                  >
                    <i className="fa-solid fa-check" aria-hidden="true" /> Apply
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
          </div>

          <form
            className="assistant-input-row"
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
              rows={1}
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
              className="action-btn action-btn-primary assistant-send-btn"
              disabled={busy || !input.trim()}
              aria-label="Send"
              title="Send (Enter)"
            >
              <i className="fa-solid fa-paper-plane" aria-hidden="true" />
            </button>
          </form>
          <div className="assistant-footer">
            {saveResult !== "saved" && (
              <p className="assistant-save-note" role="status">
                <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />{" "}
                {saveResult === "too-large"
                  ? "This chat is too long to save: a reload would bring back only its earlier part. Start a New chat to keep saving."
                  : "This browser couldn't save the chat, so it lasts only until you reload."}
              </p>
            )}
            <CacheStatus cache={cache} />
          </div>
        </>
      )}
    </aside>
  );
}
