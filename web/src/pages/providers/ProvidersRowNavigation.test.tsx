import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

const adminProviders = {
  object: "admin_providers",
  data: [
    {
      name: "workbuddy",
      type: "builtin",
      auth_type: "oauth",
      accounts: [],
      model_count: 0,
      login_supported: true,
    },
  ],
};

describe("Providers row navigation", () => {
  it("opens the detail page from the row, with add-account there and no sign-in in the table", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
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

    window.history.pushState({}, "", "/admin/providers");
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

    const row = await screen.findByRole(
      "row",
      { name: "Open workbuddy details" },
      { timeout: 5000 },
    );
    // Adding an account belongs on the detail page, not in the table.
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();

    fireEvent.click(row);
    expect(
      await screen.findByRole(
        "button",
        { name: "Add account" },
        { timeout: 5000 },
      ),
    ).toBeTruthy();
    expect(window.location.pathname).toBe("/admin/providers/workbuddy");
  });
});
