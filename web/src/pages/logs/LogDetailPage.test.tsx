import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { LogEntry } from "@/lib/apiTypes";
import LogDetailPage from "./LogDetailPage";

const route = vi.hoisted(() => ({
  id: "req_metadata_only",
  search: {} as Record<string, string>,
}));

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ id: route.id }),
  useSearch: () => route.search,
  Link: (props: { children: React.ReactNode; search?: unknown }) => (
    <a data-search={JSON.stringify(props.search ?? null)}>{props.children}</a>
  ),
}));

vi.mock("@/hooks/useSonner", () => ({ default: () => ({ toast }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toast.success.mockClear();
  toast.error.mockClear();
  route.id = "req_metadata_only";
  route.search = {};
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

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <LogDetailPage />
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

describe("LogDetailPage", () => {
  it("shows metadata and byte counts without payload sections when bodies are empty", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, metadataOnlyEntry));
    const queryClient = renderPage();

    try {
      expect(await screen.findByText(metadataOnlyEntry.id)).toBeTruthy();
      expect(screen.getByText("Request bytes")).toBeTruthy();
      expect(screen.getByText("Response bytes")).toBeTruthy();
      expect(screen.getByText("12 B")).toBeTruthy();
      expect(screen.getByText("34 B")).toBeTruthy();
      expect(screen.getByText("openai")).toBeTruthy();
      expect(screen.getByText("gpt-test")).toBeTruthy();
      expect(screen.getByText("127.0.0.1")).toBeTruthy();
      expect(screen.queryByText("Request body")).toBeNull();
      expect(
        screen.getByText(
          /Request\/response bodies are not stored in this mode/,
        ),
      ).toBeTruthy();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("reports a missing log by ID instead of a generic error", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        errorResponse(404, "log not found", "log_not_found"),
      );
    const queryClient = renderPage();

    try {
      expect(await screen.findByText("Log not found")).toBeTruthy();
      expect(screen.queryByText(/Failed to load data/)).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("explains the retention window on 410", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        errorResponse(
          410,
          "log body is outside the retention window",
          "log_body_unavailable",
        ),
      );
    const queryClient = renderPage();

    try {
      expect(
        await screen.findByText(/retention window of the latest 1000 requests/),
      ).toBeTruthy();
      expect(screen.queryByText(/Failed to load data/)).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("never renders the response body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        jsonResponse(200, {
          ...metadataOnlyEntry,
          request: '{"messages":[]}',
          response: '{"choices":[]}',
        }),
    );
    const queryClient = renderPage();

    try {
      expect(await screen.findByText("Request body")).toBeTruthy();
      expect(screen.queryByText(/choices/)).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("keeps the active filters on the back link", async () => {
    route.search = { range: "24h" };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, metadataOnlyEntry));
    const queryClient = renderPage();

    try {
      const back = await screen.findByText("Logs");
      expect(back.closest("a")?.dataset.search).toContain("24h");
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("copies the ID when the ID itself is clicked and toasts", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, metadataOnlyEntry));
    const queryClient = renderPage();

    try {
      const idButton = await screen.findByRole("button", {
        name: metadataOnlyEntry.id,
      });
      idButton.click();
      expect(writeText).toHaveBeenCalledWith(metadataOnlyEntry.id);
      expect(toast.success).toHaveBeenCalledWith("Request ID copied.");
      expect(screen.queryByText("Copy")).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("links the provider value to its detail page", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(200, metadataOnlyEntry));
    const queryClient = renderPage();

    try {
      await screen.findByText(metadataOnlyEntry.id);
      const provider = screen.getByText("openai");
      expect(provider.closest("a")?.textContent).toBe("openai");
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });

  it("refetches when the route ID changes instead of showing stale data", async () => {
    route.id = "req_a";
    const seen: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        seen.push(url);
        return jsonResponse(200, {
          ...metadataOnlyEntry,
          id: url.endsWith("req_b") ? "req_b" : "req_a",
        });
      });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <LogDetailPage />
      </QueryClientProvider>,
    );

    try {
      expect(await screen.findByText("req_a")).toBeTruthy();
      route.id = "req_b";
      rerender(
        <QueryClientProvider client={queryClient}>
          <LogDetailPage />
        </QueryClientProvider>,
      );
      expect(await screen.findByText("req_b")).toBeTruthy();
      expect(seen.some((u) => u.endsWith("req_b"))).toBe(true);
      expect(screen.queryByText("req_a")).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });
});
