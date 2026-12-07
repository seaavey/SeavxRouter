import { describe, expect, it } from "vitest";
import { deriveHealthAlerts } from "./HealthAlerts";

const NOW = new Date("2026-12-07T00:00:00Z");

describe("deriveHealthAlerts", () => {
  it("memperingatkan token kedaluwarsa dan yang akan segera kedaluwarsa", () => {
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
    expect(alerts[0].detail).toContain("seavxrouter login codex");
  });

  it("memperingatkan akun limited dan kuota window yang hampir habis", () => {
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
              windows: [{ name: "harian", remaining_percent: 4 }],
            },
          ],
        },
      ],
    });
    expect(alerts.map((a) => a.id)).toContain("limited-groq-g@example.com");
    expect(alerts.some((a) => a.title.includes("hampir habis"))).toBe(true);
  });

  it("memperingatkan auth nonaktif, usage-db mati, dan error rate tinggi", () => {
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

  it("tidak menghasilkan alert saat sehat", () => {
    const alerts = deriveHealthAlerts({
      now: NOW,
      quota: [{ provider: "codex", accounts: [{ provider: "codex", status: "ready" }] }],
      status: { auth_enabled: true, usage_db: true, keys_db: true },
      stats: { requests: 5, successful: 5, client_errors: 0, server_errors: 0, other: 0, success_rate: 100, avg_duration_ms: 1, p95_duration_ms: 1 },
    });
    expect(alerts).toEqual([]);
  });
});
