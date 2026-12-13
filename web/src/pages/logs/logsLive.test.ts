import { describe, expect, it } from "vitest";
import type { LogEntry } from "@/lib/apiTypes";
import { matchesLogsFilter, mergeLiveIntoRows } from "./logsLive";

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
      prompt_tokens: 1,
      completion_tokens: 1,
      thinking_tokens: 0,
      cached_tokens: 0,
      total_tokens: 2,
    },
    ...partial,
  };
}

const open = { provider: "", model: "", user: "", status: "all" as const, q: "" };

describe("matchesLogsFilter", () => {
  it("passes everything when no filter is set", () => {
    expect(matchesLogsFilter(entry({ id: "a" }), open)).toBe(true);
  });

  it("filters by provider, model, user and status class", () => {
    const e = entry({ id: "a", provider: "codex", model: "gpt-5", status: 429 });
    expect(matchesLogsFilter(e, { ...open, provider: "codex" })).toBe(true);
    expect(matchesLogsFilter(e, { ...open, provider: "kiro" })).toBe(false);
    expect(matchesLogsFilter(e, { ...open, model: "gpt-5" })).toBe(true);
    expect(matchesLogsFilter(e, { ...open, model: "o3" })).toBe(false);
    expect(matchesLogsFilter(e, { ...open, user: "alice" })).toBe(true);
    expect(matchesLogsFilter(e, { ...open, user: "bob" })).toBe(false);
    expect(matchesLogsFilter(e, { ...open, status: "4xx" })).toBe(true);
    expect(matchesLogsFilter(e, { ...open, status: "2xx" })).toBe(false);
    expect(matchesLogsFilter(e, { ...open, status: "5xx" })).toBe(false);
  });

  it("matches the search text across id, provider, model, user and endpoint", () => {
    const e = entry({ id: "req_abc123", provider: "codex" });
    expect(matchesLogsFilter(e, { ...open, q: "ABC" })).toBe(true);
    expect(matchesLogsFilter(e, { ...open, q: "codex" })).toBe(true);
    expect(matchesLogsFilter(e, { ...open, q: "kiro" })).toBe(false);
  });
});

describe("mergeLiveIntoRows", () => {
  const snapshot = [entry({ id: "s1" }), entry({ id: "s2" })];
  const live = [entry({ id: "l1" }), entry({ id: "s2" })];

  it("puts new entries on top of the newest-first table without duplicates", () => {
    expect(
      mergeLiveIntoRows(snapshot, live, { id: "timestamp", desc: true }).map(
        (e) => e.id,
      ),
    ).toEqual(["l1", "s1", "s2"]);
  });

  it("appends when the table is sorted oldest-first", () => {
    expect(
      mergeLiveIntoRows(snapshot, live, { id: "timestamp", desc: false }).map(
        (e) => e.id,
      ),
    ).toEqual(["s1", "s2", "l1"]);
  });

  it("leaves the table alone when sorted by a server-side column", () => {
    const rows = mergeLiveIntoRows(snapshot, live, { id: "duration_ms", desc: true });
    expect(rows).toBe(snapshot);
  });

  it("returns the same array when nothing is new", () => {
    const rows = mergeLiveIntoRows([entry({ id: "s1" })], [entry({ id: "s1" })], undefined);
    expect(rows).toHaveLength(1);
  });
});
