import { describe, expect, it } from "vitest";
import type { LogEntry } from "@/lib/apiTypes";
import mergeLogEntries from "./logs";

function log(id: string): LogEntry {
  return {
    id,
    timestamp: "2026-12-07T03:00:00Z",
    endpoint: "chat",
    provider: "codex",
    model: "m",
    account: "",
    user: "",
    status: 200,
    duration_ms: 10,
    stream: false,
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      thinking_tokens: 0,
      cached_tokens: 0,
      total_tokens: 0,
    },
  };
}

describe("mergeLogEntries", () => {
  it("keeps the first-list order and drops duplicate ids from the second list", () => {
    const merged = mergeLogEntries(
      [log("live-1"), log("live-2")],
      [log("live-2"), log("snap-1"), log("live-1"), log("snap-2")],
    );
    expect(merged.map((l) => l.id)).toEqual([
      "live-1",
      "live-2",
      "snap-1",
      "snap-2",
    ]);
  });

  it("returns an empty list when both lists are empty", () => {
    expect(mergeLogEntries([], [])).toEqual([]);
  });
});
