import { describe, expect, it } from "vitest";
import { parseParam, parseText, patchSearch } from "./searchParams";

describe("parseParam", () => {
  it("accepts listed values and drops everything else", () => {
    const choices = ["all", "2xx", "4xx"] as const;
    expect(parseParam("2xx", choices)).toBe("2xx");
    expect(parseParam("bogus", choices)).toBeUndefined();
    expect(parseParam(7, choices)).toBeUndefined();
    expect(parseParam(undefined, choices)).toBeUndefined();
  });

  it("drops the fallback value so defaults never reach the URL", () => {
    expect(parseParam("all", ["all", "2xx"] as const, "all")).toBeUndefined();
    expect(parseParam("2xx", ["all", "2xx"] as const, "all")).toBe("2xx");
  });
});

describe("parseText", () => {
  it("keeps non-empty strings and drops empty or fallback ones", () => {
    expect(parseText("codex")).toBe("codex");
    expect(parseText("")).toBeUndefined();
    expect(parseText("all", "all")).toBeUndefined();
    expect(parseText(null)).toBeUndefined();
  });
});

describe("patchSearch", () => {
  it("merges the patch and re-normalizes through the parser", () => {
    const parse = (s: Record<string, unknown>) => ({
      ...(s.q ? { q: String(s.q) } : {}),
      ...(s.status && s.status !== "all" ? { status: s.status as string } : {}),
    });
    expect(patchSearch({ q: "abc" }, { status: "2xx" }, parse)).toEqual({
      q: "abc",
      status: "2xx",
    });
    expect(patchSearch({ q: "abc", status: "2xx" }, { status: "all" }, parse)).toEqual({
      q: "abc",
    });
  });
});
