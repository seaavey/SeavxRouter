import { describe, expect, it } from "vitest";
import type { LogEntry } from "@/lib/apiTypes";
import { liveGroupKey, mergeLiveUsage, sumUsageRows } from "./usageLive";

function entry(partial: Partial<LogEntry> & { id: string }): LogEntry {
  return {
    timestamp: "2026-12-13T03:04:05Z",
    endpoint: "chat",
    provider: "codex",
    model: "gpt-5",
    account: "",
    user: "alice",
    status: 200,
    duration_ms: 120,
    stream: false,
    usage: {
      prompt_tokens: 10,
      completion_tokens: 4,
      thinking_tokens: 1,
      cached_tokens: 2,
      total_tokens: 15,
    },
    ...partial,
  };
}

describe("liveGroupKey", () => {
  it("maps each group_by to the same key the server groups by", () => {
    const e = entry({ id: "a" });
    expect(liveGroupKey(e, "hour")).toBe("2026-12-13T03");
    expect(liveGroupKey(e, "day")).toBe("2026-12-13");
    expect(liveGroupKey(e, "provider")).toBe("codex");
    expect(liveGroupKey(e, "model")).toBe("gpt-5");
    expect(liveGroupKey(e, "user")).toBe("alice");
    expect(liveGroupKey(e, "endpoint")).toBe("chat");
  });
});

describe("mergeLiveUsage", () => {
  it("folds a live entry into its hour bucket with the same fields as the server", () => {
    const rows = [
      {
        key: "2026-12-13T03",
        requests: 2,
        prompt_tokens: 20,
        completion_tokens: 8,
        thinking_tokens: 0,
        cached_tokens: 0,
        total_tokens: 28,
        cost_usd: 0.5,
      },
    ];
    const merged = mergeLiveUsage(rows, [entry({ id: "req_1" })], "hour", new Set());
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      key: "2026-12-13T03",
      requests: 3,
      prompt_tokens: 30,
      completion_tokens: 12,
      thinking_tokens: 1,
      cached_tokens: 2,
      total_tokens: 43,
      cost_usd: 0.5,
    });
  });

  it("creates a bucket when the live entry lands outside the snapshot", () => {
    const merged = mergeLiveUsage([], [entry({ id: "req_1" })], "day", new Set());
    expect(merged).toHaveLength(1);
    expect(merged[0].key).toBe("2026-12-13");
    expect(merged[0].requests).toBe(1);
  });

  it("groups by the selected dimension, not only by time", () => {
    const merged = mergeLiveUsage([], [entry({ id: "req_1" })], "provider", new Set());
    expect(merged[0].key).toBe("codex");
  });

  it("skips entries the server already counted", () => {
    const merged = mergeLiveUsage(
      [],
      [entry({ id: "req_1" }), entry({ id: "req_2" })],
      "day",
      new Set(["req_1"]),
    );
    expect(merged.reduce((n, row) => n + row.requests, 0)).toBe(1);
  });

  it("does not mutate the snapshot rows", () => {
    const rows = [
      {
        key: "2026-12-13",
        requests: 1,
        prompt_tokens: 0,
        completion_tokens: 0,
        thinking_tokens: 0,
        cached_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
      },
    ];
    mergeLiveUsage(rows, [entry({ id: "req_1" })], "day", new Set());
    expect(rows[0].requests).toBe(1);
  });

  it("sums rows for totals", () => {
    const totals = sumUsageRows([
      {
        key: "a",
        requests: 1,
        prompt_tokens: 10,
        completion_tokens: 4,
        thinking_tokens: 1,
        cached_tokens: 2,
        total_tokens: 15,
        cost_usd: 0.25,
      },
      {
        key: "b",
        requests: 2,
        prompt_tokens: 5,
        completion_tokens: 1,
        thinking_tokens: 0,
        cached_tokens: 1,
        total_tokens: 7,
        cost_usd: 0.75,
      },
    ]);
    expect(totals).toMatchObject({
      requests: 3,
      prompt_tokens: 15,
      total_tokens: 22,
      cost_usd: 1,
    });
  });
});
