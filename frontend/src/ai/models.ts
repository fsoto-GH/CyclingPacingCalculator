/**
 * The models and effort levels a rider can pick for the assistant, with list
 * prices for the cost estimate. No SDK dependency, so Settings can import it.
 */

export type ModelKey = "opus" | "sonnet" | "haiku";
export type Effort = "low" | "medium" | "high";

export interface ModelInfo {
  /** The API model id. */
  id: string;
  /** Short name on the chip. */
  name: string;
  /** Plain-language ranking, shown in menus. */
  tier: "Best" | "Better" | "Good";
  blurb: string;
  /** Whether the API can retry a declined request on another model. */
  serverFallback: boolean;
  /** USD per million tokens. */
  price: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  /** Prompts longer than this cost `longMultiplier` times as much. */
  longPromptTokens?: number;
  longMultiplier?: number;
}

export const MODELS: Record<ModelKey, ModelInfo> = {
  opus: {
    id: "claude-opus-5-6",
    name: "Opus 5.6",
    tier: "Best",
    blurb: "Handles complicated requests most reliably. Costs the most.",
    serverFallback: true,
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  },
  sonnet: {
    id: "claude-sonnet-5-6",
    name: "Sonnet 5.6",
    tier: "Better",
    blurb: "About half the price of Opus. A good choice for everyday edits.",
    serverFallback: true,
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  },
  haiku: {
    id: "claude-haiku-5-5",
    name: "Haiku 5.5",
    tier: "Good",
    blurb:
      "Very cheap. Fine for simple edits; may stumble on multi-step requests.",
    serverFallback: false,
    price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    longPromptTokens: 100_000,
    longMultiplier: 5,
  },
};

export const MODEL_KEYS: ModelKey[] = ["opus", "sonnet", "haiku"];

export const EFFORTS: { key: Effort; name: string; blurb: string }[] = [
  {
    key: "low",
    name: "Low",
    blurb: "Quickest and cheapest. Enough for most edits.",
  },
  { key: "medium", name: "Medium", blurb: "Thinks more before answering." },
  {
    key: "high",
    name: "High",
    blurb: "Thinks the most. Slower and costs more.",
  },
];

export const DEFAULT_MODEL: ModelKey = "opus";
export const DEFAULT_EFFORT: Effort = "low";

export const isModelKey = (x: unknown): x is ModelKey =>
  MODEL_KEYS.includes(x as ModelKey);
export const isEffort = (x: unknown): x is Effort =>
  EFFORTS.some((e) => e.key === x);

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** An estimate of one request's cost in USD, from list prices. */
export function requestCost(model: ModelKey, u: TokenUsage): number {
  const m = MODELS[model];
  const read = u.cache_read_input_tokens ?? 0;
  const written = u.cache_creation_input_tokens ?? 0;
  const long =
    m.longPromptTokens != null &&
    u.input_tokens + read + written > m.longPromptTokens;
  const usd =
    (u.input_tokens * m.price.input +
      read * m.price.cacheRead +
      written * m.price.cacheWrite +
      u.output_tokens * m.price.output) /
    1_000_000;
  return long ? usd * (m.longMultiplier ?? 1) : usd;
}

/** "< $0.01", "$0.14". */
export function formatCost(usd: number): string {
  return usd < 0.01 ? "< $0.01" : `$${usd.toFixed(2)}`;
}
