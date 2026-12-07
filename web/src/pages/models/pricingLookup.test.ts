import { describe, expect, it } from "vitest";
import { priceForModel } from "./pricingLookup";

const entries = [
  { key: "gpt-5", input: 1.25, output: 10, cached: 0.125 },
  { key: "gpt-5-mini", input: 0.25, output: 2, cached: 0.025 },
  { key: "claude-sonnet-4", input: 3, output: 15, cached: 0.3 },
];

describe("priceForModel", () => {
  it("longest prefix wins after stripping the provider prefix", () => {
    expect(priceForModel("codex/gpt-5-mini-2026", entries)?.key).toBe("gpt-5-mini");
    expect(priceForModel("codex/gpt-5", entries)?.key).toBe("gpt-5");
  });

  it("folds dotted spellings like the Go catalog", () => {
    expect(priceForModel("antigravity/claude-sonnet-4.5", entries)?.key).toBe(
      "claude-sonnet-4",
    );
  });

  it("returns undefined for unpriced models", () => {
    expect(priceForModel("groq/llama-3.3-70b", entries)).toBeUndefined();
  });
});
