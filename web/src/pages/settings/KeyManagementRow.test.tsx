// KeyManagementRow: the require_keys switch. It must be usable only when
// the server could actually honor the opt-out, and it must say why when it
// cannot instead of offering a dead control.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AdminStatus } from "@/lib/apiTypes";
import { SonnerProvider } from "@/contexts/SonnerProvider";
import { ThemeProvider } from "@/contexts/ThemeProvider";
import KeyManagementRow from "./KeyManagementRow";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderRow(status: Partial<AdminStatus> | undefined, pending = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SonnerProvider>
          <KeyManagementRow
            status={status as AdminStatus | undefined}
            pending={pending}
          />
        </SonnerProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { ...utils, queryClient };
}

describe("KeyManagementRow", () => {
  it("turns the opt-out on and off through the settings endpoint", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ object: "admin_settings", require_keys: false, key_management_open: true }),
      } as Response);

    renderRow({
      require_keys: true,
      key_management_open: false,
      keys_db: true,
      auth_enabled: false,
      listen_addr: "127.0.0.1:20128",
    });

    const toggle = screen.getByRole("switch", { name: /Require a master key/ });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.hasAttribute("disabled")).toBe(false);

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/v1/admin/settings",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ require_keys: false }) }),
      );
    });
  });

  it("reflects require_keys=false as a checked switch", () => {
    renderRow({ require_keys: false, key_management_open: true, keys_db: true, auth_enabled: false });
    const toggle = screen.getByRole("switch", { name: /Require a master key/ });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("disables the switch with a reason when -api-key is configured", () => {
    renderRow({ require_keys: true, key_management_open: true, keys_db: true, auth_enabled: true });
    const toggle = screen.getByRole("switch", { name: /Require a master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/-api-key/)).toBeTruthy();
  });

  it("disables the switch with a reason on a non-loopback listener", () => {
    renderRow({
      require_keys: true,
      key_management_open: false,
      keys_db: true,
      auth_enabled: false,
      listen_addr: "0.0.0.0:20128",
    });
    const toggle = screen.getByRole("switch", { name: /Require a master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/not a loopback address/)).toBeTruthy();
  });

  it("disables the switch with a reason when the keys DB is off", () => {
    renderRow({ require_keys: true, key_management_open: false, keys_db: false, auth_enabled: false });
    const toggle = screen.getByRole("switch", { name: /Require a master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Keys DB is not enabled/)).toBeTruthy();
  });

  it("disables the switch while the status is still loading", () => {
    renderRow(undefined, true);
    const toggle = screen.getByRole("switch", { name: /Require a master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
  });
});
