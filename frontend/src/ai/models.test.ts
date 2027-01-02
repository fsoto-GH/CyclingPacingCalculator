import { describe, expect, it } from "vitest";
import { formatCost, requestCost } from "./models";

const M = 1_000_000;

describe("requestCost", () => {
  it("prices each kind of token", () => {
    expect(
      requestCost("opus", { input_tokens: M, output_tokens: 0 }),
    ).toBeCloseTo(4);
    expect(
      requestCost("opus", { input_tokens: 0, output_tokens: M }),
    ).toBeCloseTo(20);
    expect(
      requestCost("sonnet", {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: M,
        cache_creation_input_tokens: M,
      }),
    ).toBeCloseTo(2.6);
  });

  it("charges Haiku's long-prompt price over 100K tokens, cached ones included", () => {
    expect(
      requestCost("haiku", { input_tokens: 100_000, output_tokens: 0 }),
    ).toBeCloseTo(0.01);
    expect(
      requestCost("haiku", {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 200_000,
      }),
    ).toBeCloseTo(0.01);
  });
});

it("formats small costs without rounding them to zero", () => {
  expect(formatCost(0.002)).toBe("< $0.01");
  expect(formatCost(0.144)).toBe("$0.14");
});
