import { describe, expect, it } from "vitest";
import { buildUsageMap, keyLimit, usageForKey } from "./keyUsage";

const usage = (cost_usd: number, total_tokens = 0) => ({
  cost_usd,
  total_tokens,
  requests: 1,
});
const key = (budget_usd = 0, limit_token = 0) => ({ budget_usd, limit_token });

describe("keyUsage", () => {
  it("looks usage up by key:<name>", () => {
    const map = buildUsageMap([
      { key: "key:tim-backend", cost_usd: 8, total_tokens: 100, requests: 3 },
    ]);
    expect(usageForKey(map, "tim-backend")).toEqual({
      cost_usd: 8,
      total_tokens: 100,
      requests: 3,
    });
    expect(usageForKey(map, "lain")).toBeUndefined();
  });

  it("has no pct when the key has no limit", () => {
    const r = keyLimit(key(), usage(8));
    expect(r.pct).toBeUndefined();
    expect(r.band).toBe("none");
  });

  it("has no pct when there is no usage yet", () => {
    expect(keyLimit(key(10), undefined).pct).toBeUndefined();
  });

  it("rounds once and bands at 75 and 90", () => {
    expect(keyLimit(key(10), usage(7.46)).pct).toBe(75); // 74.6 → 75
    expect(keyLimit(key(10), usage(7.46)).band).toBe("warning");
    expect(keyLimit(key(10), usage(8)).band).toBe("warning");
    expect(keyLimit(key(10), usage(8.95)).band).toBe("danger"); // 89.5 → 90
    expect(keyLimit(key(10), usage(9.5)).band).toBe("danger");
    expect(keyLimit(key(10), usage(1)).band).toBe("ok");
  });

  it("uses the larger of budget and token percentages", () => {
    const r = keyLimit(key(100, 1000), usage(10, 950));
    expect(r.budgetPct).toBe(10);
    expect(r.tokenPct).toBe(95);
    expect(r.pct).toBe(95);
    expect(r.band).toBe("danger");
  });
});
