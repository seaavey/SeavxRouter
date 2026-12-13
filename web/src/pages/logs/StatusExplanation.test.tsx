import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { LogEntry } from "@/lib/apiTypes";
import LogDetailPage from "./LogDetailPage";

const route = vi.hoisted(() => ({ id: "req_failed", search: {} as Record<string, string> }));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ id: route.id }),
  useSearch: () => route.search,
  Link: (props: { children: React.ReactNode; search?: unknown }) => (
    <a data-search={JSON.stringify(props.search ?? null)}>{props.children}</a>
  ),
}));

vi.mock("@/hooks/useSonner", () => ({ default: () => ({ toast: { success: vi.fn() } }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  route.id = "req_failed";
  route.search = {};
});

function jsonResponse(status: number, body: unknown) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <LogDetailPage />
    </QueryClientProvider>,
  );
  return queryClient;
}

// The request from the screenshot: 741.8 KB body, stream, 408, no tokens.
const timedOutEntry: LogEntry = {
  id: "req_failed",
  timestamp: "2026-12-13T04:18:00Z",
  endpoint: "/v1/chat/completions",
  provider: "subq",
  model: "subq/subq-savant-1.4",
  account: "a1435e5876eb",
  user: "a1435e5876eb",
  status: 408,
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

describe("LogDetailPage status explanation", () => {
  it("explains a failed request: reason, causes, facts from the entry, advice", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, timedOutEntry));
    const queryClient = renderPage();

    try {
      expect(await screen.findByLabelText("Penjelasan status")).toBeTruthy();
      expect(screen.getByText(/Request Timeout/)).toBeTruthy();
      expect(screen.getByText("Kemungkinan penyebab")).toBeTruthy();
      expect(screen.getByText("Dari request ini")).toBeTruthy();
      expect(screen.getByText(/Tidak ada token yang terkirim/)).toBeTruthy();
      expect(
        screen.getByText(/body request, tapi respons yang kembali kosong/),
      ).toBeTruthy();
      expect(screen.getByText("Saran")).toBeTruthy();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("renders no explanation panel for a successful request", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, { ...timedOutEntry, status: 200 }));
    const queryClient = renderPage();

    try {
      expect(await screen.findByText("req_failed")).toBeTruthy();
      expect(screen.queryByLabelText("Penjelasan status")).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });
});
