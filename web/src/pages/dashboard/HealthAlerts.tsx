import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import type { AdminStatus, LogStats, ProviderQuota } from "@/lib/apiTypes";
import { fmtNum, fmtPercent } from "@/components/ui";
import cn from "@/lib/cn";

export type HealthAlertTone = "danger" | "warning";

export interface HealthAlert {
  id: string;
  tone: HealthAlertTone;
  title: string;
  detail: string;
  /** Router path the alert links to, when there is an obvious place to fix it. */
  to?: string;
}

const DAY_MS = 86_400_000;

/**
 * Derive operator alerts from data the dashboard already fetches. Pure so
 * the rules are unit-testable without rendering. `now` is injectable for
 * deterministic token-expiry tests.
 */
export function deriveHealthAlerts(input: {
  quota?: ProviderQuota[];
  status?: AdminStatus;
  stats?: LogStats;
  now?: Date;
}): HealthAlert[] {
  const now = input.now ?? new Date();
  const alerts: HealthAlert[] = [];

  for (const provider of input.quota ?? []) {
    for (const account of provider.accounts ?? []) {
      const label = account.email ?? account.account_id ?? provider.provider;
      if (account.status === "limited") {
        alerts.push({
          id: `limited-${provider.provider}-${label}`,
          tone: "warning",
          title: `Akun ${label} (${provider.provider}) terbatas kuota`,
          detail: account.limited_since
            ? `Dibatasi sejak ${account.limited_since}. Request dialihkan ke akun lain bila tersedia.`
            : "Request dialihkan ke akun lain bila tersedia.",
          to: "/providers",
        });
      }
      if (account.access_token_expires_at) {
        const expires = new Date(account.access_token_expires_at);
        const ms = expires.getTime() - now.getTime();
        if (!Number.isNaN(ms) && ms <= 0) {
          alerts.push({
            id: `expired-${provider.provider}-${label}`,
            tone: "danger",
            title: `Token ${label} (${provider.provider}) sudah kedaluwarsa`,
            detail: `Login ulang dari terminal: seavxrouter login ${provider.provider}`,
            to: "/providers",
          });
        } else if (!Number.isNaN(ms) && ms <= 7 * DAY_MS) {
          const days = Math.max(1, Math.ceil(ms / DAY_MS));
          alerts.push({
            id: `expiring-${provider.provider}-${label}`,
            tone: "warning",
            title: `Token ${label} (${provider.provider}) kedaluwarsa dalam ${days} hari`,
            detail: "Perbarui login sebelum token mati agar provider tetap bisa dipakai.",
            to: "/providers",
          });
        }
      }
      for (const win of account.windows ?? []) {
        if (win.remaining_percent !== undefined && win.remaining_percent < 10) {
          alerts.push({
            id: `quota-${provider.provider}-${label}-${win.name ?? win.group ?? "window"}`,
            tone: "warning",
            title: `Kuota ${win.name ?? win.group ?? "window"} ${label} hampir habis`,
            detail: `Sisa ${fmtPercent(win.remaining_percent)}${win.resets_at ? `, reset ${win.resets_at}` : ""}.`,
            to: "/providers",
          });
        }
      }
    }
  }

  const status = input.status;
  if (status?.auth_enabled === false) {
    alerts.push({
      id: "auth-disabled",
      tone: "danger",
      title: "Server terbuka tanpa autentikasi",
      detail: "Panel dan API bisa diakses siapa pun yang mencapai server. Jalankan dengan -api-key.",
      to: "/settings",
    });
  }
  if (status?.usage_db === false) {
    alerts.push({
      id: "usage-db-off",
      tone: "warning",
      title: "Usage DB nonaktif",
      detail: "Biaya dan budget tenant tidak tercatat selama mode ini aktif.",
      to: "/settings",
    });
  }
  if (status?.keys_db === false) {
    alerts.push({
      id: "keys-db-off",
      tone: "warning",
      title: "Keys DB nonaktif",
      detail: "API key tenant tidak tersedia di server ini.",
      to: "/keys",
    });
  }
  if (status?.models_error) {
    alerts.push({
      id: "models-error",
      tone: "danger",
      title: "Katalog model gagal dimuat",
      detail: status.models_error,
      to: "/providers",
    });
  }

  const stats = input.stats;
  if (stats && stats.requests >= 20 && stats.success_rate < 90) {
    alerts.push({
      id: "error-rate",
      tone: stats.success_rate < 50 ? "danger" : "warning",
      title: `Tingkat keberhasilan request ${fmtPercent(stats.success_rate)}`,
      detail: `${fmtNum(stats.requests)} request dalam rentang aktif, ${fmtNum(stats.server_errors)} error server. Periksa Logs untuk detailnya.`,
      to: "/logs",
    });
  }

  return alerts;
}

const TONE_CLASS: Record<HealthAlertTone, string> = {
  danger: "border-danger/30 bg-danger-soft text-danger",
  warning: "border-warning/30 bg-warning-soft text-warning",
};

/** Alert strip rendered above the dashboard grids; renders nothing when healthy. */
export function HealthAlerts({
  quota,
  status,
  stats,
}: {
  quota?: ProviderQuota[];
  status?: AdminStatus;
  stats?: LogStats;
}) {
  const alerts = deriveHealthAlerts({ quota, status, stats });
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Peringatan kesehatan server" className="space-y-2">
      {alerts.map((alert) => {
        const body = (
          <>
            <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">{alert.title}</span>
              <span className="block text-[12px] break-words opacity-80">{alert.detail}</span>
            </span>
          </>
        );
        const className = cn(
          "flex gap-2 rounded-lg border px-3 py-2.5",
          TONE_CLASS[alert.tone],
        );
        return alert.to ? (
          <Link
            key={alert.id}
            to={alert.to}
            className={cn(className, "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none")}
          >
            {body}
          </Link>
        ) : (
          <div key={alert.id} className={className}>
            {body}
          </div>
        );
      })}
    </section>
  );
}
