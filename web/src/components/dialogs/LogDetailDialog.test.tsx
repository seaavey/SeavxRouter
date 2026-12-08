import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { LogEntry } from "@/lib/apiTypes";
import LogDetailDialog from "./LogDetailDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

function errorResponse(status: number, message: string, code: string) {
  return jsonResponse(status, { error: { message, code } });
}

function renderDialog(logId: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <LogDetailDialog logId={logId} onClose={() => {}} />
    </QueryClientProvider>,
  );
  return queryClient;
}

// Unified seavx.db mode returns metadata only: the body fields are empty and
// the byte counters describe what was originally sent.
const metadataOnlyEntry: LogEntry = {
  id: "req_metadata_only",
  timestamp: "2026-12-08T10:00:00Z",
  endpoint: "/v1/chat/completions",
  provider: "openai",
  model: "gpt-test",
  account: "acct",
  user: "user",
  status: 200,
  duration_ms: 120,
  stream: false,
  usage: {
    prompt_tokens: 1,
    completion_tokens: 2,
    thinking_tokens: 0,
    cached_tokens: 0,
    total_tokens: 3,
  },
  request: "",
  response: "",
  request_bytes: 12,
  response_bytes: 34,
  ip: "127.0.0.1",
  user_agent: "test",
};

describe("LogDetailDialog", () => {
  it("shows metadata and byte counts without payload sections when bodies are empty", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, metadataOnlyEntry));
    const queryClient = renderDialog(metadataOnlyEntry.id);

    try {
      expect(await screen.findByText(metadataOnlyEntry.id)).toBeTruthy();
      expect(screen.getByText("Request bytes")).toBeTruthy();
      expect(screen.getByText("Response bytes")).toBeTruthy();
      expect(screen.getByText("12 B")).toBeTruthy();
      expect(screen.getByText("34 B")).toBeTruthy();
      expect(screen.getByText("127.0.0.1")).toBeTruthy();
      expect(screen.getByText("test")).toBeTruthy();
      expect(screen.queryByText("Request")).toBeNull();
      expect(screen.queryByText("Response")).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("reports a missing log by ID instead of a generic unsupported-feature error", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        errorResponse(404, "log not found", "not_found"),
      );
    const queryClient = renderDialog("req_missing");

    try {
      expect(await screen.findByText("Detail tidak tersedia")).toBeTruthy();
      expect(
        screen.getByText(/Log dengan ID ini tidak ditemukan di server/),
      ).toBeTruthy();
      expect(screen.queryByText(/Fitur ini belum didukung server/)).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("explains the retention window on 410 instead of a generic unsupported-feature error", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        errorResponse(
          410,
          "log body is outside the retention window",
          "log_body_unavailable",
        ),
      );
    const queryClient = renderDialog("req_expired");

    try {
      expect(await screen.findByText("Detail tidak tersedia")).toBeTruthy();
      expect(
        screen.getByText(/di luar retensi 1000 request terbaru/),
      ).toBeTruthy();
      expect(screen.queryByText(/Fitur ini belum didukung server/)).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });
});
