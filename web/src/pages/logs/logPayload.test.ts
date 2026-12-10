import { describe, expect, it } from "vitest";
import { hasPayload, prettyPayload, redact } from "./logPayload";

describe("redact", () => {
  it("redacts sensitive keys at any depth, including inside arrays", () => {
    const input = {
      messages: [{ role: "user", content: "hi" }],
      headers: { Authorization: "Bearer x", "x-api-key": "k" },
      nested: [{ apiKey: "secret" }],
    };
    const out = redact(input) as Record<string, unknown>;
    const headers = out.headers as Record<string, unknown>;
    expect(headers.Authorization).toBe("[redacted]");
    expect(headers["x-api-key"]).toBe("[redacted]");
    expect((out.nested as [{ apiKey: string }])[0].apiKey).toBe("[redacted]");
    expect((out.messages as [{ content: string }])[0].content).toBe("hi");
  });
});

describe("prettyPayload", () => {
  it("pretty-prints JSON strings and redacts them", () => {
    const out = prettyPayload('{"authorization":"Bearer x","model":"gpt"}');
    expect(out).toContain('"model": "gpt"');
    expect(out).toContain('"authorization": "[redacted]"');
  });

  it("returns non-JSON strings untouched and null/undefined as a placeholder", () => {
    expect(prettyPayload("not json")).toBe("not json");
    expect(prettyPayload(undefined)).toBe("(tidak tersedia)");
    expect(prettyPayload(null)).toBe("(tidak tersedia)");
  });

  it("does not throw on a JSON string holding a bare number", () => {
    expect(prettyPayload("42")).toBe("42");
  });

  it("returns top-level JSON primitives unchanged instead of re-encoding them", () => {
    expect(prettyPayload("1e3")).toBe("1e3");
    expect(prettyPayload('"Bearer secret"')).toBe('"Bearer secret"');
  });
});

describe("hasPayload", () => {
  it("is false for undefined, null and the empty string", () => {
    expect(hasPayload(undefined)).toBe(false);
    expect(hasPayload(null)).toBe(false);
    expect(hasPayload("")).toBe(false);
    expect(hasPayload("{}")).toBe(true);
  });
});
