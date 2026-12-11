// KeyManagementCard: the require_keys switch. It must be usable only when
// the server could actually honor the opt-out, and it must say why when it
// cannot instead of offering a dead control.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AdminStatus } from "@/lib/apiTypes";
import { SonnerProvider } from "@/contexts/SonnerProvider";
import { ThemeProvider } from "@/contexts/ThemeProvider";
import KeyManagementCard from "./KeyManagementCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderCard(status: Partial<AdminStatus> | undefined, pending = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SonnerProvider>
          <KeyManagementCard
            status={status as AdminStatus | undefined}
            pending={pending}
          />
        </SonnerProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { ...utils, queryClient };
}

describe("KeyManagementCard", () => {
  it("turns the opt-out on and off through the settings endpoint", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ object: "admin_settings", require_keys: false, key_management_open: true }),
      } as Response);

    renderCard({
      require_keys: true,
      key_management_open: false,
      keys_db: true,
      auth_enabled: false,
      listen_addr: "127.0.0.1:20128",
    });

    const toggle = screen.getByRole("switch", { name: /Wajibkan master key/ });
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
    renderCard({ require_keys: false, key_management_open: true, keys_db: true, auth_enabled: false });
    const toggle = screen.getByRole("switch", { name: /Wajibkan master key/ });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("disables the switch with a reason when -api-key is configured", () => {
    renderCard({ require_keys: true, key_management_open: true, keys_db: true, auth_enabled: true });
    const toggle = screen.getByRole("switch", { name: /Wajibkan master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/-api-key/)).toBeTruthy();
  });

  it("disables the switch with a reason on a non-loopback listener", () => {
    renderCard({
      require_keys: true,
      key_management_open: false,
      keys_db: true,
      auth_enabled: false,
      listen_addr: "0.0.0.0:20128",
    });
    const toggle = screen.getByRole("switch", { name: /Wajibkan master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/bukan alamat loopback/)).toBeTruthy();
  });

  it("disables the switch with a reason when the keys DB is off", () => {
    renderCard({ require_keys: true, key_management_open: false, keys_db: false, auth_enabled: false });
    const toggle = screen.getByRole("switch", { name: /Wajibkan master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Keys DB tidak aktif/)).toBeTruthy();
  });

  it("disables the switch while the status is still loading", () => {
    renderCard(undefined, true);
    const toggle = screen.getByRole("switch", { name: /Wajibkan master key/ });
    expect(toggle.hasAttribute("disabled")).toBe(true);
  });
});
