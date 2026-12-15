import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { deriveHealthAlerts, HealthAlerts } from "./HealthAlerts";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    children,
    className,
  }: {
    to: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const NOW = new Date("2026-12-07T00:00:00Z");

describe("deriveHealthAlerts", () => {
  it("warns about expired and soon-to-expire tokens", () => {
    const alerts = deriveHealthAlerts({
      now: NOW,
      quota: [
        {
          provider: "codex",
          accounts: [
            { provider: "codex", email: "a@example.com", status: "ready", access_token_expires_at: "2026-12-01T00:00:00Z" },
            { provider: "codex", email: "b@example.com", status: "ready", access_token_expires_at: "2026-12-10T00:00:00Z" },
            { provider: "codex", email: "c@example.com", status: "ready", access_token_expires_at: "2027-06-01T00:00:00Z" },
          ],
        },
      ],
    });
    expect(alerts.map((a) => a.id)).toEqual([
      "expired-codex-a@example.com",
      "expiring-codex-b@example.com",
    ]);
    expect(alerts[0].tone).toBe("danger");
    expect(alerts[0].detail).toContain("not available in the panel yet");
  });

  it("warns about limited accounts and almost-exhausted quota windows", () => {
    const alerts = deriveHealthAlerts({
      now: NOW,
      quota: [
        {
          provider: "groq",
          accounts: [
            {
              provider: "groq",
              email: "g@example.com",
              status: "limited",
              windows: [{ name: "daily", remaining_percent: 4 }],
            },
          ],
        },
      ],
    });
    expect(alerts.map((a) => a.id)).toContain("limited-groq-g@example.com");
    expect(alerts.some((a) => a.title.includes("almost exhausted"))).toBe(true);
  });

  it("warns about disabled auth, usage DB off, and a high error rate", () => {
    const alerts = deriveHealthAlerts({
      now: NOW,
      status: { auth_enabled: false, usage_db: false, keys_db: true },
      stats: { requests: 100, successful: 60, client_errors: 10, server_errors: 30, other: 0, success_rate: 60, avg_duration_ms: 10, p95_duration_ms: 20 },
    });
    const ids = alerts.map((a) => a.id);
    expect(ids).toContain("auth-disabled");
    expect(ids).toContain("usage-db-off");
    expect(ids).toContain("error-rate");
    expect(ids).not.toContain("keys-db-off");
  });

  it("skips alerts for disabled providers", () => {
    const alerts = deriveHealthAlerts({
      now: NOW,
      quota: [
        {
          provider: "codex",
          disabled: true,
          accounts: [
            { provider: "codex", email: "a@example.com", status: "ready", access_token_expires_at: "2026-12-01T00:00:00Z" },
          ],
        },
      ],
    });
    expect(alerts).toEqual([]);
  });

  it("produces no alerts when healthy", () => {
    const alerts = deriveHealthAlerts({
      now: NOW,
      quota: [{ provider: "codex", accounts: [{ provider: "codex", status: "ready" }] }],
      status: { auth_enabled: true, usage_db: true, keys_db: true },
      stats: { requests: 5, successful: 5, client_errors: 0, server_errors: 0, other: 0, success_rate: 100, avg_duration_ms: 1, p95_duration_ms: 1 },
    });
    expect(alerts).toEqual([]);
  });
});

describe("HealthAlerts", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function renderPanel() {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    render(
      <HealthAlerts
        quota={[
          {
            provider: "antigravity",
            accounts: [
              { provider: "antigravity", email: "seaavey60@gmail.com", status: "ready", access_token_expires_at: "2026-12-08T00:00:00Z" },
              { provider: "antigravity", email: "seaavey6@gmail.com", status: "ready", access_token_expires_at: "2026-12-08T00:00:00Z" },
              { provider: "antigravity", email: "seaavey85@gmail.com", status: "ready", access_token_expires_at: "2026-12-08T00:00:00Z" },
            ],
          },
          {
            provider: "codex",
            accounts: [
              { provider: "codex", email: "me@seaavey.com", status: "ready", access_token_expires_at: "2026-12-14T00:00:00Z" },
            ],
          },
          {
            provider: "kiro",
            accounts: [
              { provider: "kiro", email: "kiro", status: "ready", access_token_expires_at: "2026-12-01T00:00:00Z" },
            ],
          },
        ]}
        status={{ auth_enabled: false }}
      />,
    );
  }

  it("sorts danger first and caps visible rows behind an expand toggle", () => {
    renderPanel();

    expect(screen.getByText("2 critical · 4 warnings")).toBeTruthy();
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0].textContent).toContain("Token kiro (kiro) has expired");
    expect(links[1].textContent).toContain("Server is open without authentication");
    expect(screen.getAllByText("1 day")).toHaveLength(1);
    expect(screen.queryByText(/seaavey85/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Show 3 more/ }));

    expect(screen.getAllByRole("link")).toHaveLength(6);
    expect(screen.getByText(/seaavey85/)).toBeTruthy();
    expect(
      screen.queryByText(
        "Refresh the sign-in before the token expires so the provider stays usable.",
      ),
    ).toBeNull();
  });

  it("renders nothing when healthy", () => {
    const { container } = render(
      <HealthAlerts
        quota={[{ provider: "codex", accounts: [{ provider: "codex", status: "ready" }] }]}
        status={{ auth_enabled: true }}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  // jsdom does not honor `inert`, so role queries still see the rows during
  // the exit animation; assert on the region's inert attribute instead.
  function expectRowsHidden(hidden: boolean) {
    const region = screen.getByRole("list").closest("[inert]");
    expect(region !== null).toBe(hidden);
  }

  it("hides the rows from a header toggle and remembers it", () => {
    localStorage.clear();
    renderPanel();

    expect(screen.getByText("2 critical · 4 warnings")).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expectRowsHidden(false);

    fireEvent.click(screen.getByRole("button", { name: "Hide alerts" }));

    // Header stays (counts still visible), the rows become inert.
    expect(screen.getByText("2 critical · 4 warnings")).toBeTruthy();
    expectRowsHidden(true);
    expect(localStorage.getItem("seavx-health-alerts-hidden:v1")).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Show alerts" }));
    expectRowsHidden(false);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(localStorage.getItem("seavx-health-alerts-hidden:v1")).toBeNull();
  });

  it("starts collapsed when the preference was saved", () => {
    localStorage.setItem("seavx-health-alerts-hidden:v1", "1");
    renderPanel();

    expectRowsHidden(true);
    expect(
      screen.getByRole("button", { name: "Show alerts" }),
    ).toBeTruthy();
    localStorage.clear();
  });
});
