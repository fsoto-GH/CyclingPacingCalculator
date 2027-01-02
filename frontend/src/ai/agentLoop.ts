/**
 * The assistant's agent loop, written by hand (not the SDK's tool runner)
 * because propose_edits has to wait for the rider's Apply or Discard.
 *
 * History rules: append only (never edit earlier messages), push each
 * assistant message's full content (thinking blocks included), and answer all
 * tool_use blocks of one assistant message in a single user message.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { getClient } from "./client";
import { parseProposeEditsInput, type ProposeEditsInput } from "./editOps";
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  MODELS,
  type Effort,
  type ModelKey,
} from "./models";
import { readGuide } from "./guideTools";
import { buildSystem } from "./systemPrompt";
import { TOOLS } from "./tools";

export type MessageParam = Anthropic.Beta.BetaMessageParam;
export type Message = Anthropic.Beta.BetaMessage;
type ContentBlock = Anthropic.Beta.BetaContentBlock;
type ToolUseBlock = Anthropic.Beta.BetaToolUseBlock;
type ToolResultBlockParam = Anthropic.Beta.BetaToolResultBlockParam;
export type StreamParams = Parameters<
  Anthropic["beta"]["messages"]["stream"]
>[0];

export const MAX_TOKENS = 16000;
/** A safety cap on requests per rider message, not a target. */
export const MAX_ITERATIONS = 8;

/** Sends one request and resolves with the complete message. Injectable for tests. */
export type SendFn = (
  params: StreamParams,
  options: { signal?: AbortSignal },
) => Promise<Message>;

export const defaultSend: SendFn = (params, options) =>
  getClient()
    .beta.messages.stream(params, { signal: options.signal })
    .finalMessage();

export interface TurnHandlers {
  /** The get_plan result (plan context + settings). */
  getPlan(): unknown;
  /** The check_plan result (see planChecks.ts). */
  checkPlan(): unknown;
  /** Shows a proposal; resolves on Apply/Discard, or at once when invalid. */
  onProposal(input: ProposeEditsInput): Promise<unknown>;
  /** Text Claude writes alongside tool calls, before the final answer. */
  onText?(text: string): void;
  onStatus?(status: string): void;
  /** Each request's token use, with the time it started (for the cache status). */
  onUsage?(usage: Message["usage"], startedAt: number): void;
  /** The model for this turn. */
  model?: ModelKey;
  /**
   * The effort the chat started with. A later change goes in the history
   * (effortChange), which keeps the cached prefix.
   */
  effort?: Effort;
  signal?: AbortSignal;
}

export interface TurnResult {
  text: string;
  /** The API stop_reason, or "max_iterations". */
  stopReason: string;
}

/** Thrown when the rider aborts a turn (panel closed, New chat). */
export class TurnAbortedError extends Error {
  constructor() {
    super("Aborted");
    this.name = "AbortError";
  }
}

/** A history entry that changes effort from the next reply on. */
export function effortChange(effort: Effort): MessageParam {
  return { role: "system", content: [], output_config: { effort } };
}

/** The effort the next request would run at: the last change, else the base. */
export function effortInForce(history: MessageParam[], base: Effort): Effort {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "system" && m.output_config?.effort)
      return m.output_config.effort as Effort;
  }
  return base;
}

export function buildParams(
  history: MessageParam[],
  model: ModelKey = DEFAULT_MODEL,
  effort: Effort = DEFAULT_EFFORT,
): StreamParams {
  const m = MODELS[model];
  return {
    model: m.id,
    max_tokens: MAX_TOKENS,
    system: buildSystem(),
    tools: TOOLS,
    // A copy: the request must not see messages pushed after it was sent.
    messages: [...history],
    // A saved chat can outlive an app update that changes the prompt or the
    // tools. Its old thinking blocks no longer match then: drop them rather
    // than fail the request.
    thinking: {
      type: "adaptive",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    },
    output_config: { effort },
    // The system prompt has its own breakpoint; this one caches the growing
    // conversation, so each request re-reads earlier turns at the cache price.
    cache_control: { type: "ephemeral" },
    betas: [
      // Also needed to replay a `fallback` block on a model without fallback.
      "server-side-fallback-2026-07-01",
      "thinking-binding-controls-2026-08-01",
      "mid-conversation-output-config-2026-07-01",
    ],
    ...(m.serverFallback ? { fallbacks: "default" as const } : {}),
  };
}

