import { useId, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import type { AdminStatus, LogStats, ProviderQuota } from "@/lib/apiTypes";
import { accountStatusGroup } from "@/lib/accountStatus";
import { Badge, CollapsibleRegion, fmtNum, fmtPercent } from "@/components/ui";
import { versionedGet, versionedSet } from "@/lib/storage";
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
    // A provider the operator took out of rotation stays quiet: its
    // expiring tokens need no action while it serves no requests.
    if (provider.disabled) continue;
    for (const account of provider.accounts ?? []) {
      const label = account.email ?? account.account_id ?? provider.provider;
      if (accountStatusGroup(account.status) === "limited") {
        alerts.push({
          id: `limited-${provider.provider}-${label}`,
          tone: "warning",
          title: `Account ${label} (${provider.provider}) is quota-limited`,
          detail: account.limited_since
            ? `Limited since ${account.limited_since}. Requests are routed to another account when available.`
            : "Requests are routed to another account when available.",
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
            title: `Token ${label} (${provider.provider}) has expired`,
            detail: "Re-login for this provider is not available in the panel yet; the account needs to be refreshed outside the panel.",
            to: "/providers",
          });
        } else if (!Number.isNaN(ms) && ms <= 7 * DAY_MS) {
          const days = Math.max(1, Math.ceil(ms / DAY_MS));
          alerts.push({
            id: `expiring-${provider.provider}-${label}`,
            tone: "warning",
            title: `Token ${label} (${provider.provider}) expires in ${days} day${days === 1 ? "" : "s"}`,
            detail: "Refresh the sign-in before the token expires so the provider stays usable.",
            to: "/providers",
          });
        }
      }
      for (const win of account.windows ?? []) {
        if (win.remaining_percent !== undefined && win.remaining_percent < 10) {
          alerts.push({
            id: `quota-${provider.provider}-${label}-${win.name ?? win.group ?? "window"}`,
            tone: "warning",
            title: `${win.name ?? win.group ?? "window"} quota for ${label} is almost exhausted`,
            detail: `${fmtPercent(win.remaining_percent)} remaining${win.resets_at ? `, resets ${win.resets_at}` : ""}.`,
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
      title: "Server is open without authentication",
      detail: "The panel and API can be accessed by anyone who can reach the server. Run it with -api-key.",
      to: "/settings",
    });
  }
  if (status?.usage_db === false) {
    alerts.push({
      id: "usage-db-off",
      tone: "warning",
      title: "Usage DB disabled",
      detail: "Tenant costs and budgets are not recorded while this mode is active.",
      to: "/settings",
    });
  }
  if (status?.keys_db === false) {
    alerts.push({
      id: "keys-db-off",
      tone: "warning",
      title: "Keys DB disabled",
      detail: "Tenant API keys are not available on this server.",
      to: "/keys",
    });
  }
  if (status?.models_error) {
    alerts.push({
      id: "models-error",
      tone: "danger",
      title: "Model catalog failed to load",
      detail: status.models_error,
      to: "/providers",
    });
  }

  const stats = input.stats;
  if (stats && stats.requests >= 20 && stats.success_rate < 90) {
    alerts.push({
      id: "error-rate",
      tone: stats.success_rate < 50 ? "danger" : "warning",
      title: `Request success rate ${fmtPercent(stats.success_rate)}`,
      detail: `${fmtNum(stats.requests)} requests in the active range, ${fmtNum(stats.server_errors)} server errors. Check Logs for details.`,
      to: "/logs",
    });
  }

  return alerts;
}

/** Rows shown before the rest are tucked behind the expand toggle. */
const VISIBLE_LIMIT = 3;

/** Persisted collapse preference for the panel body. */
const HIDDEN_STORAGE = "seavx-health-alerts-hidden";

/**
 * Short right-hand chip for a row. Danger always reads "Critical"; warnings
 * surface the one number that matters (days left / quota left) when the
 * alert carries it.
 */
function alertBadge(alert: HealthAlert): string | null {
  if (alert.tone === "danger") return "Critical";
  if (alert.id.startsWith("expiring-")) {
    const days = /in (\d+) days?/.exec(alert.title)?.[1];
    return days ? `${days} day${days === "1" ? "" : "s"}` : null;
  }
  if (alert.id.startsWith("quota-")) {
    const remaining = /^([^,.]+) remaining/.exec(alert.detail)?.[1];
    return remaining ? `${remaining} left` : null;
  }
  return null;
}

/**
 * Whether the row keeps its detail line. Danger details carry an action
 * (re-login command, -api-key), and non-token warnings carry unique
 * context; the generic expiring-token detail repeats on every row, so
 * those rows stay single-line.
 */
function showsDetail(alert: HealthAlert): boolean {
  return alert.tone === "danger" || !alert.id.startsWith("expiring-");
}

/**
 * Grouped alert panel rendered above the dashboard grids; renders nothing
 * when healthy. One neutral panel instead of a stack of tinted cards:
 * danger sorts first, rows are single compact links, and only the first
 * VISIBLE_LIMIT show up front so the panel never pushes the stats below
 * the fold no matter how many alerts fire. The header toggle collapses the
 * rows (remembered across reloads) while keeping the counts and the tone
 * icon visible.
 */
export function HealthAlerts({
  quota,
  status,
  stats,
}: {
  quota?: ProviderQuota[];
  status?: AdminStatus;
  stats?: LogStats;
}) {
  const [expanded, setExpanded] = useState(false);
  const [hidden, setHidden] = useState(
    () => versionedGet(HIDDEN_STORAGE) === "1",
  );
  const bodyId = useId();
  const alerts = deriveHealthAlerts({ quota, status, stats });
  if (alerts.length === 0) return null;

  const sorted = [...alerts].sort(
    (a, b) => Number(b.tone === "danger") - Number(a.tone === "danger"),
  );
  const dangerCount = alerts.filter((a) => a.tone === "danger").length;
  const warningCount = alerts.length - dangerCount;
  const summary = [
    dangerCount > 0 ? `${dangerCount} critical` : null,
    warningCount > 0 ? `${warningCount} warning${warningCount === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const visible = expanded ? sorted : sorted.slice(0, VISIBLE_LIMIT);
  const hiddenCount = alerts.length - visible.length;
  const toggleHidden = () => {
    const next = !hidden;
    setHidden(next);
    versionedSet(HIDDEN_STORAGE, next ? "1" : null);
  };

  return (
    <section
      aria-label="Server health alerts"
      className="overflow-hidden rounded-xl border border-border bg-surface"
    >
      <header
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 px-4 py-2.5",
          !hidden && "border-b border-border",
        )}
      >
        <h2 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <AlertTriangle
            size={15}
            aria-hidden="true"
            className={dangerCount > 0 ? "text-danger" : "text-warning"}
          />
          Needs attention
        </h2>
        <div className="flex items-center gap-1.5">
          <p className="text-[12px] text-muted">{summary}</p>
          <button
            type="button"
            onClick={toggleHidden}
            aria-expanded={!hidden}
            aria-controls={bodyId}
            aria-label={hidden ? "Show alerts" : "Hide alerts"}
            title={hidden ? "Show alerts" : "Hide alerts"}
            className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={cn(
                "transition-transform duration-200",
                !hidden && "rotate-180",
              )}
            />
          </button>
        </div>
      </header>
      <CollapsibleRegion visible={!hidden}>
        <ul id={bodyId} className="divide-y divide-border">
          {visible.map((alert) => {
            const badge = alertBadge(alert);
            const body = (
              <>
                <AlertTriangle
                  size={14}
                  aria-hidden="true"
                  className={cn(
                    "shrink-0",
                    alert.tone === "danger" ? "text-danger" : "text-warning",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span
                    title={alert.title}
                    className="block truncate text-[13px] font-medium text-ink"
                  >
                    {alert.title}
                  </span>
                  {showsDetail(alert) && (
                    <span
                      title={alert.detail}
                      className="block text-[12px] break-words text-muted"
                    >
                      {alert.detail}
                    </span>
                  )}
                </span>
                {badge && (
                  <span className="shrink-0">
                    <Badge tone={alert.tone}>{badge}</Badge>
                  </span>
                )}
                {alert.to && (
                  <ChevronRight
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-faint"
                  />
                )}
              </>
            );
            const className =
              "flex items-center gap-2.5 px-4 py-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset focus-visible:outline-none";
            return (
              <li key={alert.id}>
                {alert.to ? (
                  <Link
                    to={alert.to}
                    className={cn(className, "transition-colors hover:bg-surface-2/50")}
                  >
                    {body}
                  </Link>
                ) : (
                  <div className={className}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
        {alerts.length > VISIBLE_LIMIT && (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            className="flex w-full items-center justify-center gap-1.5 border-t border-border px-4 py-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2/50 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset focus-visible:outline-none"
          >
            {expanded
              ? "Show less"
              : `Show ${hiddenCount} more`}
            <ChevronDown
              size={13}
              aria-hidden="true"
              className={cn(
                "transition-transform duration-200",
                expanded && "rotate-180",
              )}
            />
          </button>
        )}
      </CollapsibleRegion>
    </section>
  );
}
