import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createAppRouter } from "@/Router";
import { AuthProvider } from "@/contexts/AuthProvider";
import { ThemeProvider } from "@/contexts/ThemeProvider";
import { SonnerProvider } from "@/contexts/SonnerProvider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const status = {
  object: "admin_status",
  version: "v1.2.3",
  commit: "a1b2c3d4e5",
  uptime_seconds: 3600,
  listen_addr: "127.0.0.1:20128",
  usage_db: true,
  keys_db: true,
  auth_enabled: true,
  providers: 1,
  accounts: 1,
  models: 1,
  combos: 0,
};

const adminProviders = {
  object: "admin_providers",
  data: [
    {
      name: "codex",
      type: "builtin",
      auth_type: "oauth",
      accounts: [{ email: "a@example.com" }],
      model_count: 1,
      default_model: "codex/gpt-5",
    },
  ],
};

function jsonResponse(body: unknown, statusCode = 200) {
  return {
    ok: statusCode < 300,
    status: statusCode,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe("Provider detail delete", () => {
  it("deletes the provider after confirmation and returns to the list", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method =
          (init as RequestInit | undefined)?.method ?? "GET";
        calls.push({ url, method });
        if (url.startsWith("/v1/admin/providers/") && method === "DELETE") {
          return jsonResponse({
            object: "admin_provider",
            name: "codex",
            removed_accounts: 1,
            restart_required: false,
          });
        }
        if (url.startsWith("/v1/admin/providers")) return jsonResponse(adminProviders);
        if (url.startsWith("/v1/quota")) return jsonResponse({ data: [] });
        if (url.startsWith("/v1/admin/status")) return jsonResponse(status);
        if (url.startsWith("/v1/admin/models")) {
          return jsonResponse({ object: "admin_models", data: [], hidden: [] });
        }
        if (url.startsWith("/v1/models")) {
          return jsonResponse({ object: "list", data: [] });
        }
        return jsonResponse({}, 404);
      });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    try {
      window.history.pushState({}, "", "/admin/providers/codex");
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

      // Wait for the provider toolbar to render its action menu trigger
      // (generous timeout: the full suite runs many jsdom environments in
      // parallel and the default 1s is tight under that load).
      const menuTrigger = await screen.findByRole(
        "button",
        { name: "Aksi provider lainnya" },
        { timeout: 5000 },
      );
      fireEvent.click(menuTrigger);
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Hapus provider" }),
      );
      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain('Hapus provider "Codex"?');
      expect(dialog.textContent).toContain("seavxrouter login");
      // Deleting applies immediately, so the dialog must not ask for a
      // restart.
      expect(dialog.textContent).not.toContain("restart");

      // Cancelling must not send the DELETE request.
      fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(
        calls.some(
          (c) => c.method === "DELETE" && c.url === "/v1/admin/providers/codex",
        ),
      ).toBe(false);

      // Reopen and confirm: exactly one DELETE goes out, then the router
      // navigates back to the provider list.
      fireEvent.click(menuTrigger);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Hapus provider" }));
      const reopened = await screen.findByRole("dialog");
      fireEvent.click(
        within(reopened).getByRole("button", { name: "Hapus provider" }),
      );

      await waitFor(() => {
        expect(
          calls.filter((c) => c.method === "DELETE" && c.url === "/v1/admin/providers/codex"),
        ).toHaveLength(1);
      });
      await waitFor(() => {
        expect(window.location.pathname).toBe("/admin/providers");
      });
      await vi.waitFor(() => {
        expect(
          document.querySelector("[data-sonner-toast]")?.textContent,
        ).toContain("Provider Codex dihapus");
      });
    } finally {
      queryClient.clear();
      fetchSpy.mockRestore();
      vi.restoreAllMocks();
    }
  }, 30_000);
});
