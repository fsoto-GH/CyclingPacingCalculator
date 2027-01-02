import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import {
  buildParams,
  effortChange,
  effortInForce,
  MAX_ITERATIONS,
  runTurn,
  TurnAbortedError,
  type Message,
  type MessageParam,
  type SendFn,
  type StreamParams,
} from "./agentLoop";
import { TOOLS } from "./tools";
import { MODELS } from "./models";

type Block = Anthropic.Beta.BetaContentBlock;

function message(
  content: Block[],
  stop_reason: Message["stop_reason"],
): Message {
  return {
    id: `msg_${Math.random()}`,
    type: "message",
    role: "assistant",
    model: MODELS.opus.id,
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  } as unknown as Message;
}

const thinking = {
  type: "thinking",
  thinking: "",
  signature: "sig",
} as unknown as Block;
const text = (t: string) =>
  ({ type: "text", text: t, citations: null }) as unknown as Block;
const toolUse = (id: string, name: string, input: unknown) =>
  ({ type: "tool_use", id, name, input }) as unknown as Block;

/** A fake send that replays scripted replies and records each request. */
function scripted(replies: Message[]) {
  const requests: StreamParams[] = [];
  const send: SendFn = async (params) => {
    requests.push(structuredClone(params));
    const next = replies.shift();
    if (!next) throw new Error("no more scripted replies");
    return next;
  };
  return { send, requests };
}

const proposal = {
  summary: "Clear down time on all splits",
  ops: [
    {
      op: "set_split_fields",
      where: { segment: "all", split: "all" },
      fields: { down_time: "" },
    },
  ],
};

