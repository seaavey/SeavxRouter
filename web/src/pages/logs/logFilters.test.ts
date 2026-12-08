import { describe, expect, it } from "vitest";
import { parseLogsSearch, withLogsSearchPatch } from "./logFilters";

describe("parseLogsSearch", () => {
  it("keeps valid values and drops defaults and unknown values", () => {
    expect(
      parseLogsSearch({
        q: "req_1",
        provider: "codex",
        status: "5xx",
        range: "7d",
      }),
    ).toEqual({ q: "req_1", provider: "codex", status: "5xx", range: "7d" });
    expect(
      parseLogsSearch({
        q: "",
        provider: "all",
        status: "bogus",
        range: "30d",
        other: "x",
      }),
    ).toEqual({});
  });
});

describe("withLogsSearchPatch", () => {
  it("merges a patch and removes keys reset to their default", () => {
    const current = { q: "abc", status: "2xx" as const };
    expect(withLogsSearchPatch(current, { provider: "codex" })).toEqual({
      q: "abc",
      status: "2xx",
      provider: "codex",
    });
    expect(withLogsSearchPatch(current, { q: undefined })).toEqual({
      status: "2xx",
    });
    expect(withLogsSearchPatch(current, { status: "all" })).toEqual({
      q: "abc",
    });
  });
});
