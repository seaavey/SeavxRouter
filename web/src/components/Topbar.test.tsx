import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createAppRouter } from "@/Router";
import { AuthProvider } from "@/contexts/AuthProvider";
import { ThemeProvider } from "@/contexts/ThemeProvider";
import { SonnerProvider } from "@/contexts/SonnerProvider";
import { jsonResponse } from "@/test-utils";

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
  accounts: 0,
  models: 0,
  combos: 0,
};

describe("Topbar breadcrumb", () => {
  it("collapses to the current segment on phones instead of truncating both", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/v1/admin/status")) return jsonResponse(status);
      if (url.startsWith("/v1/quota")) return jsonResponse({ data: [] });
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

    window.history.pushState({}, "", "/admin/providers/workbuddy");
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

    const breadcrumb = await screen.findByRole(
      "navigation",
      { name: "Breadcrumb" },
      { timeout: 5000 },
    );
    // The parent segment stays in the tree for sm+ screens but is hidden
    // below sm, where the detail page's own back link covers navigation;
    // the current segment is never the one that gives up its space.
    const parent = within(breadcrumb).getByRole("link", { name: "Providers" });
    expect(parent.closest("li")?.className).toContain("hidden");
    expect(parent.closest("li")?.className).toContain("sm:block");
    const current = within(breadcrumb).getByText("Workbuddy");
    expect(current.closest("li")?.className).not.toContain("hidden");
    expect(current.closest("li")?.getAttribute("aria-current")).toBe("page");
  });
});
