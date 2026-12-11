import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageGroup } from "@/lib/apiTypes";
import { toCsv } from "@/lib/csv";
import {
  ALL_RANGE_MAX_DAYS,
  allRangeSpan,
  averageCostPerRequest,
  breakdownRows,
  cacheHitPercent,
  costSharePercent,
  sortBreakdownRows,
  sumBreakdownRows,
  tokenParts,
  toggleUsageSort,
  usageCsvRows,
} from "./usageMetrics";

function row(partial: Partial<UsageGroup> & { key: string }): UsageGroup {
  return {
    requests: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    thinking_tokens: 0,
    cached_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
    ...partial,
  };
}

describe("tokenParts", () => {
  it("counts cached input once and keeps it inside input", () => {
    expect(
      tokenParts({
        prompt_tokens: 100,
        cached_tokens: 30,
        completion_tokens: 20,
        thinking_tokens: 5,
      }),
    ).toEqual({ input: 70, cache: 30, output: 20, thinking: 5, total: 125 });
  });

  it("clamps cached input that exceeds the reported prompt", () => {
    expect(
      tokenParts({
        prompt_tokens: 10,
        cached_tokens: 50,
        completion_tokens: 2,
        thinking_tokens: 0,
      }),
    ).toEqual({ input: 0, cache: 10, output: 2, thinking: 0, total: 12 });
  });

  it("treats missing, negative and non-finite values as zero", () => {
    expect(tokenParts(undefined)).toEqual({
      input: 0,
      cache: 0,
      output: 0,
      thinking: 0,
      total: 0,
    });
    expect(
      tokenParts({
        prompt_tokens: Number.NaN,
        cached_tokens: -5,
        completion_tokens: Number.POSITIVE_INFINITY,
        thinking_tokens: -1,
      }),
    ).toEqual({ input: 0, cache: 0, output: 0, thinking: 0, total: 0 });
  });
});

describe("cacheHitPercent", () => {
  it("is cached input over total input", () => {
    expect(
      cacheHitPercent({
        prompt_tokens: 200,
        cached_tokens: 50,
        completion_tokens: 0,
        thinking_tokens: 0,
      }),
    ).toBe(25);
  });

  it("never divides by zero and caps at 100", () => {
    expect(
      cacheHitPercent({
        prompt_tokens: 0,
        cached_tokens: 10,
        completion_tokens: 0,
        thinking_tokens: 0,
      }),
    ).toBe(0);
    expect(
      cacheHitPercent({
        prompt_tokens: 10,
        cached_tokens: 999,
        completion_tokens: 0,
        thinking_tokens: 0,
      }),
    ).toBe(100);
  });
});

describe("cost helpers", () => {
  it("averages cost per request only when requests exist", () => {
    expect(averageCostPerRequest(1, 4)).toBe(0.25);
    expect(averageCostPerRequest(1, 0)).toBeUndefined();
    expect(averageCostPerRequest(Number.NaN, 2)).toBe(0);
    expect(averageCostPerRequest(1, Number.NaN)).toBeUndefined();
  });

  it("shares are safe with a zero or negative total", () => {
    expect(costSharePercent(25, 100)).toBe(25);
    expect(costSharePercent(5, 0)).toBe(0);
    expect(costSharePercent(150, 100)).toBe(100);
    expect(costSharePercent(-5, 100)).toBe(0);
  });
});

describe("breakdown rows", () => {
  const rows = breakdownRows([
    row({ key: "openai", requests: 2, prompt_tokens: 10, cached_tokens: 4, cost_usd: 1 }),
    row({ key: "anthropic", requests: 1, prompt_tokens: 5, cost_usd: 3 }),
  ]);

  it("derives token buckets and cost share per group", () => {
    expect(rows[0]).toMatchObject({
      group: "openai",
      input: 6,
      cache: 4,
      total: 10,
      share: 25,
    });
    expect(rows[1].share).toBe(75);
  });

  it("sums the footer from the displayed rows", () => {
    expect(sumBreakdownRows(rows)).toEqual({
      requests: 3,
      input: 11,
      cache: 4,
      output: 0,
      thinking: 0,
      total: 15,
      cost: 4,
    });
  });

  it("sorts by a column with the group name as a deterministic tie-breaker", () => {
    const tied = breakdownRows([
      row({ key: "b", cost_usd: 1, requests: 1 }),
      row({ key: "a", cost_usd: 1, requests: 2 }),
    ]);
    expect(
      sortBreakdownRows(tied, { key: "cost", direction: "desc" }).map((r) => r.group),
    ).toEqual(["a", "b"]);
    expect(
      sortBreakdownRows(tied, { key: "requests", direction: "desc" }).map((r) => r.group),
    ).toEqual(["a", "b"]);
    expect(
      sortBreakdownRows(tied, { key: "requests", direction: "asc" }).map((r) => r.group),
    ).toEqual(["b", "a"]);
  });

  it("toggles direction on the same column and resets on a new one", () => {
    expect(toggleUsageSort({ key: "cost", direction: "desc" }, "cost")).toEqual({
      key: "cost",
      direction: "asc",
    });
    expect(toggleUsageSort({ key: "cost", direction: "asc" }, "requests")).toEqual({
      key: "requests",
      direction: "desc",
    });
    expect(toggleUsageSort({ key: "cost", direction: "asc" }, "group")).toEqual({
      key: "group",
      direction: "asc",
    });
  });
});

describe("usageCsvRows", () => {
  it("always exports thinking and escapes commas, quotes and newlines", () => {
    const rows = breakdownRows([
      row({
        key: 'weird,"group"\nname',
        prompt_tokens: 8,
        cached_tokens: 3,
        completion_tokens: 2,
        thinking_tokens: 1,
        cost_usd: 0.5,
      }),
    ]);
    const csv = usageCsvRows(rows);
    expect(csv[0]).toContain("thinking_tokens");
    expect(csv[1]).toEqual([
      'weird,"group"\nname',
      0,
      5,
      3,
      2,
      1,
      11,
      0.5,
      "100.00",
    ]);
    expect(toCsv(csv)).toContain('"weird,""group""\nname"');
  });
});

describe("allRangeSpan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T13:30:00+07:00"));
    vi.stubEnv("TZ", "Asia/Jakarta");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("falls back to 30 days without data", () => {
    expect(allRangeSpan([])).toEqual({ days: 30, truncated: false });
  });

  it("covers the recorded history but caps the point count", () => {
    expect(allRangeSpan([row({ key: "2026-12-10" })])).toEqual({
      days: 1,
      truncated: false,
    });
    expect(allRangeSpan([row({ key: "2020-01-01" })])).toEqual({
      days: ALL_RANGE_MAX_DAYS,
      truncated: true,
    });
  });

  it("ignores invalid keys", () => {
    expect(allRangeSpan([row({ key: "not-a-date" })])).toEqual({
      days: 30,
      truncated: false,
    });
  });
});
