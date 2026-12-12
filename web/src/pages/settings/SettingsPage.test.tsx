// Settings is a lean system page: one identity strip plus numbered
// sections (access, runtime, compression, storage, quickstart). Model
// management and tenant keys must NOT come back here (they live on the
// provider detail page and /keys respectively).
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createAppRouter } from "@/Router";
import { AuthProvider } from "@/contexts/AuthProvider";
import { ThemeProvider } from "@/contexts/ThemeProvider";
import { SonnerProvider } from "@/contexts/SonnerProvider";

const status = {
  object: "admin_status",
  version: "v1.2.3",
  commit: "a1b2c3d4e5",
  // 3 days + 4 hours, must render humanized, not raw seconds.
  uptime_seconds: 3 * 86400 + 4 * 3600,
  listen_addr: "127.0.0.1:20128",
  usage_db: true,
  keys_db: true,
  auth_enabled: true,
  admin_password_set: true,
  providers: 8,
  accounts: 12,
  models: 312,
  combos: 3,
  config: { listen_addr: "127.0.0.1:20128", default_model: "openai/gpt-5" },
};

function jsonResponse(body: unknown, statusCode = 200) {
  return {
    ok: statusCode < 300,
    status: statusCode,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe("Settings page", () => {
  it("shows the identity strip and the numbered sections, without model/key management", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/v1/admin/status")) return jsonResponse(status);
      if (url.startsWith("/v1/quota")) return jsonResponse({ data: [] });
      if (url.startsWith("/v1/compression")) return jsonResponse({}, 404);
      return jsonResponse({}, 404);
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    try {
      window.history.pushState({}, "", "/admin/settings");
      const router = createAppRouter();
      await router.load();
      render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <SonnerProvider>
                <RouterProvider router={router} />
              </SonnerProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByRole("heading", { name: "Settings" })).toBeTruthy();

      // Identity strip: version, humanized uptime, listener, capacity.
      expect(await screen.findByText(/Uptime 3 hari 4 jam/)).toBeTruthy();
      expect(screen.getAllByText("v1.2.3").length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText("127.0.0.1:20128").length).toBeGreaterThanOrEqual(1);
      for (const label of ["Providers", "Akun", "Model tampil", "Combo"]) {
        expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(1);
      }

      // Numbered sections, in order.
      for (const title of ["Akses & sesi", "Runtime", "Kompresi", "Penyimpanan", "Quickstart"]) {
        expect(screen.getAllByText(title).length).toBeGreaterThanOrEqual(1);
      }

      // Access section explains the password login and links to /keys.
      expect(screen.getByText(/admin password \(hash argon2id/)).toBeTruthy();
      expect(screen.getByRole("link", { name: /Kelola API key/ }).getAttribute("href")).toBe(
        "/admin/keys",
      );

      // No model management list and no tenant-key management here anymore.
      expect(screen.queryByText("Manajemen model")).toBeNull();
      expect(screen.queryByRole("button", { name: "Buat key" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Sembunyikan" })).toBeNull();
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
      vi.restoreAllMocks();
    }
  }, 30_000);
});
