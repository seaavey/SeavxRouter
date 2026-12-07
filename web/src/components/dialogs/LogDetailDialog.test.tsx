import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LogDetailDialog from "./LogDetailDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function errorResponse(status: number, message: string, code: string) {
  return {
    ok: status < 300,
    status,
    text: async () =>
      JSON.stringify({ error: { message, code } }),
  } as Response;
}

describe("LogDetailDialog unavailable body", () => {
  it("explains the retention window on 410 instead of a generic unsupported-feature error", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        errorResponse(410, "log body is outside the retention window", "log_body_unavailable"),
      );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <LogDetailDialog logId="req_expired" onClose={() => {}} />
        </QueryClientProvider>,
      );

      expect(await screen.findByText("Detail tidak tersedia")).toBeTruthy();
      expect(screen.getByText(/di luar retensi 1000 request terbaru/)).toBeTruthy();
      expect(screen.queryByText(/Fitur ini belum didukung server/)).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
    }
  });
});
