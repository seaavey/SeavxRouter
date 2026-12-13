import { describe, expect, it } from "vitest";
import type { LogEntry } from "@/lib/apiTypes";
import { explainStatus, statusReason } from "./statusExplain";

const base: LogEntry = {
  id: "req_x",
  timestamp: "2026-12-13T04:18:00Z",
  endpoint: "/v1/chat/completions",
  provider: "subq",
  model: "subq/subq-savant-1.4",
  account: "a1435e5876eb",
  user: "a1435e5876eb",
  status: 200,
  duration_ms: 7200,
  stream: true,
  usage: {
    prompt_tokens: 0,
    completion_tokens: 0,
    thinking_tokens: 0,
    cached_tokens: 0,
    total_tokens: 0,
  },
  request_bytes: 759_603,
  response_bytes: 0,
  ip: "127.0.0.1",
  user_agent: "OpenAI/Python 2.54.0",
};

describe("explainStatus", () => {
  it("returns null for successful requests", () => {
    expect(explainStatus(base)).toBeNull();
  });

  it("returns null when no status was recorded", () => {
    expect(explainStatus({ ...base, status: 0 })).toBeNull();
  });

  it("classifies a 408 as a client error with timeout causes", () => {
    const info = explainStatus({ ...base, status: 408 });
    expect(info).not.toBeNull();
    expect(info?.klass).toBe("client");
    expect(info?.reason).toBe("Request Timeout");
    expect(info?.causes.some((c) => /memutus koneksi/.test(c))).toBe(true);
  });

  it("classifies 5xx as a server error", () => {
    const info = explainStatus({ ...base, status: 502 });
    expect(info?.klass).toBe("server");
    expect(info?.reason).toBe("Bad Gateway");
  });

  it("reads facts from the entry: no tokens and a big request with an empty response", () => {
    const info = explainStatus({ ...base, status: 408 });
    expect(
      info?.hints.some((h) => /Tidak ada token yang terkirim/.test(h)),
    ).toBe(true);
    expect(info?.hints.some((h) => /741\.8 KB/.test(h))).toBe(true);
    expect(info?.hints.some((h) => /Request ini stream/.test(h))).toBe(true);
  });

  it("does not claim an empty response when tokens and bytes were sent", () => {
    const info = explainStatus({
      ...base,
      status: 500,
      usage: { ...base.usage, prompt_tokens: 10, completion_tokens: 4 },
      ttft_ms: 120,
      response_bytes: 512,
    });
    expect(info?.hints).toEqual([]);
  });

  it("falls back to a generic reason for unknown codes", () => {
    expect(statusReason(599)).toBe("Server Error");
    expect(statusReason(499)).toBe("Client Closed Request");
    const info = explainStatus({ ...base, status: 418 });
    expect(info?.reason).toBe("Client Error");
    expect(info?.causes.length).toBeGreaterThan(0);
  });

  it("gives specific advice for 408 and 429", () => {
    expect(explainStatus({ ...base, status: 408 })?.advice).toMatch(/timeout/);
    expect(explainStatus({ ...base, status: 429 })?.advice).toMatch(/limit/);
  });
});
