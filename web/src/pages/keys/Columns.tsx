import { useState } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import type { TenantKey } from "@/lib/apiTypes";
import {
  Badge,
  Button,
  PopoverPanel,
  Progress,
  fmtNum,
  fmtTime,
  fmtUsd,
} from "@/components/ui";
import { keyLimit, usageForKey, type KeyUsage, type KeyUsageMap } from "./keyUsage";

const columnHelper = createColumnHelper<TenantKey>();

// The table drops detail columns on narrow screens instead of scrolling
// horizontally: identity, usage and actions stay; budget appears at md,
// limit and created time at lg.
export const COLUMN_HIDDEN: Record<string, string> = {
  prefix: "hidden md:table-cell",
  budget_usd: "hidden md:table-cell",
  limit_token: "hidden lg:table-cell",
  created_at: "hidden lg:table-cell",
};
export const HEADER_HIDDEN = COLUMN_HIDDEN;
export const CELL_HIDDEN = COLUMN_HIDDEN;

/** One `<dt>/<dd>` line of the usage popover. */
function UsageLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular-nums text-ink">{value}</dd>
    </div>
  );
}

/**
 * "This month" cell: month-to-date cost plus, when the key has a limit, one
 * rounded percent driving both the badge and the bar. The button opens the
 * full breakdown; the button element doubles as the popover anchor.
 */
function UsageCell({ tenantKey, usage }: { tenantKey: TenantKey; usage?: KeyUsage }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);

  if (!usage) return <span className="text-faint">—</span>;

  const { budgetPct, tokenPct, pct, band } = keyLimit(tenantKey, usage);
  const badgeTone =
    band === "danger" ? "danger" : band === "warning" ? "warning" : "neutral";
  const barTone = band === "danger" ? "bg-danger" : band === "warning" ? "bg-warning" : "";

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`View usage for ${tenantKey.name}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={(event) => {
            setAnchor(event.currentTarget);
            setOpen((value) => !value);
          }}
          className="rounded-md font-mono text-[12px] tabular-nums text-ink underline decoration-border decoration-dotted underline-offset-4 transition-colors hover:decoration-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {fmtUsd(usage.cost_usd)}
        </button>
        {pct !== undefined && <Badge tone={badgeTone}>{pct}%</Badge>}
      </div>
      {pct !== undefined && (
        <Progress
          value={pct}
          className="mt-1 max-w-[7rem]"
          indicatorClassName={barTone}
          aria-label={`Usage for ${tenantKey.name}`}
        />
      )}
      <PopoverPanel
        open={open}
        anchor={anchor}
        label={`Usage for ${tenantKey.name}`}
        onClose={() => setOpen(false)}
      >
        <dl className="space-y-1.5">
          <UsageLine label="Cost" value={fmtUsd(usage.cost_usd)} />
          <UsageLine label="Tokens" value={fmtNum(usage.total_tokens)} />
          <UsageLine label="Requests" value={fmtNum(usage.requests)} />
          <UsageLine
            label="% of budget"
            value={
              tenantKey.budget_usd > 0 && budgetPct !== undefined
                ? `${Math.round(budgetPct)}%`
                : "no limit"
            }
          />
          <UsageLine
            label="% of token limit"
            value={
              tenantKey.limit_token > 0 && tokenPct !== undefined
                ? `${Math.round(tokenPct)}%`
                : "no limit"
            }
          />
          <UsageLine
            label="Remaining budget"
            value={
              tenantKey.budget_usd > 0
                ? fmtUsd(Math.max(0, tenantKey.budget_usd - usage.cost_usd))
                : "no limit"
            }
          />
        </dl>
      </PopoverPanel>
    </>
  );
}

/**
 * Column definitions for the tenant key table. Handlers and the usage map are
 * passed in (module scope, no hook) so the page keeps ownership of state.
 */
export function keyColumns({
  onEdit,
  onRevoke,
  usageByKey,
  disabled = false,
}: {
  onEdit: (key: TenantKey) => void;
  onRevoke: (key: TenantKey) => void;
  usageByKey: KeyUsageMap;
  /** True when the server cannot manage keys (no master key / keys-db off). */
  disabled?: boolean;
}) {
  return [
    columnHelper.accessor("name", {
      header: "Name",
      cell: (info) => {
        const row = info.row.original;
        return (
          <span className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-1.5">
            <span
              className="max-w-[104px] truncate font-medium text-ink min-[480px]:max-w-[180px] sm:max-w-none"
              title={row.name}
            >
              {row.name}
            </span>
            {row.revoked_at ? (
              <Badge tone="neutral">revoked</Badge>
            ) : (
              <Badge tone="success">active</Badge>
            )}
          </span>
        );
      },
    }),
    columnHelper.accessor("prefix", {
      header: "Prefix",
      cell: (info) => (
        <span className="font-mono text-[11.5px] text-muted">
          {info.getValue()}…
        </span>
      ),
    }),
    columnHelper.accessor("budget_usd", {
      header: "Budget",
      enableSorting: false,
      cell: (info) => {
        const budget = info.getValue();
        return budget > 0 ? (
          <span className="tabular-nums">{fmtUsd(budget)}</span>
        ) : (
          <span className="text-faint">no limit</span>
        );
      },
    }),
    columnHelper.accessor("limit_token", {
      header: "Limit",
      enableSorting: false,
      cell: (info) => {
        const limit = info.getValue();
        return limit > 0 ? (
          <span className="tabular-nums">{fmtNum(limit)} tokens</span>
        ) : (
          <span className="text-faint">no limit</span>
        );
      },
    }),
    columnHelper.display({
      id: "usage",
      header: "This month",
      enableSorting: false,
      cell: (info) => {
        const row = info.row.original;
        return (
          <UsageCell
            tenantKey={row}
            usage={usageForKey(usageByKey, row.name)}
          />
        );
      },
    }),
    columnHelper.accessor("created_at", {
      header: "Created",
      cell: (info) => (
        <span className="text-muted">{fmtTime(info.getValue())}</span>
      ),
    }),
    columnHelper.display({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: (info) => {
        const row = info.row.original;
        if (row.revoked_at) return <span className="text-faint">—</span>;
        return (
          <div className="flex flex-nowrap items-center justify-end gap-1 sm:gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => onEdit(row)}
            >
              Edit
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={disabled}
              onClick={() => onRevoke(row)}
            >
              Revoke
            </Button>
          </div>
        );
      },
    }),
  ];
}