describe("runTurn", () => {
  it("runs get_plan → propose_edits → end_turn with a valid history", async () => {
    const { send, requests } = scripted([
      message(
        [thinking, text("Let me look."), toolUse("tu_1", "get_plan", {})],
        "tool_use",
      ),
      message(
        [
          thinking,
          toolUse("tu_2", "propose_edits", proposal),
          toolUse("tu_3", "read_guide", { section_ids: ["how-it-works"] }),
        ],
        "tool_use",
      ),
      message(
        [thinking, text("Done — down time now follows the ratio.")],
        "end_turn",
      ),
    ]);
    const history: MessageParam[] = [];
    const onProposal = vi.fn(async () => ({ status: "applied", changed: 14 }));
    const onText = vi.fn();
    const onUsage = vi.fn();
    const before = Date.now();
    const result = await runTurn(
      history,
      "Clear down time on all splits",
      {
        getPlan: () => ({ segments: [] }),
        checkPlan: () => ({}),
        onProposal,
        onText,
        onUsage,
      },
      send,
    );

    expect(result).toEqual({
      text: "Done — down time now follows the ratio.",
      stopReason: "end_turn",
    });
    expect(onProposal).toHaveBeenCalledWith(proposal);
    expect(onText).toHaveBeenCalledWith("Let me look.");

    expect(history.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(history[0].content).toBe("Clear down time on all splits");
    // The assistant content is appended whole, thinking blocks included.
    expect((history[1].content as Block[])[0]).toBe(thinking);
    expect(history[3].content).toHaveLength(3);

    // One user message answers every tool call of the previous assistant message.
    const results = history[4]
      .content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(results.map((r) => r.tool_use_id)).toEqual(["tu_2", "tu_3"]);
    expect(JSON.parse(results[0].content as string)).toEqual({
      status: "applied",
      changed: 14,
    });
    expect(JSON.parse(results[1].content as string).sections[0].id).toBe(
      "how-it-works",
    );
    const planResult = (
      history[2].content as Anthropic.Beta.BetaToolResultBlockParam[]
    )[0];
    expect(planResult).toMatchObject({
      type: "tool_result",
      tool_use_id: "tu_1",
    });

    // Each request carried the history so far and the fixed settings.
    expect(requests).toHaveLength(3);
    expect(requests[0].messages).toHaveLength(1);
    expect(requests[2].messages).toHaveLength(5);
    expect(requests[0]).toMatchObject({
      model: "claude-opus-5-6",
      max_tokens: 16000,
      output_config: { effort: "low" },
      betas: expect.arrayContaining(["server-side-fallback-2026-07-01"]),
      fallbacks: "default",
      // Automatic caching for the conversation (the system prompt has its own).
      cache_control: { type: "ephemeral" },
    });
    // Usage is reported for every request, with when it started.
    expect(onUsage).toHaveBeenCalledTimes(3);
    expect(onUsage.mock.calls[0][0]).toEqual({
      input_tokens: 1,
      output_tokens: 1,
    });
    expect(onUsage.mock.calls[0][1]).toBeGreaterThanOrEqual(before);
    expect(requests[0].tools).toEqual(TOOLS);
    expect(requests[0]).not.toHaveProperty("tool_choice");
  });

  it("answers unknown tools and bad input with is_error results", async () => {
    const { send } = scripted([
      message(
        [
          toolUse("a", "delete_everything", {}),
          toolUse("b", "propose_edits", { summary: "x", ops: [] }),
          toolUse("c", "read_guide", { section_ids: "how-it-works" }),
        ],
        "tool_use",
      ),
      message([text("Sorry.")], "end_turn"),
    ]);
    const history: MessageParam[] = [];
    const onProposal = vi.fn();
    await runTurn(
      history,
      "hi",
      { getPlan: () => ({}), checkPlan: () => ({}), onProposal },
      send,
    );
    const results = history[2]
      .content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(results.map((r) => [r.tool_use_id, r.is_error])).toEqual([
      ["a", true],
      ["b", true],
      ["c", true],
    ]);
    expect(results[0].content).toContain(
      "get_plan, check_plan, read_guide, propose_edits",
    );
    expect(onProposal).not.toHaveBeenCalled();
  });

  it("answers check_plan with the plan review", async () => {
    const { send } = scripted([
      message([toolUse("c", "check_plan", {})], "tool_use"),
      message([text("One stop is closed.")], "end_turn"),
    ]);
    const history: MessageParam[] = [];
    const getPlan = vi.fn();
    const onStatus = vi.fn();
    const review = { status: "checked", warnings: 1 };
    await runTurn(
      history,
      "Review my plan",
      { getPlan, checkPlan: () => review, onProposal: vi.fn(), onStatus },
      send,
    );
    const [result] = history[2]
      .content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(result).toMatchObject({ type: "tool_result", tool_use_id: "c" });
    expect(result.is_error).toBeUndefined();
    expect(JSON.parse(result.content as string)).toEqual(review);
    expect(getPlan).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith("Checking the plan…");
  });

  it("does not append a refused reply", async () => {
    const { send } = scripted([message([], "refusal")]);
    const history: MessageParam[] = [];
    const r = await runTurn(
      history,
      "hi",
      { getPlan: () => ({}), checkPlan: () => ({}), onProposal: vi.fn() },
      send,
    );
    expect(r.stopReason).toBe("refusal");
    expect(history).toHaveLength(1);
  });

  it("closes a tool call cut off by max_tokens", async () => {
    const { send } = scripted([
      message([toolUse("t", "get_plan", {})], "max_tokens"),
    ]);
    const history: MessageParam[] = [];
    const r = await runTurn(
      history,
      "hi",
      { getPlan: () => ({}), checkPlan: () => ({}), onProposal: vi.fn() },
      send,
    );
    expect(r.stopReason).toBe("max_tokens");
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(
      (history[2].content as Anthropic.Beta.BetaToolResultBlockParam[])[0],
    ).toMatchObject({
      tool_use_id: "t",
      is_error: true,
    });
  });

  it("stops after the iteration cap", async () => {
    const replies = Array.from({ length: MAX_ITERATIONS + 1 }, (_, k) =>
      message([toolUse(`t${k}`, "get_plan", {})], "tool_use"),
    );
    const { send, requests } = scripted(replies);
    const r = await runTurn(
      [],
      "hi",
      { getPlan: () => ({}), checkPlan: () => ({}), onProposal: vi.fn() },
      send,
    );
    expect(r.stopReason).toBe("max_iterations");
    expect(requests).toHaveLength(MAX_ITERATIONS);
  });

  it("answers the pending proposal, then throws when aborted while waiting", async () => {
    const { send } = scripted([
      message([toolUse("p", "propose_edits", proposal)], "tool_use"),
    ]);
    const ctrl = new AbortController();
    const history: MessageParam[] = [];
    const onProposal = async () => {
      ctrl.abort();
      return { status: "rejected", reason: "rider discarded" };
    };
    await expect(
      runTurn(
        history,
        "hi",
        {
          getPlan: () => ({}),
          checkPlan: () => ({}),
          onProposal,
          signal: ctrl.signal,
        },
        send,
      ),
    ).rejects.toBeInstanceOf(TurnAbortedError);
    // The tool call still has its result, so the history stays valid.
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });
});

describe("model and effort", () => {
  it("sends the chosen model and effort, with fallbacks only where the model has them", () => {
    const opus = buildParams([], "opus", "low");
    expect(opus).toMatchObject({
      model: "claude-opus-5-6",
      output_config: { effort: "low" },
      fallbacks: "default",
    });
    const haiku = buildParams([], "haiku", "high");
    expect(haiku).toMatchObject({
      model: "claude-haiku-5-5",
      output_config: { effort: "high" },
    });
    expect("fallbacks" in haiku).toBe(false);
  });

  it("drops thinking blocks that no longer match instead of failing an old chat", () => {
    const p = buildParams([]);
    expect(p.thinking).toEqual({
      type: "adaptive",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    });
    expect(p.betas).toContain("thinking-binding-controls-2026-08-01");
  });

  it("reads the effort in force from the history", () => {
    const history: MessageParam[] = [{ role: "user", content: "a" }];
    expect(effortInForce(history, "low")).toBe("low");
    history.push(effortChange("high"), { role: "user", content: "b" });
    expect(effortInForce(history, "low")).toBe("high");
  });

  it("discards a reply that never matched the schema, and runs none of its tools", async () => {
    const { send } = scripted([
      message(
        [toolUse("t1", "propose_edits", { summary: "x" })],
        "schema_enforcement_failed",
      ),
    ]);
    const history: MessageParam[] = [];
    const onProposal = vi.fn();
    const res = await runTurn(
      history,
      "do it",
      { getPlan: () => ({}), checkPlan: () => ({}), onProposal },
      send,
    );
    expect(res.stopReason).toBe("schema_enforcement_failed");
    expect(res.text).toMatch(/Send it again/);
    expect(onProposal).not.toHaveBeenCalled();
    expect(history).toHaveLength(1);
  });
});