export function textOf(content: ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n\n")
    .trim();
}

const json = (x: unknown) => JSON.stringify(x);

function errorResult(id: string, message: string): ToolResultBlockParam {
  return {
    type: "tool_result",
    tool_use_id: id,
    is_error: true,
    content: message,
  };
}

async function runTool(
  call: ToolUseBlock,
  h: TurnHandlers,
): Promise<ToolResultBlockParam> {
  try {
    switch (call.name) {
      case "get_plan":
        h.onStatus?.("Reading the plan…");
        return {
          type: "tool_result",
          tool_use_id: call.id,
          content: json(h.getPlan()),
        };
      case "check_plan":
        h.onStatus?.("Checking the plan…");
        return {
          type: "tool_result",
          tool_use_id: call.id,
          content: json(h.checkPlan()),
        };
      case "read_guide": {
        const ids = (call.input as { section_ids?: unknown } | null)
          ?.section_ids;
        if (!Array.isArray(ids)) {
          return errorResult(
            call.id,
            "`section_ids` must be an array of Guide section ids.",
          );
        }
        h.onStatus?.("Reading the Guide…");
        return {
          type: "tool_result",
          tool_use_id: call.id,
          content: json(readGuide(ids)),
        };
      }
      case "propose_edits": {
        const parsed = parseProposeEditsInput(call.input);
        if (!parsed.ok)
          return errorResult(call.id, `Invalid input: ${parsed.error}`);
        h.onStatus?.("Waiting for you to apply or discard…");
        const out = await h.onProposal(parsed.input);
        return {
          type: "tool_result",
          tool_use_id: call.id,
          content: json(out),
        };
      }
      default:
        return errorResult(
          call.id,
          `Unknown tool "${call.name}". Available: ${TOOLS.map((t) => t.name).join(", ")}.`,
        );
    }
  } catch (err) {
    return errorResult(
      call.id,
      `Tool failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Runs one rider message to completion. Mutates `history` (append only).
 * Throws on API errors (see describeError) and on abort.
 */
export async function runTurn(
  history: MessageParam[],
  userText: string,
  h: TurnHandlers,
  send: SendFn = defaultSend,
): Promise<TurnResult> {
  const { signal } = h;
  const checkAbort = () => {
    if (signal?.aborted) throw new TurnAbortedError();
  };
  history.push({ role: "user", content: userText });

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    checkAbort();
    h.onStatus?.("Thinking…");
    const startedAt = Date.now();
    const msg = await send(buildParams(history, h.model, h.effort), { signal });
    checkAbort();
    h.onUsage?.(msg.usage, startedAt);
    const text = textOf(msg.content);

    if (msg.stop_reason === "refusal") {
      // Not appended: a declined reply can hold a cut-off tool call. The
      // rider's message stays; their next one joins it in the same turn.
      return {
        text: text || "Claude declined this request. Try rephrasing it.",
        stopReason: "refusal",
      };
    }

    if (msg.stop_reason === "schema_enforcement_failed") {
      // Not appended: its tool calls may be cut short and must not run.
      return {
        text: "Claude couldn't build a valid edit for that. Send it again, or word it differently.",
        stopReason: "schema_enforcement_failed",
      };
    }

    history.push({ role: "assistant", content: msg.content });
    const calls = msg.content.filter(
      (b): b is ToolUseBlock => b.type === "tool_use",
    );

    if (msg.stop_reason !== "tool_use" || calls.length === 0) {
      // end_turn, max_tokens, pause_turn (no server tools here) and the rest
      // end the turn. Any tool call left in a cut-off reply gets an error
      // result, so the history stays valid for the next message.
      if (calls.length > 0) {
        history.push({
          role: "user",
          content: calls.map((c) =>
            errorResult(c.id, "Not run: the reply was cut off."),
          ),
        });
      }
      const note =
        msg.stop_reason === "max_tokens"
          ? "\n\n(The reply was cut off: it hit the length limit.)"
          : "";
      return { text: text + note, stopReason: msg.stop_reason ?? "end_turn" };
    }

    if (text) h.onText?.(text);
    const results: ToolResultBlockParam[] = [];
    for (const call of calls) results.push(await runTool(call, h));
    history.push({ role: "user", content: results });
    checkAbort();
  }

  return {
    text: `Stopped after ${MAX_ITERATIONS} steps without finishing. Try a simpler or more specific request.`,
    stopReason: "max_iterations",
  };
}
